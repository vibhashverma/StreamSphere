/**
 * Notifications and the e-mail outbox. E-mail delivery is a SANDBOX: messages are
 * written as .eml files to a local sink; nothing leaves the machine.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Context } from '../context';
import { many, type Queryable } from '../db/index';

export async function notify(db: Queryable, input: { userId: string; type: string; title: string; body: string; dedupeKey: string }): Promise<void> {
  await db.query('INSERT INTO notifications(user_id,type,title,body,dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING', [
    input.userId,
    input.type,
    input.title,
    input.body,
    input.dedupeKey,
  ]);
  await db.query(
    `INSERT INTO email_outbox(to_address,subject,body,dedupe_key)
     SELECT email, $2, $3, $4 FROM users WHERE id = $1 ON CONFLICT (dedupe_key) DO NOTHING`,
    [input.userId, input.title, input.body, input.dedupeKey],
  );
}

export type Mailer = (message: { id: string; to: string; subject: string; body: string }) => Promise<void>;

export const fileMailer =
  (directory: string): Mailer =>
  async (message) => {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, `${message.id}.eml`), `To: ${message.to}\nSubject: [SANDBOX] ${message.subject}\n\n${message.body}\n`);
  };

const MAX_ATTEMPTS = 5;

/** Delivers due messages with exponential backoff; gives up (status "dead") after MAX_ATTEMPTS. */
export async function dispatchEmail(ctx: Context, send: Mailer = fileMailer(ctx.config.mailDir)): Promise<number> {
  const now = ctx.clock.now();
  const due = await many(
    ctx.db,
    `UPDATE email_outbox SET attempts = attempts + 1, next_attempt_at = $1::timestamptz + interval '1 minute'
     WHERE id IN (SELECT id FROM email_outbox WHERE status='pending' AND next_attempt_at <= $1
                  ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [now],
  );
  let sent = 0;
  for (const row of due) {
    try {
      await send({ id: row.id, to: row.to_address, subject: row.subject, body: row.body });
      await ctx.db.query("UPDATE email_outbox SET status='sent', last_error=NULL WHERE id=$1", [row.id]);
      sent += 1;
    } catch {
      const dead = row.attempts >= MAX_ATTEMPTS;
      await ctx.db.query('UPDATE email_outbox SET status=$2, last_error=$3, next_attempt_at=$4 WHERE id=$1', [
        row.id,
        dead ? 'dead' : 'pending',
        'delivery failed',
        new Date(now.getTime() + 2 ** row.attempts * 1000),
      ]);
      ctx.metrics.inc('email_delivery_failures_total');
    }
  }
  return sent;
}
