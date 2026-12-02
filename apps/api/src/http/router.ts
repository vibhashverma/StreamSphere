import { sha256 } from '@streamsphere/shared/server';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Context } from '../context';
import { one } from '../db/index';
import { authenticate, verifyStepUp } from '../modules/auth/tokens';
import { AppError, forbidden, invalid, unauthenticated } from './errors';
import type { Principal, RouteDef } from './types';
import { uuid } from './validate';

const safeEqual = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

function requireServiceToken(req: Request, expected: string) {
  const header = req.get('authorization') ?? '';
  if (!header.startsWith('Bearer ') || !safeEqual(header.slice(7), expected)) {
    throw unauthenticated('Service authentication failed');
  }
}

async function idempotent(
  ctx: Context,
  def: RouteDef,
  userId: string,
  key: string,
  fingerprint: string,
  res: Response,
  run: () => Promise<unknown>,
): Promise<{ replayed: boolean; result: unknown }> {
  const scope = [userId, `${def.method} ${def.path}`, key];
  const inserted = await ctx.db.query('INSERT INTO idempotency_keys(user_id,route,key,request_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [...scope, fingerprint]);
  if (inserted.rowCount === 0) {
    const row = await one(ctx.db, 'SELECT * FROM idempotency_keys WHERE user_id=$1 AND route=$2 AND key=$3', scope);
    if (row && row.request_hash !== fingerprint) {
      throw new AppError(422, 'idempotency_key_reused', 'This Idempotency-Key was used for a different request');
    }
    if (!row || row.status_code === null) {
      throw new AppError(409, 'request_in_progress', 'The original request is still being processed');
    }
    res.setHeader('Idempotent-Replay', 'true');
    res.status(row.status_code);
    return { replayed: true, result: row.response };
  }
  try {
    const result = await run();
    await ctx.db.query('UPDATE idempotency_keys SET status_code=$4, response=$5 WHERE user_id=$1 AND route=$2 AND key=$3', [
      ...scope,
      def.status ?? 200,
      JSON.stringify(result ?? null),
    ]);
    return { replayed: false, result };
  } catch (error) {
    // A failed request may be retried with the same key.
    await ctx.db.query('DELETE FROM idempotency_keys WHERE user_id=$1 AND route=$2 AND key=$3', scope);
    throw error;
  }
}

export function buildRouter(ctx: Context, routes: RouteDef[]): Router {
  const router = express.Router();
  for (const def of routes) {
    const parsers = def.binary
      ? [express.raw({ type: () => true, limit: '9mb' })]
      : def.auth === 'webhook'
        ? [express.raw({ type: () => true, limit: '64kb' })]
        : [express.json({ limit: '256kb' })];

    router[def.method](def.path, ...parsers, async (req: Request, res: Response, next: NextFunction) => {
      try {
        let user: Principal | undefined;
        if (def.auth === 'worker') requireServiceToken(req, ctx.config.workerToken);
        if (def.auth === 'edge') requireServiceToken(req, ctx.config.edgeToken);
        if (def.auth === 'user') {
          user = await authenticate(ctx, req.get('authorization'));
          if (def.permission && !user.permissions.includes(def.permission)) {
            ctx.metrics.inc('authorization_denied_total{reason="permission"}');
            throw forbidden();
          }
          if (def.stepUp && !verifyStepUp(ctx, user, req.get('x-step-up'))) {
            throw new AppError(403, 'step_up_required', 'Re-enter your password to perform this action');
          }
        }
        if (def.rateLimit) {
          const limit = def.rateLimit === 'login' ? ctx.config.loginLimitPerMinute : ctx.config.authorizeLimitPerMinute;
          const who = user?.id ?? `${req.ip}:${sha256(String(req.body?.email ?? '').toLowerCase())}`;
          if ((await ctx.cache.hit(`rl:${def.rateLimit}:${who}`, 60)) > limit) {
            res.setHeader('Retry-After', '60');
            throw new AppError(429, 'rate_limited', 'Too many requests. Try again in a minute');
          }
        }
        for (const [name, value] of Object.entries(req.params)) {
          if (name.toLowerCase().endsWith('id') && !uuid.safeParse(value).success) throw invalid(`${name} must be a UUID`);
        }
        const parse = (schema: RouteDef['body'], value: unknown, where: string) => {
          if (!schema) return undefined;
          const result = schema.safeParse(value ?? {});
          if (!result.success) {
            throw invalid(
              `Invalid ${where}`,
              result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
            );
          }
          return result.data;
        };
        const body = def.binary || def.auth === 'webhook' ? req.body : parse(def.body, req.body, 'request body');
        const query = parse(def.query, req.query, 'query string');
        const key = req.get('idempotency-key') ?? '';
        if (def.idempotency && !/^[A-Za-z0-9_-]{8,100}$/.test(key)) {
          throw invalid('An Idempotency-Key header of 8 to 100 characters is required');
        }
        const run = () =>
          def.handler({
            ctx,
            req,
            res,
            user: user as Principal,
            params: req.params as Record<string, string>,
            body,
            query,
            requestId: res.locals.requestId,
            idempotencyKey: key,
          });
        res.status(def.status ?? 200);
        const result = def.idempotency === 'key' ? (await idempotent(ctx, def, user!.id, key, sha256(JSON.stringify([req.params, body ?? null])), res, run)).result : await run();
        if (res.headersSent) return;
        if (result === undefined || result === null) res.status(204).end();
        else res.json(result);
      } catch (error) {
        next(error);
      }
    });
  }
  return router;
}
