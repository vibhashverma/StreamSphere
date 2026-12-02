/**
 * Subscription state machine. Every change goes through `transition`, which in one
 * transaction updates the subscription, materialises the entitlement, appends the
 * event, revokes sessions that lost access and queues notifications.
 */
import type { SubscriptionStatus } from '@streamsphere/shared';
import type { Context } from '../../context';
import { one, type Queryable } from '../../db/index';
import { conflict } from '../../http/errors';
import { notify } from '../../services/notify';
import { revokeSessionsWithoutAccess } from '../entitlements/access';

export const GRACE_DAYS = 3;
const DAY = 86400_000;

const ALLOWED: Record<SubscriptionStatus, SubscriptionStatus[]> = {
  pending: ['active', 'failed', 'cancelled', 'refunded'],
  active: ['active', 'grace', 'cancelled', 'expired', 'refunded'],
  grace: ['active', 'grace', 'cancelled', 'expired', 'refunded'],
  expired: ['grace', 'refunded'], // grace only through an audited support action
  cancelled: ['refunded'],
  refunded: [],
  failed: [],
};

export const canTransition = (from: SubscriptionStatus, to: SubscriptionStatus) => ALLOWED[from].includes(to);

export interface SubscriptionRow {
  id: string;
  user_id: string;
  plan_id: string;
  status: SubscriptionStatus;
  current_period_end: Date | null;
  grace_until: Date | null;
  cancel_at_period_end: boolean;
  provider_ref: string;
  last_provider_seq: number;
}

export async function transition(
  ctx: Context,
  db: Queryable,
  subscription: SubscriptionRow,
  to: SubscriptionStatus,
  options: { type: string; actor: string; periodEnd?: Date | null; graceUntil?: Date | null; detail?: object },
): Promise<void> {
  if (!canTransition(subscription.status, to)) {
    throw conflict('invalid_state_transition', `A ${subscription.status} subscription cannot become ${to}`);
  }
  const now = ctx.clock.now();
  const periodEnd = options.periodEnd !== undefined ? options.periodEnd : subscription.current_period_end;
  const graceUntil = to === 'grace' ? (options.graceUntil ?? new Date(now.getTime() + GRACE_DAYS * DAY)) : null;
  await db.query(
    `UPDATE subscriptions SET status=$2, current_period_end=$3, grace_until=$4, updated_at=$5,
            cancel_at_period_end = CASE WHEN $2 = 'active' THEN cancel_at_period_end ELSE false END
     WHERE id=$1`,
    [subscription.id, to, periodEnd, graceUntil, now],
  );

  const validUntil = to === 'grace' ? graceUntil : to === 'active' ? periodEnd : null;
  if (validUntil) {
    await db.query(
      `INSERT INTO entitlements(user_id, subscription_id, tier, valid_from, valid_until, updated_at)
       SELECT $1, $2, tier, $3, $4, $3 FROM plans WHERE id=$5
       ON CONFLICT (subscription_id) DO UPDATE SET tier=EXCLUDED.tier, valid_until=EXCLUDED.valid_until, revoked_at=NULL, updated_at=EXCLUDED.updated_at`,
      [subscription.user_id, subscription.id, now, validUntil, subscription.plan_id],
    );
  } else {
    await db.query('UPDATE entitlements SET revoked_at=COALESCE(revoked_at,$2), updated_at=$2 WHERE subscription_id=$1', [subscription.id, now]);
  }

  const event = await one(db, 'INSERT INTO subscription_events(subscription_id,type,from_status,to_status,actor,detail,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [
    subscription.id,
    options.type,
    subscription.status,
    to,
    options.actor,
    JSON.stringify(options.detail ?? {}),
    now,
  ]);
  await revokeSessionsWithoutAccess(ctx, db, { userId: subscription.user_id });
  await notify(db, {
    userId: subscription.user_id,
    type: 'subscription',
    title: `Subscription ${to}`,
    body: `Your StreamSphere subscription is now ${to}.`,
    dedupeKey: `subscription-event:${event!.id}`,
  });
  subscription.status = to;
  subscription.current_period_end = periodEnd;
  subscription.grace_until = graceUntil;
}

/** Moves time-lapsed subscriptions to their terminal state. Access checks do not depend on this running. */
export async function expireDueSubscriptions(ctx: Context, db: Queryable, userId?: string): Promise<number> {
  const now = ctx.clock.now();
  const due = (
    await db.query(
      `SELECT * FROM subscriptions WHERE ($2::uuid IS NULL OR user_id=$2)
         AND ((status='active' AND current_period_end <= $1) OR (status='grace' AND grace_until <= $1))
       FOR UPDATE SKIP LOCKED`,
      [now, userId ?? null],
    )
  ).rows as SubscriptionRow[];
  for (const sub of due) {
    await transition(ctx, db, sub, sub.cancel_at_period_end ? 'cancelled' : 'expired', {
      type: 'period_lapsed',
      actor: 'system',
    });
  }
  return due.length;
}
