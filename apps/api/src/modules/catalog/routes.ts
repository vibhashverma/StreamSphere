import { z } from 'zod';
import type { Context } from '../../context';
import { many, one, tx, type Queryable } from '../../db/index';
import { AppError, conflict, invalid, notFound } from '../../http/errors';
import { route } from '../../http/types';
import { likePattern, page, pageQuery, slug, uuid } from '../../http/validate';
import { audit } from '../../services/audit';
import { availableSql, DENIAL_MESSAGES, evaluateAccess, revokeSessionsWithoutAccess } from '../entitlements/access';
import { signedThumbnails } from './thumbnails';

const CARD = `t.id, t.slug, t.kind, t.min_tier AS "minTier", m.name, m.synopsis, m.release_year AS "releaseYear",
  m.content_rating AS "rating", m.language, a.output_prefix AS prefix, a.duration_ms AS "durationMs",
  (SELECT count(*)::int FROM thumbnails th WHERE th.asset_id=a.id AND th.profile_version=a.profile_version) AS thumbs`;
const FROM = `FROM titles t
  JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version
  LEFT JOIN media_assets a ON a.title_id=t.id AND a.is_active`;

export function toCard(ctx: Context, { prefix, thumbs, total, ...row }: Record<string, any>) {
  return { ...row, thumbnails: prefix ? signedThumbnails(ctx, prefix, thumbs).slice(0, 3) : [] };
}

export async function cardsByIds(ctx: Context, ids: string[]) {
  const rows = await many(ctx.db, `SELECT ${CARD} ${FROM} WHERE t.id = ANY($1::uuid[])`, [ids]);
  const byId = new Map(rows.map((r) => [r.id, toCard(ctx, r)]));
  return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}

const metadata = z.object({
  name: z.string().trim().min(1).max(200),
  synopsis: z.string().max(4000).default(''),
  releaseYear: z.number().int().min(1888).max(2200).nullable().default(null),
  rating: z.enum(['U', 'U/A 7+', 'U/A 13+', 'U/A 16+', 'A']).default('U'),
  language: z.string().min(2).max(10).default('en'),
  editorialPick: z.boolean().default(false),
});
const taxonomy = { categories: z.array(slug).max(10).default([]), genres: z.array(slug).max(10).default([]) };

async function setTaxonomy(db: Queryable, titleId: string, categories: string[], genres: string[]) {
  for (const [table, link, column, wanted] of [
    ['categories', 'title_categories', 'category_id', categories],
    ['genres', 'title_genres', 'genre_id', genres],
  ] as const) {
    const found = await many(db, `SELECT id FROM ${table} WHERE slug = ANY($1::text[])`, [wanted]);
    if (found.length !== new Set(wanted).size) throw invalid(`Unknown ${table} slug`);
    await db.query(`DELETE FROM ${link} WHERE title_id=$1`, [titleId]);
    for (const row of found) await db.query(`INSERT INTO ${link}(title_id,${column}) VALUES ($1,$2)`, [titleId, row.id]);
  }
}

async function insertVersion(db: Queryable, titleId: string, version: number, m: z.infer<typeof metadata>, userId: string) {
  await db.query(
    'INSERT INTO metadata_versions(title_id,version,name,synopsis,release_year,content_rating,language,editorial_pick,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [titleId, version, m.name, m.synopsis, m.releaseYear, m.rating, m.language, m.editorialPick, userId],
  );
}

async function lockTitle(db: Queryable, titleId: string) {
  const title = await one(db, 'SELECT * FROM titles WHERE id=$1 FOR UPDATE', [titleId]);
  if (!title) throw notFound('Title');
  return title;
}

const editor = { auth: 'user', permission: 'catalog:write' } as const;

export const catalogRoutes = [
  route({
    method: 'get',
    path: '/catalog/titles',
    tag: 'Catalog',
    summary: 'Browse and search published, currently available titles',
    auth: 'user',
    query: pageQuery.extend({ q: z.string().trim().max(100).optional(), category: slug.optional(), genre: slug.optional(), kind: z.enum(['movie', 'series']).optional() }),
    handler: async ({ ctx, query }) => {
      const rows = await many(
        ctx.db,
        `SELECT ${CARD}, count(*) OVER()::int AS total ${FROM}
         WHERE t.kind <> 'episode' AND ${availableSql('t', '$1')}
           AND ($4::text IS NULL OR m.name ILIKE $4 OR m.synopsis ILIKE $4)
           AND ($5::text IS NULL OR EXISTS (SELECT 1 FROM title_categories tc JOIN categories c ON c.id=tc.category_id WHERE tc.title_id=t.id AND c.slug=$5))
           AND ($6::text IS NULL OR EXISTS (SELECT 1 FROM title_genres tg JOIN genres g ON g.id=tg.genre_id WHERE tg.title_id=t.id AND g.slug=$6))
           AND ($7::text IS NULL OR t.kind=$7)
         ORDER BY t.published_at DESC, t.id LIMIT $2 OFFSET $3`,
        [ctx.clock.now(), query.limit, query.offset, query.q ? likePattern(query.q) : null, query.category ?? null, query.genre ?? null, query.kind ?? null],
      );
      return page(
        rows.map((r) => toCard(ctx, r)),
        rows[0]?.total ?? 0,
        query,
      );
    },
  }),
  route({
    method: 'get',
    path: '/catalog/home',
    tag: 'Catalog',
    summary: 'Home rails: new releases and one rail per category',
    auth: 'user',
    handler: async ({ ctx }) => {
      // One query for all rails to avoid N+1 access.
      const rows = await many(
        ctx.db,
        `SELECT c.slug AS rail_slug, c.name AS rail_name, ${CARD} ${FROM}
         JOIN title_categories tc ON tc.title_id=t.id JOIN categories c ON c.id=tc.category_id
         WHERE t.kind <> 'episode' AND ${availableSql('t', '$1')} ORDER BY c.name, t.published_at DESC LIMIT 200`,
        [ctx.clock.now()],
      );
      const rails = new Map<string, { slug: string; name: string; titles: unknown[] }>();
      for (const { rail_slug, rail_name, ...row } of rows) {
        const rail: { slug: string; name: string; titles: unknown[] } = rails.get(rail_slug) ?? { slug: rail_slug, name: rail_name, titles: [] };
        if (rail.titles.length < 12) rail.titles.push(toCard(ctx, row));
        rails.set(rail_slug, rail);
      }
      const latest = await many(ctx.db, `SELECT ${CARD} ${FROM} WHERE t.kind <> 'episode' AND ${availableSql('t', '$1')} ORDER BY t.published_at DESC LIMIT 12`, [ctx.clock.now()]);
      return { rails: [{ slug: 'new', name: 'New releases', titles: latest.map((r) => toCard(ctx, r)) }, ...rails.values()] };
    },
  }),
  route({
    method: 'get',
    path: '/catalog/taxonomy',
    tag: 'Catalog',
    summary: 'Categories and genres',
    auth: 'user',
    handler: async ({ ctx }) => {
      const cached = await ctx.cache.get('catalog:taxonomy');
      if (cached) return JSON.parse(cached);
      const value = {
        categories: await many(ctx.db, 'SELECT slug, name FROM categories ORDER BY name'),
        genres: await many(ctx.db, 'SELECT slug, name FROM genres ORDER BY name'),
      };
      await ctx.cache.set('catalog:taxonomy', JSON.stringify(value), 30);
      return value;
    },
  }),
  route({
    method: 'get',
    path: '/catalog/titles/:slug',
    tag: 'Catalog',
    summary: 'Title detail with episodes and my access decision',
    auth: 'user',
    errors: ['not_found'],
    handler: async ({ ctx, user, params }) => {
      const now = ctx.clock.now();
      const row = await one(ctx.db, `SELECT ${CARD} ${FROM} WHERE t.slug=$1 AND ${availableSql('t', '$2')}`, [params.slug, now]);
      if (!row) throw notFound('Title');
      const access = row.kind === 'series' ? null : await evaluateAccess(ctx.db, user.id, row.id, now);
      const episodes =
        row.kind === 'series'
          ? await many(
              ctx.db,
              `SELECT ${CARD}, t.season_number AS season, t.episode_number AS episode ${FROM} WHERE t.parent_id=$1 AND ${availableSql('t', '$2')} ORDER BY t.season_number, t.episode_number`,
              [row.id, now],
            )
          : [];
      return {
        ...toCard(ctx, row),
        categories: await many(ctx.db, 'SELECT c.slug, c.name FROM title_categories tc JOIN categories c ON c.id=tc.category_id WHERE tc.title_id=$1', [row.id]),
        genres: await many(ctx.db, 'SELECT g.slug, g.name FROM title_genres tg JOIN genres g ON g.id=tg.genre_id WHERE tg.title_id=$1', [row.id]),
        availability: await many(ctx.db, 'SELECT starts_at AS "startsAt", ends_at AS "endsAt" FROM availability_windows WHERE title_id=$1 ORDER BY starts_at', [row.id]),
        access: access && (access.ok ? { playable: true } : { playable: false, reason: access.code, message: DENIAL_MESSAGES[access.code] }),
        episodes: episodes.map((e) => toCard(ctx, e)),
      };
    },
  }),
  route({
    method: 'get',
    path: '/editor/titles',
    ...editor,
    tag: 'Metadata',
    summary: 'All titles in every state',
    query: pageQuery.extend({ q: z.string().trim().max(100).optional(), status: z.enum(['draft', 'published', 'unpublished']).optional() }),
    handler: async ({ ctx, query }) => {
      const rows = await many(
        ctx.db,
        `SELECT t.id, t.slug, t.kind, t.status, t.min_tier AS "minTier", t.current_version AS version, m.name,
                a.status AS "assetStatus", t.updated_at AS "updatedAt", count(*) OVER()::int AS total ${FROM}
         WHERE ($3::text IS NULL OR m.name ILIKE $3) AND ($4::text IS NULL OR t.status=$4)
         ORDER BY t.updated_at DESC, t.id LIMIT $1 OFFSET $2`,
        [query.limit, query.offset, query.q ? likePattern(query.q) : null, query.status ?? null],
      );
      return page(
        rows.map(({ total, ...r }) => r),
        rows[0]?.total ?? 0,
        query,
      );
    },
  }),
  route({
    method: 'get',
    path: '/editor/titles/:titleId',
    ...editor,
    tag: 'Metadata',
    summary: 'Title with metadata version history, windows and asset readiness',
    handler: async ({ ctx, params }) => {
      const title = await one(ctx.db, 'SELECT id, slug, kind, status, min_tier AS "minTier", current_version AS version, parent_id AS "parentId" FROM titles WHERE id=$1', [
        params.titleId,
      ]);
      if (!title) throw notFound('Title');
      const versions = await many(
        ctx.db,
        'SELECT v.version, v.name, v.synopsis, v.release_year AS "releaseYear", v.content_rating AS rating, v.language, v.editorial_pick AS "editorialPick", v.created_at AS "createdAt", u.display_name AS "createdBy" FROM metadata_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.title_id=$1 ORDER BY v.version DESC',
        [title.id],
      );
      return {
        ...title,
        metadata: versions.find((v) => v.version === title.version),
        versions,
        categories: (await many(ctx.db, 'SELECT c.slug FROM title_categories tc JOIN categories c ON c.id=tc.category_id WHERE title_id=$1', [title.id])).map((r) => r.slug),
        genres: (await many(ctx.db, 'SELECT g.slug FROM title_genres tg JOIN genres g ON g.id=tg.genre_id WHERE title_id=$1', [title.id])).map((r) => r.slug),
        windows: await many(ctx.db, 'SELECT starts_at AS "startsAt", ends_at AS "endsAt" FROM availability_windows WHERE title_id=$1 ORDER BY starts_at', [title.id]),
        assets: await many(
          ctx.db,
          'SELECT id, status, is_active AS "isActive", profile_version AS "profileVersion", transcoder FROM media_assets WHERE title_id=$1 ORDER BY created_at DESC',
          [title.id],
        ),
      };
    },
  }),
  route({
    method: 'post',
    path: '/editor/titles',
    ...editor,
    tag: 'Metadata',
    summary: 'Create a draft title',
    status: 201,
    body: metadata.extend({
      ...taxonomy,
      slug,
      kind: z.enum(['movie', 'series', 'episode']),
      parentId: uuid.optional(),
      season: z.number().int().positive().optional(),
      episode: z.number().int().positive().optional(),
      minTier: z.number().int().min(0).max(10).default(1),
    }),
    errors: ['slug_taken'],
    handler: ({ ctx, user, body, requestId }) =>
      tx(ctx.db, async (client) => {
        if ((body.kind === 'episode') !== Boolean(body.parentId && body.season && body.episode)) {
          throw invalid('Episodes need a series, season and episode number; other kinds must not have them');
        }
        if (body.parentId && !(await one(client, "SELECT 1 FROM titles WHERE id=$1 AND kind='series'", [body.parentId]))) {
          throw invalid('parentId must be a series');
        }
        const title = await one(
          client,
          'INSERT INTO titles(slug,kind,parent_id,season_number,episode_number,min_tier) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (slug) DO NOTHING RETURNING id, slug, status',
          [body.slug, body.kind, body.parentId ?? null, body.season ?? null, body.episode ?? null, body.minTier],
        );
        if (!title) throw conflict('slug_taken', 'A title with this slug already exists');
        await insertVersion(client, title.id, 1, body, user.id);
        await setTaxonomy(client, title.id, body.categories, body.genres);
        await audit(client, { actor: user, action: 'catalog.title_created', entityType: 'title', entityId: title.id, requestId });
        return title;
      }),
  }),
  route({
    method: 'put',
    path: '/editor/titles/:titleId/metadata',
    ...editor,
    tag: 'Metadata',
    summary: 'Save a new metadata version (optimistic concurrency on baseVersion)',
    body: metadata.extend({ ...taxonomy, baseVersion: z.number().int().positive() }),
    errors: ['version_conflict'],
    handler: ({ ctx, user, params, body, requestId }) =>
      tx(ctx.db, async (client) => {
        const title = await lockTitle(client, params.titleId!);
        if (title.current_version !== body.baseVersion) {
          throw conflict('version_conflict', 'Someone else saved changes. Reload and apply yours again', { currentVersion: title.current_version });
        }
        const version = title.current_version + 1;
        await insertVersion(client, title.id, version, body, user.id);
        await setTaxonomy(client, title.id, body.categories, body.genres);
        await client.query('UPDATE titles SET current_version=$2, updated_at=$3 WHERE id=$1', [title.id, version, ctx.clock.now()]);
        await audit(client, { actor: user, action: 'catalog.metadata_saved', entityType: 'title', entityId: title.id, detail: { version }, requestId });
        return { version };
      }),
  }),
  route({
    method: 'put',
    path: '/editor/titles/:titleId/availability',
    ...editor,
    tag: 'Metadata',
    summary: 'Replace availability windows; sessions outside the new windows are revoked',
    body: z.object({
      windows: z
        .array(
          z
            .object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime().nullable().default(null) })
            .refine((w) => !w.endsAt || new Date(w.endsAt) > new Date(w.startsAt), 'endsAt must be after startsAt'),
        )
        .max(20),
    }),
    handler: ({ ctx, user, params, body, requestId }) =>
      tx(ctx.db, async (client) => {
        const title = await lockTitle(client, params.titleId!);
        if (title.status === 'published' && body.windows.length === 0) throw invalid('A published title needs at least one window');
        await client.query('DELETE FROM availability_windows WHERE title_id=$1', [title.id]);
        for (const w of body.windows) await client.query('INSERT INTO availability_windows(title_id,starts_at,ends_at) VALUES ($1,$2,$3)', [title.id, w.startsAt, w.endsAt]);
        await audit(client, { actor: user, action: 'catalog.availability_changed', entityType: 'title', entityId: title.id, detail: body, requestId });
        return { revokedSessions: await revokeSessionsWithoutAccess(ctx, client, { titleId: title.id }) };
      }),
  }),
  route({
    method: 'put',
    path: '/editor/titles/:titleId/requirements',
    ...editor,
    tag: 'Metadata',
    summary: 'Set the minimum plan tier (0 = free)',
    body: z.object({ minTier: z.number().int().min(0).max(10) }),
    handler: ({ ctx, user, params, body, requestId }) =>
      tx(ctx.db, async (client) => {
        const title = await lockTitle(client, params.titleId!);
        await client.query('UPDATE titles SET min_tier=$2, updated_at=$3 WHERE id=$1', [title.id, body.minTier, ctx.clock.now()]);
        await audit(client, { actor: user, action: 'catalog.requirement_changed', entityType: 'title', entityId: title.id, detail: body, requestId });
        return { revokedSessions: await revokeSessionsWithoutAccess(ctx, client, { titleId: title.id }) };
      }),
  }),
  route({
    method: 'post',
    path: '/editor/titles/:titleId/publish',
    ...editor,
    tag: 'Metadata',
    summary: 'Publish; refused until renditions are ready and a window exists (enforced by a database trigger too)',
    errors: ['publish_blocked'],
    handler: ({ ctx, user, params, requestId }) =>
      tx(ctx.db, async (client) => {
        const title = await lockTitle(client, params.titleId!);
        if (title.status === 'published') return { status: 'published' };
        try {
          await client.query("UPDATE titles SET status='published', published_at=$2, updated_at=$2 WHERE id=$1", [title.id, ctx.clock.now()]);
        } catch (error) {
          if ((error as { code?: string }).code === '23514') throw new AppError(409, 'publish_blocked', `Cannot publish: ${(error as Error).message}`);
          throw error;
        }
        await audit(client, { actor: user, action: 'catalog.published', entityType: 'title', entityId: title.id, requestId });
        return { status: 'published' };
      }),
  }),
  route({
    method: 'post',
    path: '/editor/titles/:titleId/unpublish',
    ...editor,
    tag: 'Metadata',
    summary: 'Unpublish and revoke every live session for the title',
    handler: ({ ctx, user, params, requestId }) =>
      tx(ctx.db, async (client) => {
        const title = await lockTitle(client, params.titleId!);
        await client.query("UPDATE titles SET status='unpublished', updated_at=$2 WHERE id=$1", [title.id, ctx.clock.now()]);
        const revokedSessions = await revokeSessionsWithoutAccess(ctx, client, { titleId: title.id });
        await audit(client, { actor: user, action: 'catalog.unpublished', entityType: 'title', entityId: title.id, requestId });
        return { status: 'unpublished', revokedSessions };
      }),
  }),
  route({
    method: 'post',
    path: '/editor/categories',
    ...editor,
    tag: 'Catalog',
    summary: 'Add a category',
    status: 201,
    body: z.object({ slug, name: z.string().trim().min(1).max(60) }),
    errors: ['slug_taken'],
    handler: async ({ ctx, body }) => {
      const row = await one(ctx.db, 'INSERT INTO categories(slug,name) VALUES ($1,$2) ON CONFLICT (slug) DO NOTHING RETURNING slug, name', [body.slug, body.name]);
      if (!row) throw conflict('slug_taken', 'That category already exists');
      await ctx.cache.set('catalog:taxonomy', '', 1);
      return row;
    },
  }),
];
