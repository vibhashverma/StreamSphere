/** Periodic housekeeping. Correctness never depends on it: reads re-check time bounds. */
import type { Context } from '../context';
import { tx } from '../db/index';
import { expireStaleSessions } from '../modules/playback/service';
import { expireDueSubscriptions } from '../modules/subscriptions/state';
import { dispatchEmail } from './notify';

export async function sweep(ctx: Context): Promise<void> {
  await tx(ctx.db, (client) => expireDueSubscriptions(ctx, client));
  await expireStaleSessions(ctx.db, ctx.clock.now());
  await ctx.db.query("UPDATE source_uploads SET status='failed' WHERE status='pending' AND expires_at <= $1", [ctx.clock.now()]);
  await ctx.db.query("DELETE FROM idempotency_keys WHERE created_at < now() - interval '2 days'");
  await dispatchEmail(ctx);
}
