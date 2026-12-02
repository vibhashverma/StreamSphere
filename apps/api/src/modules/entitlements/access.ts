/**
 * The single playback access decision. Authorize, heartbeat, edge introspection,
 * catalog badges and recommendations all use these rules. Nothing from the client
 * (plan, expiry, entitlement) is an input.
 */
import type { Context } from '../../context';
import { many, one, type Queryable } from '../../db/index';

export type DenialCode =
  'account_disabled' | 'title_unavailable' | 'outside_availability_window' | 'processing_not_ready' | 'subscription_required' | 'subscription_expired' | 'plan_upgrade_required';

export const DENIAL_MESSAGES: Record<DenialCode, string> = {
  account_disabled: 'This account is disabled',
  title_unavailable: 'This title is not available',
  outside_availability_window: 'This title is not available at this time',
  processing_not_ready: 'This title is still being processed',
  subscription_required: 'Subscribe to watch this title',
  subscription_expired: 'Your subscription has ended. Renew to keep watching',
  plan_upgrade_required: 'Your plan does not include this title',
};

export interface PlayableAsset {
  assetId: string;
  profileVersion: number;
  outputPrefix: string;
  durationMs: number;
}
export type Access = { ok: true; asset: PlayableAsset } | { ok: false; code: DenialCode };

export async function userTier(db: Queryable, userId: string, now: Date): Promise<{ tier: number; had: boolean }> {
  const row = await one(
    db,
    `SELECT COALESCE(max(tier) FILTER (WHERE revoked_at IS NULL AND valid_from <= $2 AND valid_until > $2), 0) AS tier,
            count(*) > 0 AS had
     FROM entitlements WHERE user_id = $1`,
    [userId, now],
  );
  return { tier: Number(row!.tier), had: Boolean(row!.had) };
}

/** SQL predicate: title t (and its series, for episodes) is published and inside a window at $n. */
export const availableSql = (alias: string, now: string) => `(
  ${alias}.status = 'published'
  AND EXISTS (SELECT 1 FROM availability_windows w WHERE w.title_id = ${alias}.id
              AND w.starts_at <= ${now} AND (w.ends_at IS NULL OR w.ends_at > ${now}))
  AND (${alias}.parent_id IS NULL OR EXISTS (SELECT 1 FROM titles p WHERE p.id = ${alias}.parent_id AND p.status = 'published'))
)`;

export async function evaluateAccess(db: Queryable, userId: string, titleId: string, now: Date): Promise<Access> {
  const user = await one(db, 'SELECT status FROM users WHERE id=$1', [userId]);
  if (user?.status !== 'active') return { ok: false, code: 'account_disabled' };

  const row = await one(
    db,
    `SELECT t.status, t.min_tier, t.kind, p.status AS parent_status,
            EXISTS (SELECT 1 FROM availability_windows w WHERE w.title_id = t.id
                    AND w.starts_at <= $2 AND (w.ends_at IS NULL OR w.ends_at > $2)) AS in_window,
            a.id AS asset_id, a.profile_version, a.output_prefix, a.duration_ms
     FROM titles t
     LEFT JOIN titles p ON p.id = t.parent_id
     LEFT JOIN media_assets a ON a.title_id = t.id AND a.is_active AND a.status = 'ready'
     WHERE t.id = $1`,
    [titleId, now],
  );
  if (!row || row.status !== 'published' || (row.parent_status && row.parent_status !== 'published')) {
    return { ok: false, code: 'title_unavailable' };
  }
  if (!row.in_window) return { ok: false, code: 'outside_availability_window' };
  if (!row.asset_id) return { ok: false, code: 'processing_not_ready' };
  if (row.min_tier > 0) {
    const { tier, had } = await userTier(db, userId, now);
    if (tier === 0) return { ok: false, code: had ? 'subscription_expired' : 'subscription_required' };
    if (tier < row.min_tier) return { ok: false, code: 'plan_upgrade_required' };
  }
  return {
    ok: true,
    asset: {
      assetId: row.asset_id,
      profileVersion: row.profile_version,
      outputPrefix: row.output_prefix,
      durationMs: row.duration_ms,
    },
  };
}

export async function endSession(db: Queryable, sessionId: string, status: 'ended' | 'expired' | 'revoked', reason: string, now: Date) {
  await db.query("UPDATE playback_sessions SET status=$2, end_reason=$3, ended_at=$4 WHERE id=$1 AND status IN ('authorized','active')", [sessionId, status, reason, now]);
}

/** Revokes every live session whose access no longer holds. Called after any entitlement or catalog change. */
export async function revokeSessionsWithoutAccess(ctx: Context, db: Queryable, filter: { userId?: string; titleId?: string }): Promise<number> {
  const now = ctx.clock.now();
  const live = await many(
    db,
    `SELECT s.id, s.user_id, s.title_id, s.asset_id FROM playback_sessions s
     LEFT JOIN titles t ON t.id = s.title_id
     WHERE s.status IN ('authorized','active')
       AND ($1::uuid IS NULL OR s.user_id = $1) AND ($2::uuid IS NULL OR s.title_id = $2 OR t.parent_id = $2)`,
    [filter.userId ?? null, filter.titleId ?? null],
  );
  let revoked = 0;
  for (const session of live) {
    const access = await evaluateAccess(db, session.user_id, session.title_id, now);
    if (!access.ok || access.asset.assetId !== session.asset_id) {
      await endSession(db, session.id, 'revoked', access.ok ? 'asset_replaced' : access.code, now);
      ctx.metrics.inc('playback_sessions_revoked_total');
      revoked += 1;
    }
  }
  return revoked;
}
