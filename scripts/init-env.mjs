/** Creates .env from .env.example with random local secrets. Never overwrites an existing .env. */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

const target = join(ROOT, '.env');
if (existsSync(target)) {
  console.log('.env already exists; left unchanged');
} else {
  const secret = () => randomBytes(32).toString('base64url');
  const dbPassword = randomBytes(18).toString('base64url');
  const text = readFileSync(join(ROOT, '.env.example'), 'utf8')
    .replace(/^(JWT_SECRET|WORKER_TOKEN|EDGE_TOKEN|RECO_TOKEN|PAYMENT_WEBHOOK_SECRET)=.*$/gm, (_, name) => `${name}=${secret()}`)
    .replace(/^PLAYBACK_SIGNING_KEYS=.*$/m, `PLAYBACK_SIGNING_KEYS=k1:${secret()}`)
    .replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=postgres://streamsphere:${dbPassword}@127.0.0.1:5470/streamsphere`);
  writeFileSync(target, text);
  console.log('Wrote .env with random local secrets');
}
