/** Attacker-style tests: expired subscribers cannot replay old links; links cannot be altered or shared. */
import { parseKeyRing, signPlaybackToken, verifyPlaybackToken } from '@streamsphere/shared/server';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signWebhook } from '../src/modules/payments/webhook';
import { harness, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => (h = await harness()));
afterAll(() => h.close());

async function watching(minTier = 1) {
  const sub = await h.subscriber();
  const title = await h.title({ minTier });
  const res = await h.play(sub.client, title.id);
  expect(res.status).toBe(201);
  const manifest: string = res.body.manifestUrl;
  const segment = manifest.replace('master.m3u8', '240p/seg_000.ts');
  return { sub, title, manifest, segment, sessionId: res.body.sessionId as string, token: manifest.split('/')[3]!, key: sub.client.device.key };
}
const claimsOf = (token: string) => verifyPlaybackToken(token, h.ctx.config.keys, h.ctx.clock.now().getTime() / 1000, 5);

describe('legitimate playback', () => {
  it('serves manifest and segments to the authorised device', async () => {
    const w = await watching();
    expect((await h.media(w.manifest, w.key)).status).toBe(200);
    const segment = await h.media(w.segment, w.key);
    expect(segment.status).toBe(200);
    expect(segment.headers['cache-control']).toContain('private');
  });
});

describe('replaying old links', () => {
  it('refuses a copied URL once the subscription has lapsed, even while the token itself is unexpired', async () => {
    const w = await watching();
    // The subscription lapses by time alone: no webhook, no sweeper.
    await h.db.query("UPDATE entitlements SET valid_from = now() - interval '2 day', valid_until = now() - interval '1 second' WHERE subscription_id=$1", [w.sub.subscriptionId]);
    expect(claimsOf(w.token).ok).toBe(true);
    for (const url of [w.manifest, w.segment]) {
      const replay = await h.media(url, w.key);
      expect(replay.status).toBe(403);
      expect(replay.body.error.code).toBe('session_inactive');
    }
    const beat = await w.sub.client.post(`/playback/sessions/${w.sessionId}/heartbeat`);
    expect(beat.status).toBe(403);
    const again = await h.play(w.sub.client, w.title.id);
    expect(again.body.error.code).toBe('subscription_expired');
  });

  it('refuses heartbeat renewal and revokes the session when the subscription lapses mid-playback', async () => {
    const w = await watching();
    await h.db.query("UPDATE entitlements SET valid_from = now() - interval '2 day', valid_until = now() - interval '1 second' WHERE subscription_id=$1", [w.sub.subscriptionId]);
    const beat = await w.sub.client.post(`/playback/sessions/${w.sessionId}/heartbeat`);
    expect(beat.status).toBe(403);
    expect(beat.body.error).toMatchObject({ code: 'session_revoked', details: { reason: 'subscription_expired' } });
    const row = await h.db.query('SELECT status FROM playback_sessions WHERE id=$1', [w.sessionId]);
    expect(row.rows[0].status).toBe('revoked');
  });

  it('refuses an expired token, allowing only the configured clock skew', async () => {
    const w = await watching();
    for (let i = 0; i < 3; i += 1) {
      h.advance(40);
      expect((await w.sub.client.post(`/playback/sessions/${w.sessionId}/heartbeat`)).status).toBe(200);
    }
    h.advance(3); // 123 s after issue: inside the 5 s skew
    expect((await h.media(w.segment, w.key)).status).toBe(200);
    h.advance(5);
    const late = await h.media(w.segment, w.key);
    expect(late.body.error.code).toBe('token_expired');
  });

  it('ends access immediately on cancellation, refund and sign-out', async () => {
    const cancelled = await watching();
    await cancelled.sub.client.post('/subscriptions/cancel', { immediately: true });
    expect((await h.media(cancelled.segment, cancelled.key)).status).toBe(403);

    const refunded = await watching();
    const staff = await h.login((await h.user(['support'])).email);
    await staff.post(`/sandbox/subscriptions/${refunded.sub.subscriptionId}/simulate`, { event: 'refund' });
    expect((await h.media(refunded.segment, refunded.key)).status).toBe(403);

    const signedOut = await watching();
    await signedOut.sub.client.post('/auth/logout');
    expect((await h.media(signedOut.segment, signedOut.key)).status).toBe(403);
  });

  it('refuses links for a title that is unpublished or leaves its availability window', async () => {
    const editor = await h.login((await h.user(['content_editor'])).email);
    const a = await watching();
    await editor.post(`/editor/titles/${a.title.id}/unpublish`);
    expect((await h.media(a.segment, a.key)).status).toBe(403);
    expect((await h.play(a.sub.client, a.title.id)).body.error.code).toBe('title_unavailable');

    const b = await watching();
    await h.db.query("UPDATE availability_windows SET starts_at = now() - interval '2 day', ends_at = now() - interval '1 minute' WHERE title_id=$1", [b.title.id]);
    expect((await h.media(b.segment, b.key)).status).toBe(403);
    expect((await h.play(b.sub.client, b.title.id)).body.error.code).toBe('outside_availability_window');
  });
});

describe('tampering and sharing', () => {
  it('rejects a changed signature, expiry, asset or path', async () => {
    const w = await watching();
    const [v, kid, body, sig] = w.token.split('.') as [string, string, string, string];
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
    const forge = (patch: object) => `${v}.${kid}.${Buffer.from(JSON.stringify({ ...claims, ...patch })).toString('base64url')}.${sig}`;
    const other = await h.title();
    const forged = [
      forge({ exp: claims.exp + 86400 }),
      forge({ pfx: `${other.prefix}/` }),
      forge({ aid: other.assetId }),
      `${v}.${kid}.${body}.${sig.slice(0, -2)}${sig.endsWith('AA') ? 'BB' : 'AA'}`,
      `${v}.k9.${body}.${sig}`,
      'v1.k1.e30.AAAA',
    ];
    for (const token of forged) {
      const res = await h.media(w.manifest.replace(w.token, token), w.key);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('token_invalid');
    }
    for (const path of ['../../uploads/x/source', '%2e%2e/%2e%2e/secret.ts', 'manifest.json', '240p/../../other.ts']) {
      const res = await h.media(`/media/t/${w.token}/${path}`, w.key);
      expect([403, 404]).toContain(res.status);
    }
  });

  it('rejects a link used on another device or by another user', async () => {
    const w = await watching();
    const intruder = await h.subscriber();
    expect((await h.media(w.segment)).body.error.code).toBe('device_mismatch');
    expect((await h.media(w.segment, intruder.client.device.key)).body.error.code).toBe('device_mismatch');
    expect((await intruder.client.post(`/playback/sessions/${w.sessionId}/heartbeat`)).status).toBe(404);
    const secondDevice = await h.login(w.sub.email);
    expect((await secondDevice.post(`/playback/sessions/${w.sessionId}/heartbeat`)).body.error.code).toBe('wrong_device');
  });

  it('never exposes storage without a token', async () => {
    const w = await watching();
    for (const url of [`/media/${w.title.prefix}/master.m3u8`, `/${w.title.prefix}/master.m3u8`, '/media/t//master.m3u8']) {
      expect((await h.media(url, w.key)).status).toBe(404);
    }
  });

  it('scopes thumbnail tokens to thumbnails only', async () => {
    const w = await watching();
    const detail = await w.sub.client.get(`/catalog/titles/${w.title.slug}`);
    const thumb: string = detail.body.thumbnails[0];
    expect((await h.media(thumb)).status).toBe(200);
    expect((await h.media(thumb.replace('thumb_0.jpg', 'master.m3u8'))).status).toBe(403);
  });

  it('supports key rotation: old keys verify until removed, new tokens use the new key', async () => {
    const w = await watching();
    const claims = claimsOf(w.token);
    if (!claims.ok) throw new Error('expected a valid token');
    const rotated = parseKeyRing(`k2:${'b'.repeat(40)},k1:${'a'.repeat(40)}`);
    const now = claims.claims.iat;
    expect(verifyPlaybackToken(w.token, rotated, now, 5).ok).toBe(true);
    const fresh = signPlaybackToken(claims.claims, rotated, 'k2');
    expect(fresh.split('.')[1]).toBe('k2');
    expect(verifyPlaybackToken(w.token, parseKeyRing(`k2:${'b'.repeat(40)}`), now, 5)).toEqual({ ok: false, reason: 'unknown_key' });
  });
});

describe('manipulated API requests', () => {
  it('ignores client-supplied plan, expiry, device and entitlement fields', async () => {
    const title = await h.title();
    const free = await h.login((await h.user()).email);
    const res = await h.play(free, title.id).send({ titleId: title.id, plan: 'premium', entitled: true, expiresAt: '2999-01-01', deviceId: randomUUID(), tier: 10 });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('subscription_required');
  });

  it('enforces plan tiers', async () => {
    const basic = await h.subscriber('basic');
    const premiumOnly = await h.title({ minTier: 2 });
    expect((await h.play(basic.client, premiumOnly.id)).body.error.code).toBe('plan_upgrade_required');
  });

  it('keeps admin, editor and media operations away from viewers, and requires step-up', async () => {
    const viewer = await h.login((await h.user()).email);
    for (const path of ['/admin/users', '/admin/audit', '/editor/titles', '/media/jobs', '/support/users', '/analytics/viewing']) {
      expect((await viewer.get(path)).status, path).toBe(403);
    }
    const admin = await h.login((await h.user(['admin'])).email);
    const target = await h.user();
    const change = { roles: ['viewer', 'media_ops'], reason: 'joining the media operations rota' };
    expect((await admin.put(`/admin/users/${target.id}/roles`, change)).body.error.code).toBe('step_up_required');
    const step = await admin.post('/auth/step-up', { password: 'Correct-Horse-9-Battery' });
    expect((await admin.put(`/admin/users/${target.id}/roles`, change).set('x-step-up', step.body.stepUpToken)).status).toBe(200);
  });

  it('rejects unauthenticated and internal calls without the service credential', async () => {
    expect((await h.api().post('/api/v1/playback/authorize').send({})).status).toBe(401);
    expect((await h.api().post('/api/v1/internal/jobs/claim').send({ workerId: 'x' })).status).toBe(401);
    const viewer = await h.login((await h.user()).email);
    expect((await viewer.post('/internal/playback/introspect', { sessionId: randomUUID() })).status).toBe(401);
  });
});

describe('payment webhooks', () => {
  const send = (payload: object, options: { secret?: string; ageSeconds?: number } = {}) => {
    const body = JSON.stringify(payload);
    const at = Math.floor(h.ctx.clock.now().getTime() / 1000) - (options.ageSeconds ?? 0);
    return h
      .api()
      .post('/api/v1/webhooks/payments')
      .set('content-type', 'application/json')
      .set('x-sandbox-signature', signWebhook(options.secret ?? h.ctx.config.webhookSecret, body, at))
      .send(body);
  };
  async function pending() {
    const client = await h.login((await h.user()).email);
    const checkout = await client.post('/subscriptions/checkout', { planCode: 'basic' });
    const sub = await h.db.query('SELECT provider_ref FROM subscriptions WHERE id=$1', [checkout.body.subscriptionId]);
    return { client, id: checkout.body.subscriptionId as string, subscriptionRef: sub.rows[0].provider_ref as string, paymentRef: checkout.body.paymentRef as string };
  }
  const event = (p: { subscriptionRef: string; paymentRef: string }, type: string, seq: number) => ({
    eventId: `evt_${randomUUID()}`,
    type,
    subscriptionRef: p.subscriptionRef,
    paymentRef: p.paymentRef,
    seq,
  });

  it('rejects bad signatures and replayed old deliveries', async () => {
    const p = await pending();
    const e = event(p, 'payment.succeeded', 1);
    expect((await send(e, { secret: 'x'.repeat(40) })).status).toBe(401);
    expect((await send(e, { ageSeconds: 600 })).status).toBe(401);
    expect((await p.client.get('/me/subscription')).body.subscription.status).toBe('pending');
  });

  it('applies concurrent duplicate deliveries exactly once', async () => {
    const p = await pending();
    const e = event(p, 'payment.succeeded', 10);
    const results = await Promise.all(Array.from({ length: 6 }, () => send(e)));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(results.filter((r) => !r.body.duplicate)).toHaveLength(1);
    const events = await h.db.query("SELECT count(*)::int AS n FROM subscription_events WHERE subscription_id=$1 AND to_status='active'", [p.id]);
    expect(events.rows[0].n).toBe(1);
  });

  it('cannot revive a cancelled subscription with a late success', async () => {
    const p = await pending();
    expect((await send(event(p, 'subscription.cancelled', 20))).body.outcome).toBe('applied');
    expect((await send(event(p, 'payment.succeeded', 19))).body.outcome).toBe('ignored_stale');
    expect((await send(event(p, 'payment.succeeded', 21))).body.outcome).toBe('ignored_invalid');
    const view = await p.client.get('/me/subscription');
    expect(view.body).toMatchObject({ entitledTier: 0, subscription: { status: 'cancelled' } });
  });

  it('applies an access-removing refund even when it arrives out of order', async () => {
    const p = await pending();
    await send(event(p, 'payment.succeeded', 50));
    expect((await send(event(p, 'subscription.refunded', 40))).body.outcome).toBe('applied');
    expect((await p.client.get('/me/subscription')).body.entitledTier).toBe(0);
  });
});
