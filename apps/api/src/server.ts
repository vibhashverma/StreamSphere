import { createLogger, createMetrics, loadDotEnv, REPO_ROOT, storageFromEnv } from '@streamsphere/shared/server';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app';
import { loadConfig } from './config';
import type { Context } from './context';
import { createPool } from './db/index';
import { createCache } from './services/cache';
import { sweep } from './services/sweeper';

loadDotEnv();
const config = loadConfig();
const log = createLogger('api');
// Created once at startup. If it disappears later, that is treated as a storage outage.
if ((process.env.STORAGE_DRIVER || 'fs') === 'fs') mkdirSync(resolve(REPO_ROOT, process.env.STORAGE_FS_ROOT || '.local/storage'), { recursive: true });

const ctx: Context = {
  config,
  db: createPool(config.databaseUrl),
  storage: storageFromEnv(process.env, REPO_ROOT),
  cache: await createCache(config.redisUrl),
  clock: { now: () => new Date() },
  log,
  metrics: createMetrics(),
};
const server = createApp(ctx).listen(config.port, process.env.BIND_HOST || '127.0.0.1', () =>
  log.info('listening', { port: config.port, storage: ctx.storage.driver, cache: ctx.cache.kind }),
);
server.on('error', (error) => {
  log.error('cannot listen', { error: error.message });
  process.exit(1);
});

let sweeping = false;
const timer = setInterval(async () => {
  if (sweeping) return;
  sweeping = true;
  await sweep(ctx).catch((error) => log.warn('sweep failed', { error: String(error.message) }));
  sweeping = false;
}, 5000);

let closing = false;
function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  log.info('shutting down', { signal });
  clearInterval(timer);
  server.close(async () => {
    await ctx.cache.close();
    await ctx.db.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
