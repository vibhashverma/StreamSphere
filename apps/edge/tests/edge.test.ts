import { FsStorage, parseKeyRing, redact, sha256, signPlaybackToken, type MediaClaims } from '@streamsphere/shared/server';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEdge, type SessionCheck } from '../src/app';

const keys = parseKeyRing(`k1:${'s'.repeat(40)}`);
const root = mkdtempSync(join(tmpdir(), 'ss-edge-'));
const storage = new FsStorage(root);
const NOW = 1_800_000_000;
beforeAll(async () => {
  await storage.put('media/a/pv1/240p/seg_000.ts', Buffer.from('bytes'));
  await storage.put('media/a/pv1/thumbs/thumb_0.jpg', Buffer.from('jpeg'));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const claims: MediaClaims = { knd: 'media', pfx: 'media/a/pv1/', sid: 's1', uid: 'u', did: 'd', aid: 'a', dkh: sha256('device-key'), iat: NOW, exp: NOW + 120 };
const url = (patch: Partial<MediaClaims> = {}, path = '240p/seg_000.ts') => `/media/t/${signPlaybackToken({ ...claims, ...patch }, keys, 'k1')}/${path}`;
let clock = NOW * 1000;
const edge = (checkSession: SessionCheck = async () => ({ active: true }), cacheMs = 0, store = storage) =>
  createEdge({ keys, skewSeconds: 5, storage: store, checkSession, cacheMs, now: () => clock });
const get = (e: ReturnType<typeof edge>, target = url(), key = 'device-key') => request(e.app).get(target).set('x-device-key', key);

describe('edge verifier', () => {
  it('serves a valid request', async () => {
    const res = await get(edge());
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, max-age=60');
  });

  it('enforces expiry with explicit skew', async () => {
    expect((await get(edge(), url({ iat: NOW - 200, exp: NOW - 4 }))).status).toBe(200);
    expect((await get(edge(), url({ iat: NOW - 200, exp: NOW - 5 }))).body.error.code).toBe('token_expired');
    expect((await get(edge(), url({ iat: NOW + 60, exp: NOW + 180 }))).body.error.code).toBe('token_invalid');
  });

  it('requires the device key', async () => {
    expect((await get(edge(), url(), 'other-key')).body.error.code).toBe('device_mismatch');
    expect((await request(edge().app).get(url())).status).toBe(403);
  });

  it('keeps a token inside its prefix and file types', async () => {
    for (const path of ['../b/pv1/seg.ts', 'a/b/c/seg.ts', 'manifest.json', '.env', '240p/seg_000.ts/x']) {
      expect([403, 404], path).toContain((await get(edge(), url({}, path))).status);
    }
    expect((await get(edge(), url({ knd: 'image', pfx: 'media/a/pv1/' }, 'thumbs/thumb_0.jpg'))).status).toBe(403);
    expect((await request(edge().app).get(url({ knd: 'image', pfx: 'media/a/pv1/thumbs/' }, 'thumb_0.jpg'))).status).toBe(200);
  });

  it('fails closed when authorisation cannot be confirmed', async () => {
    const res = await get(edge(async () => Promise.reject(new Error('api down'))));
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('2');
  });

  it('reuses a positive session check only for the cache period and never caches a denial', async () => {
    let calls = 0;
    let active = true;
    const e = edge(async () => (calls++, { active, reason: 'subscription_expired' }), 1000);
    await get(e);
    await get(e);
    expect(calls).toBe(1);
    active = false;
    clock += 1001;
    expect((await get(e)).status).toBe(403);
    active = true;
    expect((await get(e)).status).toBe(200);
    clock = NOW * 1000;
  });

  it('reports a storage outage as retryable', async () => {
    const e = edge(undefined, 0, new FsStorage(join(root, 'unmounted')));
    const res = await get(e);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('storage_unavailable');
    expect((await request(e.app).get('/ready')).status).toBe(503);
  });

  it('redacts tokens from anything that is logged', () => {
    const line = JSON.stringify(redact({ note: `GET ${url()}`, token: 'abc', email: 'a@b.c' }));
    expect(line).toContain('[playback-token]');
    expect(line).not.toContain('v1.k1.');
    expect(line).not.toContain('a@b.c');
  });
});
