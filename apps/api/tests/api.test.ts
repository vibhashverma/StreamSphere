import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildOpenApi } from '../src/openapi/build';
import { allRoutes } from '../src/routes';
import { dispatchEmail } from '../src/services/notify';
import { harness, PASSWORD, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => (h = await harness()));
afterAll(() => h.close());

describe('authentication', () => {
  const device = { name: 'Browser', platform: 'web' };

  it('registers, validates input and hides whether an account exists', async () => {
    const email = 'fresh@example.test';
    expect((await h.api().post('/api/v1/auth/register').send({ email, password: 'short', displayName: 'A', device })).status).toBe(400);
    const ok = await h.api().post('/api/v1/auth/register').send({ email, password: PASSWORD, displayName: 'A', device });
    expect(ok.status).toBe(201);
    expect(ok.headers['set-cookie']![0]).toMatch(/Path=\/api\/v1\/auth; .*HttpOnly; SameSite=Strict/);
    const wrong = await h.api().post('/api/v1/auth/login').send({ email, password: 'nope-nope-nope', device });
    const unknown = await h.api().post('/api/v1/auth/login').send({ email: 'ghost@example.test', password: 'nope-nope-nope', device });
    expect(wrong.body.error.code).toBe('invalid_credentials');
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
  });

  it('rotates refresh tokens and revokes the login when an old one is reused later', async () => {
    const client = await h.login((await h.user()).email);
    const old = client.cookie[0]!.split(';')[0]!;
    const rotated = await h.api().post('/api/v1/auth/refresh').set('cookie', old);
    expect(rotated.status).toBe(200);
    h.advance(30);
    expect((await h.api().post('/api/v1/auth/refresh').set('cookie', old)).status).toBe(401);
    const next = (rotated.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    expect((await h.api().post('/api/v1/auth/refresh').set('cookie', next)).status).toBe(401);
    expect((await client.get('/auth/me')).status).toBe(401);
    h.advance(-30);
  });

  it('refuses a cross-origin refresh', async () => {
    const client = await h.login((await h.user()).email);
    const res = await h.api().post('/api/v1/auth/refresh').set('cookie', client.cookie[0]!).set('origin', 'https://evil.example');
    expect(res.status).toBe(403);
  });

  it('rate limits repeated logins', async () => {
    h.ctx.config.loginLimitPerMinute = 3;
    const codes: number[] = [];
    for (let i = 0; i < 5; i += 1) codes.push((await h.api().post('/api/v1/auth/login').send({ email: 'brute@example.test', password: 'guess-guess', device })).status);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
    h.ctx.config.loginLimitPerMinute = 10000;
  });
});

describe('catalog and metadata', () => {
  it('searches and paginates, hiding unpublished and not-yet-available titles', async () => {
    const viewer = await h.login((await h.user()).email);
    const shown = await h.title();
    const hidden = await h.title({ publish: false });
    const future = await h.title();
    await h.db.query("UPDATE availability_windows SET starts_at = now() + interval '5 days' WHERE title_id=$1", [future.id]);
    const list = await viewer.get('/catalog/titles?limit=100');
    const ids = list.body.data.map((t: any) => t.id);
    expect(ids).toContain(shown.id);
    expect(ids).not.toContain(hidden.id);
    expect(ids).not.toContain(future.id);
    expect((await viewer.get(`/catalog/titles?q=${shown.slug}`)).body.page.total).toBe(1);
    expect((await viewer.get('/catalog/titles?q=%25')).body.page.total).toBe(0); // wildcard is literal
    expect((await viewer.get('/catalog/titles?limit=1000')).status).toBe(400);
    expect((await viewer.get(`/catalog/titles/${hidden.slug}`)).status).toBe(404);
  });

  it('versions metadata with optimistic concurrency and blocks publishing without media', async () => {
    const editor = await h.login((await h.user(['content_editor'])).email);
    const created = await editor.post('/editor/titles', { slug: 'my-film', kind: 'movie', name: 'My Film' });
    expect(created.status).toBe(201);
    const save = () => editor.put(`/editor/titles/${created.body.id}/metadata`, { baseVersion: 1, name: 'My Film (edited)' });
    const [a, b] = await Promise.all([save(), save()]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await editor.post(`/editor/titles/${created.body.id}/publish`)).body.error.code).toBe('publish_blocked');
    expect((await editor.put(`/editor/titles/${created.body.id}/availability`, { windows: [{ startsAt: '2026-05-01T00:00:00Z', endsAt: '2026-04-01T00:00:00Z' }] })).status).toBe(
      400,
    );
    expect((await editor.get(`/editor/titles/${created.body.id}`)).body.versions).toHaveLength(2);
    expect((await editor.get('/support/users')).status).toBe(403);
  });
});

describe('playlists', () => {
  it('rejects duplicates and hides playlists from other users', async () => {
    const owner = await h.login((await h.user()).email);
    const other = await h.login((await h.user()).email);
    const t = await h.title();
    const list = await owner.post('/me/playlists', { name: 'Mine' });
    expect((await owner.post('/me/playlists', { name: 'Mine' })).status).toBe(409);
    const add = () => owner.post(`/me/playlists/${list.body.id}/items`, { titleId: t.id });
    const results = await Promise.all([add(), add()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await other.get(`/me/playlists/${list.body.id}`)).status).toBe(404);
    expect((await other.del(`/me/playlists/${list.body.id}`)).status).toBe(404);
    expect((await owner.put(`/me/playlists/${list.body.id}/order`, { titleIds: [] })).status).toBe(400);
  });
});

describe('dependencies and errors', () => {
  it('answers recommendations from a popularity fallback when the service is down', async () => {
    const viewer = await h.login((await h.user()).email);
    await h.title({ minTier: 0 });
    const res = await viewer.get('/me/recommendations');
    expect(res.status).toBe(200);
    expect(res.body.source).toBe('popularity_fallback');
    expect(res.body.data.every((t: any) => t.minTier === 0)).toBe(true);
    const analyst = await h.login((await h.user(['content_editor'])).email);
    expect((await analyst.get('/analytics/viewing')).body.error.code).toBe('dependency_unavailable');
  });

  it('uses the ranking service and never returns a title it invents', async () => {
    const t = await h.title({ minTier: 0 });
    const stub = createServer((_req, res) =>
      res.end(
        JSON.stringify({
          strategy: 'cold_start',
          items: [
            { id: randomUUID(), score: 1, reasons: [] },
            { id: t.id, score: 0.5, reasons: ['x'] },
          ],
        }),
      ),
    );
    await new Promise<void>((r) => stub.listen(0, r));
    h.ctx.config.recoUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
    const viewer = await h.login((await h.user()).email);
    const res = await viewer.get('/me/recommendations');
    expect(res.body.source).toBe('service');
    expect(res.body.data.map((d: any) => d.id)).toEqual([t.id]);
    stub.close();
    h.ctx.config.recoUrl = 'http://127.0.0.1:1';
  });

  it('retries failed e-mail with backoff and gives up as dead', async () => {
    await h.subscriber();
    const broken = async () => {
      throw new Error('smtp down');
    };
    for (let i = 0; i < 5; i += 1) {
      await dispatchEmail(h.ctx, broken);
      h.advance(120);
    }
    const dead = await h.db.query("SELECT count(*)::int AS n FROM email_outbox WHERE status='dead'");
    expect(dead.rows[0].n).toBeGreaterThan(0);
    h.advance(-600);
  });

  it('returns safe errors with request ids and no internals', async () => {
    const bad = await h.api().post('/api/v1/auth/login').set('content-type', 'application/json').send('{not json');
    expect(bad.status).toBe(400);
    expect(bad.body.error.requestId).toBeTruthy();
    expect(JSON.stringify(bad.body)).not.toMatch(/at |node_modules|SELECT/);
    expect((await h.api().get('/api/v1/nope')).body.error.code).toBe('not_found');
  });

  it('exposes health, readiness and metrics', async () => {
    expect((await h.api().get('/health')).status).toBe(200);
    expect((await h.api().get('/ready')).body.checks).toEqual({ database: true, storage: true, cache: true });
    expect((await h.api().get('/metrics')).text).toContain('job_queue_depth');
  });
});

describe('API documentation stays in step with the routes', () => {
  it('documents every registered operation', () => {
    const spec = buildOpenApi();
    for (const def of allRoutes) {
      const path = def.path.replace(/:(\w+)/g, '{$1}');
      expect(spec.paths[path]?.[def.method], `${def.method} ${def.path}`).toBeDefined();
      expect(def.summary.length).toBeGreaterThan(5);
    }
    expect(new Set(allRoutes.map((r) => `${r.method} ${r.path}`)).size).toBe(allRoutes.length);
  });

  it('matches the committed openapi.json', async () => {
    const { readFileSync } = await import('node:fs');
    const committed = JSON.parse(readFileSync(new URL('../../../docs/api/openapi.json', import.meta.url), 'utf8'));
    expect(committed.paths).toEqual(JSON.parse(JSON.stringify(buildOpenApi().paths)));
  });
});
