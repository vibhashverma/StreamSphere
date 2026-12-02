import { z } from 'zod';
import { many, one, tx, type Queryable } from '../../db/index';
import { conflict, invalid, notFound } from '../../http/errors';
import { route } from '../../http/types';
import { uuid } from '../../http/validate';
import { availableSql } from '../entitlements/access';

const name = z.string().trim().min(1).max(80);

/** Playlists are visible only to their owner; others get 404 so ids cannot be probed. */
async function own(db: Queryable, userId: string, playlistId: string) {
  const row = await one(db, 'SELECT id, name FROM playlists WHERE id=$1 AND user_id=$2 FOR UPDATE', [playlistId, userId]);
  if (!row) throw notFound('Playlist');
  return row;
}

export const playlistRoutes = [
  route({
    method: 'get',
    path: '/me/playlists',
    tag: 'Playlists',
    summary: 'My playlists with item counts',
    auth: 'user',
    handler: async ({ ctx, user }) => ({
      data: await many(
        ctx.db,
        'SELECT p.id, p.name, count(i.title_id)::int AS "itemCount" FROM playlists p LEFT JOIN playlist_items i ON i.playlist_id=p.id WHERE p.user_id=$1 GROUP BY p.id ORDER BY p.created_at',
        [user.id],
      ),
    }),
  }),
  route({
    method: 'post',
    path: '/me/playlists',
    tag: 'Playlists',
    summary: 'Create a playlist',
    auth: 'user',
    status: 201,
    body: z.object({ name }),
    errors: ['playlist_exists'],
    handler: async ({ ctx, user, body }) => {
      const row = await one(ctx.db, 'INSERT INTO playlists(user_id,name) VALUES ($1,$2) ON CONFLICT (user_id,name) DO NOTHING RETURNING id, name', [user.id, body.name]);
      if (!row) throw conflict('playlist_exists', 'You already have a playlist with this name');
      return row;
    },
  }),
  route({
    method: 'get',
    path: '/me/playlists/:playlistId',
    tag: 'Playlists',
    summary: 'Playlist items in order, flagged when no longer available',
    auth: 'user',
    handler: ({ ctx, user, params }) =>
      tx(ctx.db, async (client) => {
        const playlist = await own(client, user.id, params.playlistId!);
        const items = await many(
          client,
          `SELECT t.id AS "titleId", t.slug, m.name, i.position, ${availableSql('t', '$2')} AS available
           FROM playlist_items i JOIN titles t ON t.id=i.title_id JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version
           WHERE i.playlist_id=$1 ORDER BY i.position`,
          [playlist.id, ctx.clock.now()],
        );
        return { ...playlist, items };
      }),
  }),
  route({
    method: 'post',
    path: '/me/playlists/:playlistId/items',
    tag: 'Playlists',
    summary: 'Append a title; duplicates are rejected',
    auth: 'user',
    status: 201,
    body: z.object({ titleId: uuid }),
    errors: ['duplicate_item'],
    handler: ({ ctx, user, params, body }) =>
      tx(ctx.db, async (client) => {
        const playlist = await own(client, user.id, params.playlistId!);
        if (!(await one(client, `SELECT 1 FROM titles t WHERE t.id=$1 AND ${availableSql('t', '$2')}`, [body.titleId, ctx.clock.now()]))) {
          throw notFound('Title');
        }
        const row = await one(
          client,
          `INSERT INTO playlist_items(playlist_id,title_id,position)
           SELECT $1,$2,COALESCE(max(position),0)+1 FROM playlist_items WHERE playlist_id=$1
           ON CONFLICT (playlist_id,title_id) DO NOTHING RETURNING position`,
          [playlist.id, body.titleId],
        );
        if (!row) throw conflict('duplicate_item', 'This title is already in the playlist');
        return { titleId: body.titleId, position: row.position };
      }),
  }),
  route({
    method: 'put',
    path: '/me/playlists/:playlistId/order',
    tag: 'Playlists',
    summary: 'Reorder: send every title id in the new order',
    auth: 'user',
    status: 204,
    body: z.object({ titleIds: z.array(uuid).max(500) }),
    handler: ({ ctx, user, params, body }) =>
      tx(ctx.db, async (client) => {
        const playlist = await own(client, user.id, params.playlistId!);
        const current = (await many(client, 'SELECT title_id FROM playlist_items WHERE playlist_id=$1', [playlist.id])).map((r) => r.title_id);
        if (new Set(body.titleIds).size !== current.length || body.titleIds.length !== current.length || !current.every((id) => body.titleIds.includes(id))) {
          throw invalid('titleIds must contain each playlist item exactly once');
        }
        for (const [index, id] of body.titleIds.entries()) {
          await client.query('UPDATE playlist_items SET position=$3 WHERE playlist_id=$1 AND title_id=$2', [playlist.id, id, index + 1]);
        }
        return undefined;
      }),
  }),
  route({
    method: 'delete',
    path: '/me/playlists/:playlistId/items/:titleId',
    tag: 'Playlists',
    summary: 'Remove a title',
    auth: 'user',
    status: 204,
    handler: ({ ctx, user, params }) =>
      tx(ctx.db, async (client) => {
        const playlist = await own(client, user.id, params.playlistId!);
        await client.query('DELETE FROM playlist_items WHERE playlist_id=$1 AND title_id=$2', [playlist.id, params.titleId]);
        return undefined;
      }),
  }),
  route({
    method: 'delete',
    path: '/me/playlists/:playlistId',
    tag: 'Playlists',
    summary: 'Delete a playlist',
    auth: 'user',
    status: 204,
    handler: ({ ctx, user, params }) =>
      tx(ctx.db, async (client) => {
        await own(client, user.id, params.playlistId!);
        await client.query('DELETE FROM playlists WHERE id=$1', [params.playlistId]);
        return undefined;
      }),
  }),
];
