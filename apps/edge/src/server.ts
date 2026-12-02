import { createLogger, loadDotEnv, parseKeyRing, REPO_ROOT, requireSecret, storageFromEnv } from '@streamsphere/shared/server';
import { createEdge, httpSessionCheck } from './app';

loadDotEnv();
const log = createLogger('edge');
const port = Number(process.env.EDGE_PORT || 4610);
const { app } = createEdge({
  keys: parseKeyRing(process.env.PLAYBACK_SIGNING_KEYS ?? ''),
  skewSeconds: Number(process.env.CLOCK_SKEW_SECONDS ?? 5),
  storage: storageFromEnv(process.env, REPO_ROOT),
  checkSession: httpSessionCheck(process.env.API_INTERNAL_URL || 'http://127.0.0.1:4600', requireSecret('EDGE_TOKEN')),
  cacheMs: Number(process.env.EDGE_INTROSPECTION_CACHE_MS ?? 1000),
});
const server = app.listen(port, process.env.BIND_HOST || '127.0.0.1', () => log.info('listening', { port }));
server.on('error', (error) => {
  log.error('cannot listen', { error: error.message });
  process.exit(1);
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => server.close(() => process.exit(0)));
