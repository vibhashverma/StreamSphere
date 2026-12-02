/**
 * Playback session engine. States: authorized -> active -> ended | expired | revoked.
 * The concurrent stream limit is enforced while holding a row lock on the user, so
 * parallel authorizations are serialised and cannot start N+1 streams.
 */
import { COMPLETION_THRESHOLD } from '@streamsphere/shared';
import { signPlaybackToken, type MediaClaims } from '@streamsphere/shared/server';
import type { Context } from '../../context';
import { many, one, tx, type Queryable } from '../../db/index';
import { AppError, conflict, notFound } from '../../http/errors';
import type { Principal } from '../../http/types';
import { DENIAL_MESSAGES, endSession, evaluateAccess, type DenialCode } from '../entitlements/access';
import { expireDueSubscriptions } from '../subscriptions/state';

const LIVE = "status IN ('authorized','active')";
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

function deny(ctx: Context, code: DenialCode): AppError {
  ctx.metrics.inc(`authorization_denied_total{reason="${code}"}`);
  const status = code === 'title_unavailable' ? 404 : code === 'processing_not_ready' ? 409 : 403;
  return new AppError(status, code, DENIAL_MESSAGES[code]);
}

export async function policyFor(db: Queryable, userId: string, now: Date) {
  return (await one(
    db,
    `SELECT dp.max_devices, dp.max_streams, dp.session_timeout_seconds, dp.heartbeat_seconds
     FROM device_policies dp
     LEFT JOIN subscriptions s ON s.plan_id = dp.plan_id AND s.user_id = $1
       AND ((s.status='active' AND s.current_period_end > $2) OR (s.status='grace' AND s.grace_until > $2))
     WHERE s.id IS NOT NULL OR dp.plan_id IS NULL
     ORDER BY (dp.plan_id IS NULL) LIMIT 1`,
    [userId, now],
  )) as { max_devices: number; max_streams: number; session_timeout_seconds: number; heartbeat_seconds: number };
}

export async function expireStaleSessions(db: Queryable, now: Date, userId?: string) {
  const result = await db.query(
    `UPDATE playback_sessions SET status='expired', end_reason='heartbeat_timeout', ended_at=$1
     WHERE ${LIVE} AND expires_at <= $1 AND ($2::uuid IS NULL OR user_id=$2)`,
    [now, userId ?? null],
  );
  return result.rowCount ?? 0;
}

async function deviceKeyHash(db: Queryable, deviceId: string) {
  return (await one(db, 'SELECT key_hash FROM devices WHERE id=$1', [deviceId]))!.key_hash as string;
}

async function playbackGrant(ctx: Context, db: Queryable, session: { id: string; user_id: string; device_id: string; asset_id: string; title_id: string }, outputPrefix: string) {
  const iat = seconds(ctx.clock.now());
  const claims: MediaClaims = {
    knd: 'media',
    pfx: `${outputPrefix}/`,
    sid: session.id,
    uid: session.user_id,
    did: session.device_id,
    aid: session.asset_id,
    dkh: await deviceKeyHash(db, session.device_id),
    iat,
    exp: iat + ctx.config.playbackTtlSeconds,
  };
  const token = signPlaybackToken(claims, ctx.config.keys, ctx.config.activeKid);
  return { token, manifestUrl: `/media/t/${token}/master.m3u8`, tokenExpiresAt: new Date(claims.exp * 1000) };
}

async function sessionResponse(ctx: Context, db: Queryable, session: any, outputPrefix: string, durationMs: number) {
  const policy = await policyFor(db, session.user_id, ctx.clock.now());
  const progress = await one(db, 'SELECT position_ms, completed FROM watch_progress WHERE user_id=$1 AND title_id=$2', [session.user_id, session.title_id]);
  return {
    sessionId: session.id,
    titleId: session.title_id,
    status: session.status,
    ...(await playbackGrant(ctx, db, session, outputPrefix)),
    heartbeatSeconds: policy.heartbeat_seconds,
    sessionExpiresAt: session.expires_at,
    durationMs,
    // A finished title starts again from the beginning.
    resumePositionMs: progress && !progress.completed ? progress.position_ms : 0,
  };
}

export async function authorizePlayback(ctx: Context, user: Principal, titleId: string, requestKey: string) {
  const outcome = await tx(ctx.db, async (client) => {
    // Serialises all authorizations of one user: the guard behind the device and stream limits.
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user.id]);
    const now = ctx.clock.now();
    await expireDueSubscriptions(ctx, client, user.id);
    const access = await evaluateAccess(client, user.id, titleId, now);
    if (!access.ok) return { denied: access.code };

    const replay = await one(client, 'SELECT * FROM playback_sessions WHERE user_id=$1 AND request_key=$2', [user.id, requestKey]);
    if (replay) {
      if (replay.title_id !== titleId || replay.device_id !== user.deviceId) {
        throw new AppError(422, 'idempotency_key_reused', 'This Idempotency-Key was used for a different request');
      }
      if (!['authorized', 'active'].includes(replay.status) || replay.expires_at <= now) {
        throw conflict('session_ended', 'That playback session has ended');
      }
      return { response: await sessionResponse(ctx, client, replay, access.asset.outputPrefix, access.asset.durationMs) };
    }

    const policy = await policyFor(client, user.id, now);
    const device = await one(client, 'SELECT playback_registered_at FROM devices WHERE id=$1 AND revoked_at IS NULL', [user.deviceId]);
    if (!device) throw new AppError(403, 'device_revoked', 'This device has been signed out');
    if (!device.playback_registered_at) {
      const registered = await one(client, 'SELECT count(*)::int AS n FROM devices WHERE user_id=$1 AND revoked_at IS NULL AND playback_registered_at IS NOT NULL', [user.id]);
      if (registered!.n >= policy.max_devices) {
        ctx.metrics.inc('authorization_denied_total{reason="device_limit"}');
        throw conflict('device_limit', `Your plan allows ${policy.max_devices} playback devices. Remove one in your account`);
      }
      await client.query('UPDATE devices SET playback_registered_at=$2 WHERE id=$1', [user.deviceId, now]);
    }

    await expireStaleSessions(client, now, user.id);
    // One stream per device: starting again on the same device replaces its stream.
    await client.query(`UPDATE playback_sessions SET status='ended', end_reason='replaced', ended_at=$2 WHERE device_id=$1 AND ${LIVE}`, [user.deviceId, now]);
    const live = await many(
      client,
      `SELECT s.id AS "sessionId", d.name AS device, s.last_heartbeat_at AS "lastSeenAt" FROM playback_sessions s
       JOIN devices d ON d.id=s.device_id WHERE s.user_id=$1 AND s.${LIVE}`,
      [user.id],
    );
    if (live.length >= policy.max_streams) {
      return { streamLimit: { max: policy.max_streams, live } };
    }
    const session = await one(
      client,
      `INSERT INTO playback_sessions(user_id,device_id,title_id,asset_id,expires_at,last_heartbeat_at,request_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [user.id, user.deviceId, titleId, access.asset.assetId, new Date(now.getTime() + policy.session_timeout_seconds * 1000), now, requestKey],
    );
    await client.query(
      `INSERT INTO watch_history(user_id,title_id,session_id,platform,started_at,updated_at)
       SELECT $1,$2,$3,platform,$5,$5 FROM devices WHERE id=$4`,
      [user.id, titleId, session!.id, user.deviceId, now],
    );
    return { response: await sessionResponse(ctx, client, session, access.asset.outputPrefix, access.asset.durationMs) };
  });

  if ('denied' in outcome) throw deny(ctx, outcome.denied!);
  if ('streamLimit' in outcome) {
    ctx.metrics.inc('authorization_denied_total{reason="stream_limit"}');
    throw new AppError(409, 'stream_limit', `Your plan allows ${outcome.streamLimit!.max} streams at the same time`, outcome.streamLimit!.live);
  }
  ctx.metrics.inc('playback_authorizations_total');
  return outcome.response;
}

async function ownLiveSession(db: Queryable, user: Principal, sessionId: string) {
  const session = await one(db, 'SELECT * FROM playback_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE', [sessionId, user.id]);
  if (!session) throw notFound('Playback session');
  if (session.device_id !== user.deviceId) {
    throw new AppError(403, 'wrong_device', 'This session belongs to another device');
  }
  return session;
}

const sessionOver = (status: string, reason: string | null) =>
  new AppError(
    403,
    status === 'revoked' ? 'session_revoked' : 'session_ended',
    reason && reason in DENIAL_MESSAGES ? DENIAL_MESSAGES[reason as DenialCode] : 'The playback session has ended',
    { reason },
  );

/** Renews the short-lived token only while the session, subscription and title still allow it. */
export async function heartbeat(ctx: Context, user: Principal, sessionId: string) {
  const outcome = await tx(ctx.db, async (client) => {
    const session = await ownLiveSession(client, user, sessionId);
    const now = ctx.clock.now();
    if (!['authorized', 'active'].includes(session.status)) return { over: session };
    if (session.expires_at <= now) {
      await endSession(client, session.id, 'expired', 'heartbeat_timeout', now);
      return { over: { status: 'expired', end_reason: 'heartbeat_timeout' } };
    }
    await expireDueSubscriptions(ctx, client, user.id);
    const access = await evaluateAccess(client, user.id, session.title_id, now);
    if (!access.ok || access.asset.assetId !== session.asset_id) {
      const reason = access.ok ? 'asset_replaced' : access.code;
      await endSession(client, session.id, 'revoked', reason, now);
      ctx.metrics.inc(`authorization_denied_total{reason="${reason}"}`);
      return { over: { status: 'revoked', end_reason: reason } };
    }
    const policy = await policyFor(client, user.id, now);
    const updated = await one(client, "UPDATE playback_sessions SET status='active', last_heartbeat_at=$2, expires_at=$3 WHERE id=$1 RETURNING *", [
      session.id,
      now,
      new Date(now.getTime() + policy.session_timeout_seconds * 1000),
    ]);
    return { response: await sessionResponse(ctx, client, updated, access.asset.outputPrefix, access.asset.durationMs) };
  });
  // Thrown after commit so that the revocation is persisted.
  if ('over' in outcome) throw sessionOver(outcome.over!.status, outcome.over!.end_reason);
  return outcome.response;
}

/**
 * Progress ordering rule, independent of client clocks: a later-started session wins
 * over an earlier one; within a session the higher sequence number wins. Older writes
 * are acknowledged but not applied, so retries and reordering never move progress back.
 */
export async function recordProgress(ctx: Context, user: Principal, sessionId: string, input: { positionMs: number; seq: number }) {
  return tx(ctx.db, async (client) => {
    const session = await ownLiveSession(client, user, sessionId);
    const now = ctx.clock.now();
    if (!['authorized', 'active'].includes(session.status) || session.expires_at <= now) {
      throw sessionOver(session.status, session.end_reason);
    }
    const asset = await one(client, 'SELECT duration_ms FROM media_assets WHERE id=$1', [session.asset_id]);
    const duration = asset!.duration_ms as number;
    const position = Math.min(input.positionMs, duration);
    const completed = position >= duration * COMPLETION_THRESHOLD;
    const written = await client.query(
      `INSERT INTO watch_progress AS w (user_id,title_id,position_ms,duration_ms,completed,session_started_at,seq,device_id,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (user_id,title_id) DO UPDATE SET position_ms=EXCLUDED.position_ms, duration_ms=EXCLUDED.duration_ms,
         completed=EXCLUDED.completed, session_started_at=EXCLUDED.session_started_at, seq=EXCLUDED.seq,
         device_id=EXCLUDED.device_id, updated_at=EXCLUDED.updated_at
       WHERE EXCLUDED.session_started_at > w.session_started_at
          OR (EXCLUDED.session_started_at = w.session_started_at AND EXCLUDED.seq > w.seq)`,
      [user.id, session.title_id, position, duration, completed, session.started_at, input.seq, user.deviceId, now],
    );
    await client.query('UPDATE watch_history SET watched_ms=GREATEST(watched_ms,$2), completed=completed OR $3, updated_at=$4 WHERE session_id=$1', [
      session.id,
      position,
      completed,
      now,
    ]);
    const current = await one(client, 'SELECT position_ms AS "positionMs", completed FROM watch_progress WHERE user_id=$1 AND title_id=$2', [user.id, session.title_id]);
    return { applied: written.rowCount === 1, ...current };
  });
}

/** Asked by the edge verifier before serving media. Fails closed on anything unexpected. */
export async function introspect(ctx: Context, sessionId: string) {
  return tx(ctx.db, async (client) => {
    const session = await one(client, `SELECT s.*, d.revoked_at AS device_revoked FROM playback_sessions s JOIN devices d ON d.id=s.device_id WHERE s.id=$1`, [sessionId]);
    if (!session) return { active: false, reason: 'unknown_session' };
    if (!['authorized', 'active'].includes(session.status)) return { active: false, reason: session.end_reason ?? session.status };
    const now = ctx.clock.now();
    if (session.expires_at <= now) {
      await endSession(client, session.id, 'expired', 'heartbeat_timeout', now);
      return { active: false, reason: 'heartbeat_timeout' };
    }
    if (session.device_revoked) {
      await endSession(client, session.id, 'revoked', 'device_revoked', now);
      return { active: false, reason: 'device_revoked' };
    }
    // Re-evaluated here so a lapsed subscription is refused even if no event or sweeper has run yet.
    const access = await evaluateAccess(client, session.user_id, session.title_id, now);
    if (!access.ok || access.asset.assetId !== session.asset_id) {
      const reason = access.ok ? 'asset_replaced' : access.code;
      await endSession(client, session.id, 'revoked', reason, now);
      return { active: false, reason };
    }
    return { active: true, userId: session.user_id, deviceId: session.device_id, assetId: session.asset_id };
  });
}
