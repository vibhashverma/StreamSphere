/** Subscription support and administration. Every change is audited; support actions need a reason. */
import { ROLES } from '@streamsphere/shared';
import { z } from 'zod';
import { many, one, tx } from '../../db/index';
import { AppError, conflict, invalid, notFound } from '../../http/errors';
import { route } from '../../http/types';
import { likePattern, page, pageQuery, reason } from '../../http/validate';
import { audit } from '../../services/audit';
import { revokeSessionsWithoutAccess, userTier } from '../entitlements/access';
import { expireDueSubscriptions, transition, type SubscriptionRow } from '../subscriptions/state';

const support = { auth: 'user', permission: 'subscriptions:read_any' } as const;
const admin = { auth: 'user', permission: 'admin:manage' } as const;
const protectedAdmin = { ...admin, stepUp: true, errors: ['step_up_required'] };

export const staffRoutes = [
  route({
    method: 'get',
    path: '/support/users',
    ...support,
    tag: 'Subscription support',
    summary: 'Find customers by e-mail or name',
    query: pageQuery.extend({ q: z.string().trim().max(100).default('') }),
    handler: async ({ ctx, query }) => {
      const rows = await many(
        ctx.db,
        `SELECT u.id, u.email, u.display_name AS "displayName",
           (SELECT s.status FROM subscriptions s WHERE s.user_id=u.id ORDER BY s.created_at DESC LIMIT 1) AS "subscriptionStatus",
           count(*) OVER()::int AS total
         FROM users u WHERE u.email ILIKE $1 OR u.display_name ILIKE $1 ORDER BY u.email LIMIT $2 OFFSET $3`,
        [likePattern(query.q), query.limit, query.offset],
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
    path: '/support/users/:userId',
    ...support,
    tag: 'Subscription support',
    summary: 'Subscription and entitlement timeline, sessions, devices and prior support actions (no card data exists)',
    handler: async ({ ctx, params }) => {
      const user = await one(ctx.db, 'SELECT id, email, display_name AS "displayName", status FROM users WHERE id=$1', [params.userId]);
      if (!user) throw notFound('User');
      await tx(ctx.db, (client) => expireDueSubscriptions(ctx, client, user.id));
      return {
        user,
        entitledTier: (await userTier(ctx.db, user.id, ctx.clock.now())).tier,
        subscriptions: await many(
          ctx.db,
          'SELECT s.id, p.name AS plan, s.status, s.current_period_end AS "currentPeriodEnd", s.grace_until AS "graceUntil", s.cancel_at_period_end AS "cancelAtPeriodEnd", s.created_at AS "createdAt" FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.user_id=$1 ORDER BY s.created_at DESC',
          [user.id],
        ),
        timeline: await many(
          ctx.db,
          'SELECT e.id, e.type, e.from_status AS "from", e.to_status AS "to", e.actor, e.detail, e.created_at AS "at" FROM subscription_events e JOIN subscriptions s ON s.id=e.subscription_id WHERE s.user_id=$1 ORDER BY e.id DESC LIMIT 100',
          [user.id],
        ),
        entitlements: await many(
          ctx.db,
          'SELECT tier, valid_from AS "validFrom", valid_until AS "validUntil", revoked_at AS "revokedAt" FROM entitlements WHERE user_id=$1 ORDER BY valid_from DESC',
          [user.id],
        ),
        sessions: await many(
          ctx.db,
          'SELECT s.id, s.status, s.end_reason AS "endReason", d.name AS device, s.started_at AS "startedAt" FROM playback_sessions s JOIN devices d ON d.id=s.device_id WHERE s.user_id=$1 ORDER BY s.started_at DESC LIMIT 20',
          [user.id],
        ),
        devices: await many(
          ctx.db,
          'SELECT id, name, platform, last_seen_at AS "lastSeenAt", revoked_at AS "revokedAt" FROM devices WHERE user_id=$1 ORDER BY last_seen_at DESC LIMIT 20',
          [user.id],
        ),
        actions: await many(
          ctx.db,
          "SELECT action, reason, detail, created_at AS at FROM audit_logs WHERE entity_type='user' AND entity_id=$1 AND action LIKE 'support.%' ORDER BY id DESC LIMIT 50",
          [user.id],
        ),
      };
    },
  }),
  route({
    method: 'post',
    path: '/support/users/:userId/actions',
    auth: 'user',
    permission: 'support:act',
    tag: 'Subscription support',
    summary: 'Documented support actions with a mandatory reason',
    idempotency: 'key',
    body: z.object({ action: z.enum(['extend_grace', 'revoke_sessions', 'resync_entitlements']), days: z.number().int().min(1).max(14).optional(), reason }),
    errors: ['no_subscription', 'invalid_state_transition'],
    handler: ({ ctx, user, params, body, requestId }) =>
      tx(ctx.db, async (client) => {
        const target = await one(client, 'SELECT id FROM users WHERE id=$1 FOR UPDATE', [params.userId]);
        if (!target) throw notFound('User');
        if (target.id === user.id) throw new AppError(403, 'forbidden', 'Support staff cannot act on their own account');
        let result: Record<string, unknown> = {};
        if (body.action === 'extend_grace') {
          if (!body.days) throw invalid('days is required to extend a grace period');
          await expireDueSubscriptions(ctx, client, target.id);
          const sub = (await one(
            client,
            "SELECT * FROM subscriptions WHERE user_id=$1 AND status IN ('active','grace','expired') ORDER BY (status<>'expired') DESC, created_at DESC LIMIT 1 FOR UPDATE",
            [target.id],
          )) as SubscriptionRow | undefined;
          if (!sub) throw conflict('no_subscription', 'There is no subscription that can be given a grace period');
          if (sub.status === 'expired' && (await one(client, "SELECT 1 FROM subscriptions WHERE user_id=$1 AND status IN ('pending','active','grace')", [target.id]))) {
            throw conflict('invalid_state_transition', 'The customer already has another live subscription');
          }
          const from = Math.max(ctx.clock.now().getTime(), sub.grace_until?.getTime() ?? 0, sub.status === 'active' ? (sub.current_period_end?.getTime() ?? 0) : 0);
          const graceUntil = new Date(from + body.days * 86400_000);
          await transition(ctx, client, sub, 'grace', { type: 'support_grace', actor: user.id, graceUntil, detail: { days: body.days, reason: body.reason } });
          result = { graceUntil };
        } else if (body.action === 'revoke_sessions') {
          const out = await client.query(
            "UPDATE playback_sessions SET status='revoked', end_reason='support_revoked', ended_at=$2 WHERE user_id=$1 AND status IN ('authorized','active')",
            [target.id, ctx.clock.now()],
          );
          result = { revokedSessions: out.rowCount };
        } else {
          // Rebuilds materialised entitlements from the authoritative subscription rows.
          const repaired = await client.query(
            `INSERT INTO entitlements(user_id,subscription_id,tier,valid_from,valid_until,revoked_at,updated_at)
             SELECT s.user_id, s.id, p.tier, $2, COALESCE(CASE WHEN s.status='grace' THEN s.grace_until ELSE s.current_period_end END, $2),
                    CASE WHEN s.status IN ('active','grace') THEN NULL ELSE $2::timestamptz END, $2
             FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.user_id=$1 AND s.status <> 'pending' AND s.status <> 'failed'
             ON CONFLICT (subscription_id) DO UPDATE SET tier=EXCLUDED.tier, valid_until=EXCLUDED.valid_until,
               revoked_at=CASE WHEN EXCLUDED.revoked_at IS NULL THEN NULL ELSE COALESCE(entitlements.revoked_at, EXCLUDED.revoked_at) END,
               updated_at=EXCLUDED.updated_at`,
            [target.id, ctx.clock.now()],
          );
          result = { entitlementsRebuilt: repaired.rowCount, revokedSessions: await revokeSessionsWithoutAccess(ctx, client, { userId: target.id }) };
        }
        await audit(client, { actor: user, action: `support.${body.action}`, entityType: 'user', entityId: target.id, reason: body.reason, detail: result, requestId });
        return result;
      }),
  }),
  route({
    method: 'get',
    path: '/admin/users',
    ...admin,
    tag: 'Administration',
    summary: 'Users and roles',
    query: pageQuery.extend({ q: z.string().trim().max(100).default('') }),
    handler: async ({ ctx, query }) => {
      const rows = await many(
        ctx.db,
        `SELECT u.id, u.email, u.display_name AS "displayName", u.status, COALESCE(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL),'{}') AS roles, count(*) OVER()::int AS total
         FROM users u LEFT JOIN user_roles r ON r.user_id=u.id WHERE u.email ILIKE $1 OR u.display_name ILIKE $1 GROUP BY u.id ORDER BY u.email LIMIT $2 OFFSET $3`,
        [likePattern(query.q), query.limit, query.offset],
      );
      return page(
        rows.map(({ total, ...r }) => r),
        rows[0]?.total ?? 0,
        query,
      );
    },
  }),
  route({
    method: 'put',
    path: '/admin/users/:userId/roles',
    ...protectedAdmin,
    tag: 'Administration',
    summary: 'Replace a user’s roles (step-up required)',
    body: z.object({ roles: z.array(z.enum(ROLES)).min(1).max(5), reason }),
    handler: ({ ctx, user, params, body, requestId }) =>
      tx(ctx.db, async (client) => {
        if (params.userId === user.id && !body.roles.includes('admin')) throw conflict('self_lockout', 'You cannot remove your own admin role');
        if (!(await one(client, 'SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [params.userId]))) throw notFound('User');
        await client.query('DELETE FROM user_roles WHERE user_id=$1', [params.userId]);
        for (const role of new Set(body.roles)) await client.query('INSERT INTO user_roles(user_id,role) VALUES ($1,$2)', [params.userId, role]);
        await audit(client, {
          actor: user,
          action: 'admin.roles_changed',
          entityType: 'user',
          entityId: params.userId!,
          reason: body.reason,
          detail: { roles: body.roles },
          requestId,
        });
        return { roles: body.roles };
      }),
  }),
  route({
    method: 'put',
    path: '/admin/users/:userId/status',
    ...protectedAdmin,
    tag: 'Administration',
    summary: 'Disable or enable an account; disabling revokes logins and sessions (step-up required)',
    body: z.object({ status: z.enum(['active', 'disabled']), reason }),
    handler: ({ ctx, user, params, body, requestId }) =>
      tx(ctx.db, async (client) => {
        if (params.userId === user.id) throw conflict('self_lockout', 'You cannot change your own account status');
        const updated = await one(client, 'UPDATE users SET status=$2 WHERE id=$1 RETURNING id', [params.userId, body.status]);
        if (!updated) throw notFound('User');
        if (body.status === 'disabled') {
          await client.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [updated.id]);
          await revokeSessionsWithoutAccess(ctx, client, { userId: updated.id });
        }
        await audit(client, { actor: user, action: `admin.user_${body.status}`, entityType: 'user', entityId: updated.id, reason: body.reason, requestId });
        return { status: body.status };
      }),
  }),
  route({
    method: 'get',
    path: '/admin/device-policies',
    ...admin,
    tag: 'Administration',
    summary: 'Device and stream policies per plan',
    handler: async ({ ctx }) => ({
      data: await many(
        ctx.db,
        'SELECT d.id, COALESCE(p.name, \'No plan (free)\') AS plan, d.max_devices AS "maxDevices", d.max_streams AS "maxStreams", d.session_timeout_seconds AS "sessionTimeoutSeconds", d.heartbeat_seconds AS "heartbeatSeconds" FROM device_policies d LEFT JOIN plans p ON p.id=d.plan_id ORDER BY p.tier NULLS FIRST',
      ),
    }),
  }),
  route({
    method: 'put',
    path: '/admin/device-policies/:policyId',
    ...protectedAdmin,
    tag: 'Administration',
    summary: 'Change limits (step-up required)',
    body: z
      .object({
        maxDevices: z.number().int().min(1).max(50),
        maxStreams: z.number().int().min(1).max(20),
        sessionTimeoutSeconds: z.number().int().min(15).max(3600),
        heartbeatSeconds: z.number().int().min(2).max(600),
        reason,
      })
      .refine((p) => p.heartbeatSeconds < p.sessionTimeoutSeconds, 'heartbeat must be shorter than the session timeout'),
    handler: ({ ctx, user, params, body, requestId }) =>
      tx(ctx.db, async (client) => {
        const row = await one(client, 'UPDATE device_policies SET max_devices=$2, max_streams=$3, session_timeout_seconds=$4, heartbeat_seconds=$5 WHERE id=$1 RETURNING id', [
          params.policyId,
          body.maxDevices,
          body.maxStreams,
          body.sessionTimeoutSeconds,
          body.heartbeatSeconds,
        ]);
        if (!row) throw notFound('Policy');
        await audit(client, { actor: user, action: 'admin.policy_changed', entityType: 'device_policy', entityId: row.id, reason: body.reason, detail: body, requestId });
        return { id: row.id };
      }),
  }),
  route({
    method: 'patch',
    path: '/admin/plans/:planId',
    ...protectedAdmin,
    tag: 'Administration',
    summary: 'Change a plan name, price (minor units) or availability (step-up required)',
    body: z.object({ name: z.string().min(1).max(60).optional(), priceMinor: z.number().int().min(0).max(10_000_000).optional(), active: z.boolean().optional(), reason }),
    handler: ({ ctx, user, params, body, requestId }) =>
      tx(ctx.db, async (client) => {
        const row = await one(
          client,
          'UPDATE plans SET name=COALESCE($2,name), price_minor=COALESCE($3,price_minor), active=COALESCE($4,active) WHERE id=$1 RETURNING id, name, price_minor AS "priceMinor", active',
          [params.planId, body.name ?? null, body.priceMinor ?? null, body.active ?? null],
        );
        if (!row) throw notFound('Plan');
        await audit(client, { actor: user, action: 'admin.plan_changed', entityType: 'plan', entityId: row.id, reason: body.reason, detail: body, requestId });
        return row;
      }),
  }),
  route({
    method: 'get',
    path: '/admin/audit',
    auth: 'user',
    permission: 'audit:read',
    tag: 'Administration',
    summary: 'Append-only audit log',
    query: pageQuery.extend({ action: z.string().max(60).optional() }),
    handler: async ({ ctx, query }) => {
      const rows = await many(
        ctx.db,
        `SELECT a.id, u.display_name AS actor, a.actor_roles AS roles, a.action, a.entity_type AS "entityType", a.entity_id AS "entityId", a.reason, a.request_id AS "requestId", a.created_at AS at, count(*) OVER()::int AS total
         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE ($3::text IS NULL OR a.action LIKE $3) ORDER BY a.id DESC LIMIT $1 OFFSET $2`,
        [query.limit, query.offset, query.action ? likePattern(query.action) : null],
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
    path: '/admin/overview',
    ...admin,
    tag: 'Administration',
    summary: 'System counters and dependency status',
    handler: async ({ ctx }) => ({
      counts: await one(
        ctx.db,
        `SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM titles WHERE status='published') AS "publishedTitles",
        (SELECT count(*)::int FROM subscriptions WHERE status IN ('active','grace')) AS "liveSubscriptions",
        (SELECT count(*)::int FROM playback_sessions WHERE status IN ('authorized','active') AND expires_at > now()) AS "activeSessions",
        (SELECT count(*)::int FROM processing_jobs WHERE status IN ('queued','running')) AS "pendingJobs",
        (SELECT count(*)::int FROM processing_jobs WHERE status IN ('failed','dead')) AS "failedJobs",
        (SELECT count(*)::int FROM email_outbox WHERE status<>'sent') AS "unsentEmail"`,
      ),
      dependencies: { storage: await ctx.storage.healthy(), cache: { kind: ctx.cache.kind, healthy: await ctx.cache.healthy() } },
      integrations: { payments: 'sandbox (mock)', email: 'file sink (mock)', cdn: 'edge verifier (CDN mock)', storage: ctx.storage.driver },
    }),
  }),
];
