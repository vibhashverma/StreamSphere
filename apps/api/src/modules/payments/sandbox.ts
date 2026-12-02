/**
 * SANDBOX payment provider (mock). No money, no card data. It behaves like a real
 * provider from the API's point of view: it calls the signed webhook over HTTP with a
 * timeout and retries. Retrying is safe because the event id is de-duplicated.
 */
import { randomUUID } from 'node:crypto';
import type { Context } from '../../context';
import { AppError } from '../../http/errors';
import { SIGNATURE_HEADER, signWebhook, type PaymentEvent } from './webhook';

let lastSeq = 0;
export const nextSeq = (ctx: Context) => (lastSeq = Math.max(lastSeq + 1, ctx.clock.now().getTime()));

export async function deliverEvent(ctx: Context, event: Omit<PaymentEvent, 'eventId' | 'seq'>) {
  const payload: PaymentEvent = { eventId: `evt_${randomUUID()}`, seq: nextSeq(ctx), ...event };
  const body = JSON.stringify(payload);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(`${ctx.config.apiUrl}/api/v1/webhooks/payments`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [SIGNATURE_HEADER]: signWebhook(ctx.config.webhookSecret, body, Math.floor(ctx.clock.now().getTime() / 1000)),
        },
        body,
        signal: AbortSignal.timeout(4000),
      });
      if (response.ok) return (await response.json()) as { outcome: string };
      if (response.status < 500) break;
    } catch {
      ctx.log.warn('sandbox webhook delivery failed', { attempt });
    }
    await new Promise((r) => setTimeout(r, attempt * 200));
  }
  throw new AppError(502, 'payment_provider_error', 'The payment sandbox could not confirm the payment. Try again');
}
