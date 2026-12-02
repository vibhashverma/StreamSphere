/**
 * Edge verifier: a CDN MOCK in front of private object storage. It serves an object only
 * when the token signature, expiry, path scope and device proof hold and the API still
 * considers the playback session entitled. It never logs URLs (they carry tokens).
 */
import { createLogger, createMetrics, sha256, StorageUnavailableError, verifyPlaybackToken, type KeyRing, type ObjectStorage } from '@streamsphere/shared/server';
import express, { type Response } from 'express';
import { randomUUID, timingSafeEqual } from 'node:crypto';

export type SessionCheck = (sessionId: string, requestId: string) => Promise<{ active: boolean; reason?: string }>;

export interface EdgeOptions {
  keys: KeyRing;
  skewSeconds: number;
  storage: ObjectStorage;
  checkSession: SessionCheck;
  /** how long a positive session check may be reused; this bounds revocation lag */
  cacheMs: number;
  now?: () => number;
}

const TYPES: Record<string, string> = { m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t', jpg: 'image/jpeg' };

export function httpSessionCheck(apiUrl: string, edgeToken: string, timeoutMs = 2000): SessionCheck {
  return async (sessionId, requestId) => {
    const response = await fetch(`${apiUrl}/api/v1/internal/playback/introspect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${edgeToken}`, 'x-request-id': requestId },
      body: JSON.stringify({ sessionId }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`introspection status ${response.status}`);
    return (await response.json()) as { active: boolean; reason?: string };
  };
}

export function createEdge(options: EdgeOptions) {
  const app = express();
  app.disable('x-powered-by');
  const log = createLogger('edge');
  const metrics = createMetrics();
  const now = options.now ?? Date.now;
  const positive = new Map<string, number>();
  const inflight = new Map<string, Promise<{ active: boolean; reason?: string }>>();

  async function sessionActive(sessionId: string, requestId: string) {
    if ((positive.get(sessionId) ?? 0) > now()) return { active: true as const };
    let pending = inflight.get(sessionId);
    if (!pending) {
      pending = options.checkSession(sessionId, requestId).finally(() => inflight.delete(sessionId));
      inflight.set(sessionId, pending);
    }
    const result = await pending;
    if (result.active && options.cacheMs > 0) {
      if (positive.size > 10000) positive.clear();
      positive.set(sessionId, now() + options.cacheMs);
    }
    return result;
  }

  const refuse = (res: Response, status: number, code: string, reason = code) => {
    metrics.inc(`edge_denied_total{reason="${reason.replace(/[^a-z_]/g, '')}"}`);
    log.warn('denied', { requestId: res.locals.requestId, status, code, reason });
    res
      .status(status)
      .set('cache-control', 'no-store')
      .json({ error: { code, message: 'Media request refused', requestId: res.locals.requestId } });
  };

  app.get('/health', (_req, res) => void res.json({ status: 'ok' }));
  app.get('/ready', async (_req, res) => {
    const storage = await options.storage.healthy();
    res.status(storage ? 200 : 503).json({ status: storage ? 'ready' : 'not_ready', checks: { storage } });
  });
  app.get('/metrics', async (_req, res) => void res.type('text/plain').send(await metrics.render()));

  app.get(/^\/media\/t\/([^/]+)\/(.+)$/, async (req, res) => {
    const started = now();
    const incoming = req.get('x-request-id');
    res.locals.requestId = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    res.set('x-request-id', res.locals.requestId);
    const params = req.params as unknown as Record<string, string>;
    const token = params['0']!;
    const path = params['1']!;

    const verified = verifyPlaybackToken(token, options.keys, Math.floor(now() / 1000), options.skewSeconds);
    if (!verified.ok) return refuse(res, 403, verified.reason === 'expired' ? 'token_expired' : 'token_invalid', verified.reason);
    const claims = verified.claims;

    const match = /^(?:[A-Za-z0-9_-]+\/)?[A-Za-z0-9_-]+\.(m3u8|ts|jpg)$/.exec(path);
    if (!match || !claims.pfx.endsWith('/')) return refuse(res, 403, 'token_scope', 'path_scope');
    const extension = match[1]!;

    if (claims.knd === 'image') {
      if (extension !== 'jpg' || !claims.pfx.endsWith('/thumbs/') || path.includes('/')) return refuse(res, 403, 'token_scope', 'path_scope');
    } else if (claims.knd === 'media' && claims.sid && claims.dkh) {
      const key = req.get('x-device-key') ?? '';
      const given = Buffer.from(sha256(key));
      const expected = Buffer.from(claims.dkh);
      // A copied URL is useless without the key held by the device that was authorised.
      if (!key || given.length !== expected.length || !timingSafeEqual(given, expected)) return refuse(res, 403, 'device_mismatch');
      try {
        const state = await sessionActive(claims.sid, res.locals.requestId);
        if (!state.active) return refuse(res, 403, 'session_inactive', state.reason ?? 'session_inactive');
      } catch {
        res.set('retry-after', '2');
        return refuse(res, 503, 'authorization_unavailable');
      }
    } else {
      return refuse(res, 403, 'token_invalid');
    }

    try {
      const object = await options.storage.open(`${claims.pfx}${path}`);
      if (!object) return refuse(res, 404, 'not_found');
      res.set({
        'content-type': TYPES[extension]!,
        'content-length': String(object.size),
        // Never publicly cacheable: a shared cache would bypass the checks above.
        'cache-control': extension === 'm3u8' ? 'no-store' : 'private, max-age=60',
        'x-content-type-options': 'nosniff',
      });
      object.stream.on('error', () => res.destroy());
      res.on('finish', () => {
        metrics.inc('edge_requests_served_total');
        metrics.inc(`edge_latency_ms_sum{type="${extension}"}`, now() - started);
        metrics.inc(`edge_latency_ms_count{type="${extension}"}`);
      });
      object.stream.pipe(res);
    } catch (error) {
      const outage = error instanceof StorageUnavailableError;
      log.error('storage failure', { requestId: res.locals.requestId, outage, error: String((error as Error).message) });
      res.set('retry-after', '5');
      return refuse(res, outage ? 503 : 500, outage ? 'storage_unavailable' : 'internal_error');
    }
  });

  app.use((_req, res) => void res.status(404).json({ error: { code: 'not_found', message: 'Not found' } }));
  return { app, metrics };
}
