import { z } from 'zod';
import { many, one, tx } from '../../db/index';
import { notFound } from '../../http/errors';
import { route } from '../../http/types';
import { page, pageQuery, uuid } from '../../http/validate';
import { audit } from '../../services/audit';
import { endSession } from '../entitlements/access';
import { authorizePlayback, heartbeat, introspect, recordProgress } from './service';

export const playbackRoutes = [
  route({
    method: 'post',
    path: '/playback/authorize',
    tag: 'Playback',
    summary: 'Check entitlement, availability and device limits; create a session and a signed, short-lived manifest URL',
    auth: 'user',
    idempotency: 'domain',
    rateLimit: 'authorize',
    status: 201,
    body: z.object({ titleId: uuid }),
    errors: [
      'subscription_required',
      'subscription_expired',
      'plan_upgrade_required',
      'outside_availability_window',
      'title_unavailable',
      'processing_not_ready',
      'device_limit',
      'stream_limit',
      'session_ended',
    ],
    handler: ({ ctx, user, body, idempotencyKey }) => authorizePlayback(ctx, user, body.titleId, idempotencyKey),
  }),
  route({
    method: 'post',
    path: '/playback/sessions/:sessionId/heartbeat',
    tag: 'Playback',
    summary: 'Keep the session alive and receive a renewed token, only while access still holds',
    auth: 'user',
    errors: ['session_revoked', 'session_ended', 'wrong_device'],
    handler: ({ ctx, user, params }) => heartbeat(ctx, user, params.sessionId!),
  }),
  route({
    method: 'put',
    path: '/playback/sessions/:sessionId/progress',
    tag: 'Watch history',
    summary: 'Idempotent progress sync; stale or out-of-order sequence numbers are not applied',
    auth: 'user',
    idempotency: 'domain',
    body: z.object({ positionMs: z.number().int().min(0).max(86_400_000), seq: z.number().int().min(1).max(10_000_000) }),
    errors: ['session_revoked', 'session_ended', 'wrong_device'],
    handler: ({ ctx, user, params, body }) => recordProgress(ctx, user, params.sessionId!, body),
  }),
  route({
    method: 'delete',
    path: '/playback/sessions/:sessionId',
    tag: 'Playback',
    summary: 'Stop one of my sessions (from any of my devices)',
    auth: 'user',
    status: 204,
    handler: async ({ ctx, user, params }) => {
      const session = await one(ctx.db, 'SELECT id FROM playback_sessions WHERE id=$1 AND user_id=$2', [params.sessionId, user.id]);
      if (!session) throw notFound('Playback session');
      await endSession(ctx.db, session.id, 'ended', 'stopped_by_user', ctx.clock.now());
    },
  }),
  route({
    method: 'get',
    path: '/me/sessions',
    tag: 'Playback',
    summary: 'My active playback sessions',
    auth: 'user',
    handler: async ({ ctx, user }) => ({
      data: await many(
        ctx.db,
        `SELECT s.id, s.status, d.name AS device, m.name AS title, s.started_at AS "startedAt", s.last_heartbeat_at AS "lastSeenAt"
         FROM playback_sessions s JOIN devices d ON d.id=s.device_id JOIN titles t ON t.id=s.title_id
         JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version
         WHERE s.user_id=$1 AND s.status IN ('authorized','active') AND s.expires_at > $2 ORDER BY s.started_at DESC`,
        [user.id, ctx.clock.now()],
      ),
    }),
  }),
  route({
    method: 'get',
    path: '/me/devices',
    tag: 'Devices',
    summary: 'My devices',
    auth: 'user',
    handler: async ({ ctx, user }) => ({
      data: (
        await many(
          ctx.db,
          `SELECT id, name, platform, created_at AS "createdAt", last_seen_at AS "lastSeenAt",
                  playback_registered_at IS NOT NULL AS "countsTowardsLimit"
           FROM devices WHERE user_id=$1 AND revoked_at IS NULL ORDER BY last_seen_at DESC`,
          [user.id],
        )
      ).map((d) => ({ ...d, current: d.id === user.deviceId })),
    }),
  }),
  route({
    method: 'delete',
    path: '/me/devices/:deviceId',
    tag: 'Devices',
    summary: 'Sign a device out: revokes its login and playback sessions',
    auth: 'user',
    status: 204,
    handler: async ({ ctx, user, params, requestId }) =>
      tx(ctx.db, async (client) => {
        const device = await one(client, 'UPDATE devices SET revoked_at=$3 WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id', [
          params.deviceId,
          user.id,
          ctx.clock.now(),
        ]);
        if (!device) throw notFound('Device');
        await client.query('UPDATE refresh_tokens SET revoked_at=now() WHERE device_id=$1 AND revoked_at IS NULL', [device.id]);
        await client.query("UPDATE playback_sessions SET status='revoked', end_reason='device_revoked', ended_at=$2 WHERE device_id=$1 AND status IN ('authorized','active')", [
          device.id,
          ctx.clock.now(),
        ]);
        await audit(client, { actor: user, action: 'device.revoke', entityType: 'device', entityId: device.id, requestId });
        return undefined;
      }),
  }),
  route({
    method: 'get',
    path: '/me/history',
    tag: 'Watch history',
    summary: 'My watch history, newest first',
    auth: 'user',
    query: pageQuery,
    handler: async ({ ctx, user, query }) => {
      const rows = await many(
        ctx.db,
        `SELECT h.id, t.id AS "titleId", t.slug, m.name, h.watched_ms AS "watchedMs", h.completed, h.platform, h.updated_at AS "watchedAt",
                count(*) OVER()::int AS total
         FROM watch_history h JOIN titles t ON t.id=h.title_id JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version
         WHERE h.user_id=$1 AND h.watched_ms > 0 ORDER BY h.updated_at DESC LIMIT $2 OFFSET $3`,
        [user.id, query.limit, query.offset],
      );
      return page(
        rows.map(({ total, ...r }) => r),
        rows[0]?.total ?? 0,
        query,
      );
    },
  }),
  route({
    method: 'get',
    path: '/me/continue-watching',
    tag: 'Watch history',
    summary: 'Unfinished titles with the saved position',
    auth: 'user',
    handler: async ({ ctx, user }) => ({
      data: await many(
        ctx.db,
        `SELECT t.id AS "titleId", t.slug, m.name, w.position_ms AS "positionMs", w.duration_ms AS "durationMs", w.updated_at AS "updatedAt"
         FROM watch_progress w JOIN titles t ON t.id=w.title_id AND t.status='published'
         JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version
         WHERE w.user_id=$1 AND NOT w.completed AND w.position_ms > 0 ORDER BY w.updated_at DESC LIMIT 20`,
        [user.id],
      ),
    }),
  }),
  route({
    method: 'post',
    path: '/internal/playback/introspect',
    tag: 'Internal (service to service)',
    summary: 'Edge verifier: is this session still entitled to media?',
    auth: 'edge',
    body: z.object({ sessionId: uuid }),
    handler: ({ ctx, body }) => introspect(ctx, body.sessionId),
  }),
];
