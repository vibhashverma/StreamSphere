import { parseKeyRing, REPO_ROOT, requireSecret, type KeyRing } from '@streamsphere/shared/server';
import { resolve } from 'node:path';

export interface Config {
  databaseUrl: string;
  port: number;
  apiUrl: string;
  recoUrl: string;
  webOrigin: string;
  jwtSecret: string;
  keys: KeyRing;
  activeKid: string;
  workerToken: string;
  edgeToken: string;
  recoToken: string;
  webhookSecret: string;
  playbackTtlSeconds: number;
  accessTtlSeconds: number;
  skewSeconds: number;
  leaseSeconds: number;
  jobBackoffSeconds: number;
  loginLimitPerMinute: number;
  authorizeLimitPerMinute: number;
  redisUrl: string;
  mailDir: string;
  production: boolean;
}

const int = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a non-negative integer`);
  return value;
};

export function loadConfig(): Config {
  const keys = parseKeyRing(process.env.PLAYBACK_SIGNING_KEYS ?? '');
  const activeKid = process.env.PLAYBACK_ACTIVE_KID ?? '';
  if (!keys.has(activeKid)) throw new Error('PLAYBACK_ACTIVE_KID is not in PLAYBACK_SIGNING_KEYS');
  const port = int('API_PORT', 4600);
  return {
    databaseUrl: process.env.DATABASE_URL ?? '',
    port,
    apiUrl: process.env.API_INTERNAL_URL || `http://127.0.0.1:${port}`,
    recoUrl: process.env.RECO_URL || 'http://127.0.0.1:8600',
    webOrigin: process.env.WEB_ORIGIN || 'http://localhost:3600,http://127.0.0.1:3600',
    jwtSecret: requireSecret('JWT_SECRET'),
    keys,
    activeKid,
    workerToken: requireSecret('WORKER_TOKEN'),
    edgeToken: requireSecret('EDGE_TOKEN'),
    recoToken: requireSecret('RECO_TOKEN'),
    webhookSecret: requireSecret('PAYMENT_WEBHOOK_SECRET'),
    playbackTtlSeconds: int('PLAYBACK_TOKEN_TTL_SECONDS', 120),
    accessTtlSeconds: int('ACCESS_TOKEN_TTL_SECONDS', 600),
    skewSeconds: int('CLOCK_SKEW_SECONDS', 5),
    leaseSeconds: int('JOB_LEASE_SECONDS', 60),
    jobBackoffSeconds: int('JOB_BACKOFF_SECONDS', 5),
    loginLimitPerMinute: int('LOGIN_LIMIT_PER_MINUTE', 20),
    authorizeLimitPerMinute: int('AUTHORIZE_LIMIT_PER_MINUTE', 60),
    redisUrl: process.env.REDIS_URL ?? '',
    mailDir: resolve(REPO_ROOT, process.env.MAIL_SINK_DIR || '.local/mail'),
    production: process.env.NODE_ENV === 'production',
  };
}
