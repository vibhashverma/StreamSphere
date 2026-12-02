/** Signed payment webhooks: constant-time HMAC, replay window, de-duplication and ordering. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Context } from '../../context';
import { one, tx } from '../../db/index';
import { AppError, invalid, notFound } from '../../http/errors';
import { audit } from '../../services/audit';
import { canTransition, transition, type SubscriptionRow } from '../subscriptions/state';

export const SIGNATURE_HEADER = 'x-sandbox-signature';
export const REPLAY_WINDOW_SECONDS = 300;

export const eventSchema = z.object({
  eventId: z.string().min(8).max(100),
  type: z.enum(['payment.succeeded', 'payment.failed', 'subscription.cancelled', 'subscription.refunded']),
  subscriptionRef: z.string().min(8).max(100),
  paymentRef: z.string().min(8).max(100).optional(),
  seq: z.number().int().positive(),
});
export type PaymentEvent = z.infer<typeof eventSchema>;

export function signWebhook(secret: string, body: string, timestamp: number): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export function verifyWebhook(secret: string, body: string, header: string, nowSeconds: number): boolean {
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header);
  if (!match) return false;
  const timestamp = Number(match[1]);
  if (Math.abs(nowSeconds - timestamp) > REPLAY_WINDOW_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest();
  return timingSafeEqual(expected, Buffer.from(match[2]!, 'hex'));
}

export async function handleWebhook(ctx: Context, raw: Buffer, signature: string, requestId: string) {
  const body = raw.toString('utf8');
  if (!verifyWebhook(ctx.config.webhookSecret, body, signature, Math.floor(ctx.clock.now().getTime() / 1000))) {
    ctx.metrics.inc('payment_webhooks_rejected_total');
    throw new AppError(401, 'invalid_signature', 'Webhook signature is invalid or too old');
  }
  let event: PaymentEvent;
  try {
    event = eventSchema.parse(JSON.parse(body));
  } catch {
    throw invalid('Malformed webhook payload');
  }

  return tx(ctx.db, async (client) => {
    // Locking the subscription serialises deliveries for it, including concurrent duplicates.
    const sub = (await one(client, 'SELECT * FROM subscriptions WHERE provider_ref=$1 FOR UPDATE', [event.subscriptionRef])) as SubscriptionRow | undefined;
    if (!sub) throw notFound('Subscription');
    const seen = await one(client, 'SELECT outcome FROM payment_webhook_events WHERE event_id=$1', [event.eventId]);
    if (seen) return { received: true, duplicate: true, outcome: seen.outcome };

    const record = async (outcome: 'applied' | 'ignored_stale' | 'ignored_invalid') => {
      await client.query('INSERT INTO payment_webhook_events(event_id,type,provider_ref,seq,outcome) VALUES ($1,$2,$3,$4,$5)', [
        event.eventId,
        event.type,
        event.subscriptionRef,
        event.seq,
        outcome,
      ]);
      ctx.metrics.inc(`payment_webhooks_total{outcome="${outcome}"}`);
      return { received: true, duplicate: false, outcome };
    };

    const removesAccess = event.type === 'subscription.refunded' || event.type === 'subscription.cancelled';
    // Late events are ignored, except those that only ever remove access (fail closed).
    if (event.seq <= sub.last_provider_seq && !removesAccess) return record('ignored_stale');

    const payment = event.paymentRef ? await one(client, 'SELECT * FROM payments WHERE provider_ref=$1 AND subscription_id=$2 FOR UPDATE', [event.paymentRef, sub.id]) : undefined;
    const plan = await one(client, 'SELECT period_days FROM plans WHERE id=$1', [sub.plan_id]);
    const now = ctx.clock.now();
    const options = { actor: 'payment_webhook', type: event.type, detail: { eventId: event.eventId, seq: event.seq } };

    if (event.type === 'payment.succeeded') {
      if (!payment || payment.status !== 'pending' || !canTransition(sub.status, 'active')) return record('ignored_invalid');
      await client.query("UPDATE payments SET status='succeeded' WHERE id=$1", [payment.id]);
      const from = Math.max(now.getTime(), sub.current_period_end?.getTime() ?? 0);
      await transition(ctx, client, sub, 'active', { ...options, periodEnd: new Date(from + plan!.period_days * 86400_000) });
    } else if (event.type === 'payment.failed') {
      if (payment?.status === 'pending') await client.query("UPDATE payments SET status='failed' WHERE id=$1", [payment.id]);
      if (sub.status === 'pending') await transition(ctx, client, sub, 'failed', options);
      else if (sub.status === 'active') await transition(ctx, client, sub, 'grace', options);
      else return record('ignored_invalid');
    } else {
      const to = event.type === 'subscription.refunded' ? 'refunded' : 'cancelled';
      if (!canTransition(sub.status, to)) return record('ignored_invalid');
      if (to === 'refunded') {
        await client.query("UPDATE payments SET status='refunded' WHERE subscription_id=$1 AND status='succeeded'", [sub.id]);
      }
      await transition(ctx, client, sub, to, options);
    }
    await client.query('UPDATE subscriptions SET last_provider_seq = GREATEST(last_provider_seq, $2) WHERE id=$1', [sub.id, event.seq]);
    await audit(client, { action: `payment.${event.type}`, entityType: 'subscription', entityId: sub.id, requestId });
    return record('applied');
  });
}
