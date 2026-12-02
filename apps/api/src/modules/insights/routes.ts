/**
 * Recommendations and analytics. The API decides what the user may see, then asks the
 * FastAPI service to rank or aggregate it. If that service fails, the API answers from
 * its last good result or a popularity fallback.
 */
import { z } from 'zod';
import type { Context } from '../../context';
import { many } from '../../db/index';
import { AppError } from '../../http/errors';
import { route } from '../../http/types';
import { page, pageQuery } from '../../http/validate';
import { cardsByIds } from '../catalog/routes';
import { availableSql, userTier } from '../entitlements/access';

async function callReco<T>(ctx: Context, path: string, payload: unknown, requestId: string): Promise<T> {
  // Both endpoints are pure functions of the payload, so one retry is safe.
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(`${ctx.config.recoUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${ctx.config.recoToken}`, 'x-request-id': requestId },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(1500),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
      return (await response.json()) as T;
    } catch (error) {
      if (attempt >= 2) throw error;
    }
  }
}

async function candidatesFor(ctx: Context, userId: string) {
  const now = ctx.clock.now();
  const { tier } = await userTier(ctx.db, userId, now);
  // Only published, available, playable-ready titles within the user's tier ever reach the ranker.
  return many(
    ctx.db,
    `SELECT t.id, m.editorial_pick AS "editorialPick", t.published_at AS "publishedAt",
       COALESCE((SELECT array_agg(g.slug ORDER BY g.slug) FROM title_genres tg JOIN genres g ON g.id=tg.genre_id WHERE tg.title_id=t.id), '{}') AS genres,
       (SELECT count(DISTINCT h.user_id)::int FROM watch_history h WHERE h.title_id=t.id AND h.watched_ms > 0) AS viewers
     FROM titles t JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version
     WHERE t.kind <> 'series' AND t.min_tier <= $2 AND ${availableSql('t', '$1')}
       AND EXISTS (SELECT 1 FROM media_assets a WHERE a.title_id=t.id AND a.is_active)
     ORDER BY t.id LIMIT 500`,
    [now, tier],
  );
}

export const insightRoutes = [
  route({
    method: 'get',
    path: '/me/recommendations',
    tag: 'Recommendations',
    summary: 'Ranked, explainable suggestions; new users get popular and editorial picks',
    auth: 'user',
    handler: async ({ ctx, user, requestId }) => {
      const candidates = await candidatesFor(ctx, user.id);
      const history = await many(
        ctx.db,
        `SELECT w.title_id AS "titleId", w.completed, (w.position_ms::float / w.duration_ms) AS "completionRate", w.updated_at AS "watchedAt",
           COALESCE((SELECT array_agg(g.slug) FROM title_genres tg JOIN genres g ON g.id=tg.genre_id WHERE tg.title_id=w.title_id), '{}') AS genres
         FROM watch_progress w WHERE w.user_id=$1 ORDER BY w.updated_at DESC LIMIT 200`,
        [user.id],
      );
      const cacheKey = `reco:${user.id}`;
      let source: 'service' | 'cache' | 'popularity_fallback' = 'service';
      let strategy = 'popularity';
      let items: { id: string; score: number; reasons: string[] }[];
      try {
        const out = await callReco<{ strategy: string; items: typeof items }>(ctx, '/v1/recommendations', { now: ctx.clock.now(), candidates, history, limit: 12 }, requestId);
        ({ items, strategy } = out);
        await ctx.cache.set(cacheKey, JSON.stringify(out), 3600);
      } catch {
        ctx.metrics.inc('recommendation_fallbacks_total');
        const cached = await ctx.cache.get(cacheKey);
        if (cached) {
          ({ items, strategy } = JSON.parse(cached));
          source = 'cache';
        } else {
          source = 'popularity_fallback';
          const finished = new Set(history.filter((h) => h.completed).map((h) => h.titleId));
          items = [...candidates]
            .filter((c) => !finished.has(c.id))
            .sort((a, b) => b.viewers - a.viewers || a.id.localeCompare(b.id))
            .slice(0, 12)
            .map((c) => ({ id: c.id, score: c.viewers, reasons: ['Popular right now'] }));
        }
      }
      // Re-filter: a cached ranking must not resurface a title that is no longer allowed.
      const allowed = new Set(candidates.map((c) => c.id));
      items = items.filter((i) => allowed.has(i.id));
      const cards = new Map(
        (
          await cardsByIds(
            ctx,
            items.map((i) => i.id),
          )
        ).map((c: any) => [c.id, c]),
      );
      return { source, strategy, data: items.map((i) => ({ ...cards.get(i.id), score: i.score, reasons: i.reasons })) };
    },
  }),
  route({
    method: 'get',
    path: '/analytics/viewing',
    tag: 'Analytics',
    summary: 'Views, completion rate, watch time, top titles and device mix',
    auth: 'user',
    permission: 'analytics:read',
    query: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }),
    errors: ['dependency_unavailable'],
    handler: async ({ ctx, query, requestId }) => {
      const events = await many(
        ctx.db,
        `SELECT m.name AS title, h.title_id AS "titleId", md5(h.user_id::text) AS viewer, h.watched_ms AS "watchedMs", h.completed, h.platform, h.started_at AS "startedAt"
         FROM watch_history h JOIN titles t ON t.id=h.title_id JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version
         WHERE h.started_at >= $1 AND h.watched_ms > 0 ORDER BY h.id DESC LIMIT 20000`,
        [new Date(ctx.clock.now().getTime() - query.days * 86400_000)],
      );
      try {
        return await callReco(ctx, '/v1/analytics', { events }, requestId);
      } catch {
        throw new AppError(503, 'dependency_unavailable', 'Analytics is temporarily unavailable');
      }
    },
  }),
  route({
    method: 'get',
    path: '/me/notifications',
    tag: 'Notifications',
    summary: 'My notifications',
    auth: 'user',
    query: pageQuery,
    handler: async ({ ctx, user, query }) => {
      const rows = await many(
        ctx.db,
        'SELECT id, type, title, body, read_at AS "readAt", created_at AS "createdAt", count(*) OVER()::int AS total FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
        [user.id, query.limit, query.offset],
      );
      return page(
        rows.map(({ total, ...r }) => r),
        rows[0]?.total ?? 0,
        query,
      );
    },
  }),
  route({
    method: 'post',
    path: '/me/notifications/read',
    tag: 'Notifications',
    summary: 'Mark all as read',
    auth: 'user',
    status: 204,
    handler: async ({ ctx, user }) => {
      await ctx.db.query('UPDATE notifications SET read_at=$2 WHERE user_id=$1 AND read_at IS NULL', [user.id, ctx.clock.now()]);
    },
  }),
];
