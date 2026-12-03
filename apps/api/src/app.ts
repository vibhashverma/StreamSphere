import { StorageUnavailableError } from '@streamsphere/shared/server';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import swaggerUi from 'swagger-ui-express';
import type { Context } from './context';
import { AppError } from './http/errors';
import { buildRouter } from './http/router';
import { buildOpenApi } from './openapi/build';
import { API_PREFIX, allRoutes } from './routes';

export function createApp(ctx: Context) {
  const app = express();
  app.disable('x-powered-by');
  // Loopback for local runs; private ranges for the reverse proxy on the container network.
  app.set('trust proxy', ['loopback', 'uniquelocal']);
  app.use(helmet({ contentSecurityPolicy: false }));

  app.use((req, res, next) => {
    const incoming = req.get('x-request-id');
    res.locals.requestId = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-request-id', res.locals.requestId);
    res.setHeader('cache-control', 'no-store'); // authorisation responses must never be cached
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      ctx.metrics.inc('http_requests_total');
      if (res.statusCode >= 500) ctx.metrics.inc('http_errors_total');
      ctx.log.info('request', { requestId: res.locals.requestId, method: req.method, route: req.route?.path ?? 'unmatched', status: res.statusCode, ms: Math.round(ms * 10) / 10 });
    });
    next();
  });
  app.use(cookieParser());

  app.get('/health', (_req, res) => void res.json({ status: 'ok' }));
  app.get('/ready', async (_req, res) => {
    const checks = {
      database: await ctx.db.query('SELECT 1').then(
        () => true,
        () => false,
      ),
      storage: await ctx.storage.healthy(),
      cache: await ctx.cache.healthy(),
    };
    // The cache has an in-process fallback, so it degrades the service without failing readiness.
    const ready = checks.database && checks.storage;
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', checks });
  });
  app.get('/metrics', async (_req, res) => void res.type('text/plain').send(await ctx.metrics.render()));
  const count = (sql: string) => async () => Number((await ctx.db.query(sql)).rows[0].n);
  ctx.metrics.gauge('playback_sessions_active', count("SELECT count(*) AS n FROM playback_sessions WHERE status IN ('authorized','active') AND expires_at > now()"));
  ctx.metrics.gauge('job_queue_depth', count("SELECT count(*) AS n FROM processing_jobs WHERE status IN ('queued','running')"));
  ctx.metrics.gauge('jobs_dead_or_failed', count("SELECT count(*) AS n FROM processing_jobs WHERE status IN ('failed','dead')"));

  const spec = buildOpenApi();
  app.get(`${API_PREFIX}/openapi.json`, (_req, res) => void res.json(spec));
  app.use(`${API_PREFIX}/docs`, swaggerUi.serve, swaggerUi.setup(spec));
  app.use(API_PREFIX, buildRouter(ctx, allRoutes));

  app.use((_req, _res, next) => next(new AppError(404, 'not_found', 'No such endpoint')));
  const onError: ErrorRequestHandler = (error, req, res, _next) => {
    let failure: AppError;
    if (error instanceof AppError) failure = error;
    else if (error instanceof StorageUnavailableError) failure = new AppError(503, 'storage_unavailable', 'Media storage is temporarily unavailable. Try again shortly');
    else if (error?.type === 'entity.too.large') failure = new AppError(413, 'payload_too_large', 'The request body is too large');
    else if (error?.type === 'entity.parse.failed') failure = new AppError(400, 'validation_failed', 'The request body is not valid JSON');
    else if (error?.code === '23505') failure = new AppError(409, 'conflict', 'That conflicts with an existing record');
    else if (['ECONNREFUSED', '57P01', '08006'].includes(error?.code)) failure = new AppError(503, 'dependency_unavailable', 'The service is temporarily unavailable');
    else {
      ctx.log.error('unhandled error', { requestId: res.locals.requestId, route: req.route?.path, error: String(error?.message), stack: String(error?.stack) });
      failure = new AppError(500, 'internal_error', 'Something went wrong');
    }
    res.status(failure.status).json({ error: { code: failure.code, message: failure.message, details: failure.details, requestId: res.locals.requestId } });
  };
  app.use(onError);
  return app;
}
