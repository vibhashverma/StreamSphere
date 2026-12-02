import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Context } from '../../context';
import { many, one, tx, type Queryable } from '../../db/index';
import { AppError, conflict, notFound } from '../../http/errors';
import { route } from '../../http/types';
import { slug } from '../../http/validate';
import { audit } from '../../services/audit';
import { userTier } from '../entitlements/access';
import { deliverEvent } from '../payments/sandbox';
import { handleWebhook, SIGNATURE_HEADER } from '../payments/webhook';
import { expireDueSubscriptions, transition, type SubscriptionRow } from './state';

export async function subscriptionView(ctx: Context, db: Queryable, userId: string) {
  const subscription = await one(
    db,
    `SELECT s.id, s.status, s.current_period_end AS "currentPeriodEnd", s.grace_until AS "graceUntil",
            s.cancel_at_period_end AS "cancelAtPeriodEnd", p.code AS "planCode", p.name AS "planName",
            p.price_minor AS "priceMinor", p.currency
     FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.user_id=$1
     ORDER BY (s.status IN ('active','grace','pending')) DESC, s.created_at DESC LIMIT 1`,
    [userId],
  );
  return { subscription: subscription ?? null, entitledTier: (await userTier(db, userId, ctx.clock.now())).tier };
}

const liveSubscription = (db: Queryable, userId: string) =>
  one<SubscriptionRow>(db, "SELECT * FROM subscriptions WHERE user_id=$1 AND status IN ('active','grace','pending') FOR UPDATE", [userId]);

async function createPayment(db: Queryable, sub: { id: string; user_id: string; plan_id: string }, kind: 'initial' | 'renewal') {
  const ref = `pay_${randomUUID()}`;
  await db.query(
    `INSERT INTO payments(user_id,subscription_id,amount_minor,currency,kind,provider_ref)
     SELECT $1,$2,price_minor,currency,$3,$4 FROM plans WHERE id=$5`,
    [sub.user_id, sub.id, kind, ref, sub.plan_id],
  );
  return { paymentRef: ref, sandbox: true };
}

export const subscriptionRoutes = [
  route({
    method: 'get',
    path: '/plans',
    tag: 'Subscriptions',
    summary: 'List active plans with their device limits (prices in minor units)',
    auth: 'public',
    handler: async ({ ctx }) => ({
      data: await many(
        ctx.db,
        `SELECT p.id, p.code, p.name, p.tier, p.price_minor AS "priceMinor", p.currency, p.period_days AS "periodDays",
                d.max_streams AS "maxStreams", d.max_devices AS "maxDevices"
         FROM plans p LEFT JOIN device_policies d ON d.plan_id=p.id WHERE p.active ORDER BY p.tier`,
      ),
    }),
  }),
  route({
    method: 'get',
    path: '/me/subscription',
    tag: 'Subscriptions',
    summary: 'My subscription and currently entitled tier',
    auth: 'user',
    handler: async ({ ctx, user }) => {
      await tx(ctx.db, (client) => expireDueSubscriptions(ctx, client, user.id));
      return subscriptionView(ctx, ctx.db, user.id);
    },
  }),
  route({
    method: 'post',
    path: '/subscriptions/checkout',
    tag: 'Subscriptions',
    summary: 'Start a sandbox checkout for a new subscription',
    auth: 'user',
    idempotency: 'key',
    status: 201,
    body: z.object({ planCode: slug }),
    errors: ['subscription_exists'],
    handler: async ({ ctx, user, body }) =>
      tx(ctx.db, async (client) => {
        await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user.id]);
        await expireDueSubscriptions(ctx, client, user.id);
        const plan = await one(client, 'SELECT id FROM plans WHERE code=$1 AND active', [body.planCode]);
        if (!plan) throw notFound('Plan');
        const existing = await liveSubscription(client, user.id);
        if (existing && existing.status !== 'pending') {
          throw conflict('subscription_exists', 'You already have a subscription');
        }
        // An abandoned checkout is closed before a new one starts.
        if (existing) await transition(ctx, client, existing, 'cancelled', { type: 'checkout_abandoned', actor: user.id });
        const sub = await one(client, "INSERT INTO subscriptions(user_id,plan_id,status,provider_ref) VALUES ($1,$2,'pending',$3) RETURNING *", [
          user.id,
          plan.id,
          `sub_${randomUUID()}`,
        ]);
        return { subscriptionId: sub!.id, ...(await createPayment(client, sub as SubscriptionRow, 'initial')) };
      }),
  }),
  route({
    method: 'post',
    path: '/subscriptions/renew',
    tag: 'Subscriptions',
    summary: 'Start a sandbox renewal payment for the current subscription',
    auth: 'user',
    idempotency: 'key',
    status: 201,
    errors: ['no_subscription'],
    handler: async ({ ctx, user }) =>
      tx(ctx.db, async (client) => {
        await expireDueSubscriptions(ctx, client, user.id);
        const sub = await liveSubscription(client, user.id);
        if (!sub || sub.status === 'pending') throw conflict('no_subscription', 'There is no subscription to renew');
        return { subscriptionId: sub.id, ...(await createPayment(client, sub, 'renewal')) };
      }),
  }),
  route({
    method: 'post',
    path: '/subscriptions/cancel',
    tag: 'Subscriptions',
    summary: 'Cancel at period end, or immediately (ends playback at once)',
    auth: 'user',
    idempotency: 'key',
    body: z.object({ immediately: z.boolean().default(false) }),
    errors: ['no_subscription'],
    handler: async ({ ctx, user, body, requestId }) =>
      tx(ctx.db, async (client) => {
        const sub = await liveSubscription(client, user.id);
        if (!sub || sub.status === 'pending') throw conflict('no_subscription', 'There is no subscription to cancel');
        if (body.immediately) {
          await transition(ctx, client, sub, 'cancelled', { type: 'user_cancelled', actor: user.id });
        } else {
          await client.query('UPDATE subscriptions SET cancel_at_period_end=true, updated_at=$2 WHERE id=$1', [sub.id, ctx.clock.now()]);
          await client.query("INSERT INTO subscription_events(subscription_id,type,from_status,to_status,actor) VALUES ($1,'cancel_scheduled',$2,$2,$3)", [
            sub.id,
            sub.status,
            user.id,
          ]);
        }
        await audit(client, { actor: user, action: 'subscription.cancel', entityType: 'subscription', entityId: sub.id, detail: body, requestId });
        return subscriptionView(ctx, client, user.id);
      }),
  }),
  route({
    method: 'post',
    path: '/subscriptions/resume',
    tag: 'Subscriptions',
    summary: 'Undo a scheduled cancellation',
    auth: 'user',
    idempotency: 'key',
    errors: ['nothing_to_resume'],
    handler: async ({ ctx, user }) =>
      tx(ctx.db, async (client) => {
        const sub = await liveSubscription(client, user.id);
        if (!sub?.cancel_at_period_end) throw conflict('nothing_to_resume', 'No cancellation is scheduled');
        await client.query('UPDATE subscriptions SET cancel_at_period_end=false WHERE id=$1', [sub.id]);
        await client.query("INSERT INTO subscription_events(subscription_id,type,from_status,to_status,actor) VALUES ($1,'cancel_reverted',$2,$2,$3)", [
          sub.id,
          sub.status,
          user.id,
        ]);
        return subscriptionView(ctx, client, user.id);
      }),
  }),
  route({
    method: 'post',
    path: '/sandbox/payments/:paymentRef/complete',
    tag: 'Payment sandbox (mock)',
    summary: 'MOCK: the owner chooses the outcome; the sandbox then calls the signed webhook',
    auth: 'user',
    body: z.object({ outcome: z.enum(['succeed', 'fail']) }),
    errors: ['payment_already_processed', 'payment_provider_error'],
    handler: async ({ ctx, user, params, body }) => {
      const payment = await one(
        ctx.db,
        'SELECT p.status, s.provider_ref AS sub_ref FROM payments p JOIN subscriptions s ON s.id=p.subscription_id WHERE p.provider_ref=$1 AND p.user_id=$2',
        [params.paymentRef, user.id],
      );
      if (!payment) throw notFound('Payment');
      if (payment.status !== 'pending') throw conflict('payment_already_processed', 'This payment was already processed');
      const delivered = await deliverEvent(ctx, {
        type: body.outcome === 'succeed' ? 'payment.succeeded' : 'payment.failed',
        subscriptionRef: payment.sub_ref,
        paymentRef: params.paymentRef,
      });
      return { webhookOutcome: delivered.outcome, ...(await subscriptionView(ctx, ctx.db, user.id)) };
    },
  }),
  route({
    method: 'post',
    path: '/sandbox/subscriptions/:subscriptionId/simulate',
    tag: 'Payment sandbox (mock)',
    summary: 'MOCK (non-production): staff simulate a refund, provider cancellation, failed renewal or lapse',
    auth: 'user',
    permission: 'support:act',
    body: z.object({ event: z.enum(['refund', 'cancel', 'renewal_failed', 'lapse']) }),
    handler: async ({ ctx, user, params, body, requestId }) => {
      if (ctx.config.production) throw new AppError(403, 'forbidden', 'Simulation is disabled in production');
      const sub = (await one(ctx.db, 'SELECT * FROM subscriptions WHERE id=$1', [params.subscriptionId])) as SubscriptionRow | undefined;
      if (!sub) throw notFound('Subscription');
      await audit(ctx.db, { actor: user, action: `sandbox.simulate_${body.event}`, entityType: 'subscription', entityId: sub.id, requestId });
      if (body.event === 'lapse') {
        await tx(ctx.db, async (client) => {
          const past = new Date(ctx.clock.now().getTime() - 1000);
          await client.query(
            'UPDATE subscriptions SET current_period_end=$2::timestamptz, grace_until = CASE WHEN grace_until IS NULL THEN NULL ELSE $2::timestamptz END WHERE id=$1',
            [sub.id, past],
          );
          await client.query('UPDATE entitlements SET valid_until=$2, valid_from=LEAST(valid_from,$2) WHERE subscription_id=$1', [sub.id, past]);
          await expireDueSubscriptions(ctx, client, sub.user_id);
        });
      } else {
        const type = body.event === 'refund' ? 'subscription.refunded' : body.event === 'cancel' ? 'subscription.cancelled' : 'payment.failed';
        await deliverEvent(ctx, { type, subscriptionRef: sub.provider_ref });
      }
      return subscriptionView(ctx, ctx.db, sub.user_id);
    },
  }),
  route({
    method: 'post',
    path: '/webhooks/payments',
    tag: 'Webhooks',
    summary: `Payment provider webhook; authenticated by the ${SIGNATURE_HEADER} HMAC header`,
    auth: 'webhook',
    errors: ['invalid_signature'],
    handler: async ({ ctx, req, body, requestId }) => handleWebhook(ctx, body as unknown as Buffer, req.get(SIGNATURE_HEADER) ?? '', requestId),
  }),
];
