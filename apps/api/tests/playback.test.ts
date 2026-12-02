import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => (h = await harness()));
afterAll(() => h.close());

const liveCount = async (userId: string) =>
  (await h.db.query("SELECT count(*)::int AS n FROM playback_sessions WHERE user_id=$1 AND status IN ('authorized','active')", [userId])).rows[0].n;

describe('concurrent stream limit', () => {
  it('never lets parallel starts exceed the plan limit', async () => {
    for (let round = 0; round < 3; round += 1) {
      const sub = await h.subscriber('premium'); // 2 streams, 6 devices
      const title = await h.title();
      const devices = [sub.client, ...(await Promise.all(Array.from({ length: 5 }, () => h.login(sub.email))))];
      const results = await Promise.all(devices.map((d) => h.play(d, title.id)));
      expect(results.filter((r) => r.status === 201)).toHaveLength(2);
      expect(results.filter((r) => r.body.error?.code === 'stream_limit')).toHaveLength(4);
      expect(await liveCount(sub.id)).toBe(2);
    }
  });

  it('frees the slot of a session that stopped sending heartbeats', async () => {
    const sub = await h.subscriber('basic'); // 1 stream
    const title = await h.title();
    const first = await h.play(sub.client, title.id);
    const second = await h.login(sub.email);
    const refused = await h.play(second, title.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.details[0].device).toBe('Test device');
    h.advance(61);
    expect((await h.play(second, title.id)).status).toBe(201);
    const beat = await sub.client.post(`/playback/sessions/${first.body.sessionId}/heartbeat`);
    expect(beat.body.error.code).toBe('session_ended');
  });

  it('limits playback devices but still lets the user sign in and remove one', async () => {
    const account = await h.user(); // free policy: 2 devices, 1 stream
    const free = await h.title({ minTier: 0 });
    const a = await h.login(account.email);
    const b = await h.login(account.email);
    const c = await h.login(account.email);
    for (const device of [a, b]) {
      const res = await h.play(device, free.id);
      expect(res.status).toBe(201);
      await device.del(`/playback/sessions/${res.body.sessionId}`);
    }
    expect((await h.play(c, free.id)).body.error.code).toBe('device_limit');
    expect((await c.del(`/me/devices/${a.device.id}`)).status).toBe(204);
    expect((await h.play(c, free.id)).status).toBe(201);
    expect((await a.get('/auth/me')).status).toBe(401); // the removed device is signed out
  });
});

describe('plan limits follow the paid period', () => {
  it('drops to the free policy as soon as the period ends, before any sweep runs', async () => {
    const sub = await h.subscriber('premium'); // 2 streams; the free policy allows 1
    const free = await h.title({ minTier: 0 });
    h.advance(31 * 86400);
    const first = await h.login(sub.email);
    const second = await h.login(sub.email);
    expect((await h.play(first, free.id)).status).toBe(201);
    expect((await h.play(second, free.id)).body.error?.code).toBe('stream_limit');
    h.advance(-31 * 86400);
  });
});

describe('idempotent authorization', () => {
  it('returns the same session for a retried request and re-checks entitlement', async () => {
    const sub = await h.subscriber();
    const title = await h.title();
    const key = randomUUID();
    const results = await Promise.all([h.play(sub.client, title.id, key), h.play(sub.client, title.id, key)]);
    expect(results[0]!.body.sessionId).toBe(results[1]!.body.sessionId);
    expect(await liveCount(sub.id)).toBe(1);
    await sub.client.post('/subscriptions/cancel', { immediately: true });
    expect((await h.play(sub.client, title.id, key)).status).toBe(403);
  });
});

describe('progress synchronisation', () => {
  const progress = (client: any, sessionId: string, positionMs: number, seq: number) => client.put(`/playback/sessions/${sessionId}/progress`, { positionMs, seq });

  it('ignores stale and out-of-order updates, including parallel ones', async () => {
    const sub = await h.subscriber();
    const title = await h.title();
    const { body } = await h.play(sub.client, title.id);
    const order = [3, 1, 7, 2, 6, 5, 4];
    await Promise.all(order.map((seq) => progress(sub.client, body.sessionId, seq * 1000, seq)));
    const stale = await progress(sub.client, body.sessionId, 500, 2);
    expect(stale.body).toMatchObject({ applied: false, positionMs: 7000 });
  });

  it('resumes across devices; the newest session wins and the older one cannot overwrite it', async () => {
    const sub = await h.subscriber();
    const title = await h.title();
    const phone = await h.login(sub.email);
    const tv = await h.login(sub.email);
    const first = await h.play(phone, title.id);
    await progress(phone, first.body.sessionId, 30000, 1);
    const second = await h.play(tv, title.id);
    expect(second.body.resumePositionMs).toBe(30000);
    await progress(tv, second.body.sessionId, 10000, 1); // a deliberate rewind on the newer session
    const old = await progress(phone, first.body.sessionId, 40000, 99);
    expect(old.body).toMatchObject({ applied: false, positionMs: 10000 });
  });

  it('marks completion at 90% and starts a finished title from the beginning', async () => {
    const sub = await h.subscriber();
    const title = await h.title();
    const { body } = await h.play(sub.client, title.id);
    expect((await progress(sub.client, body.sessionId, 89999, 1)).body.completed).toBe(false);
    expect((await progress(sub.client, body.sessionId, 999999, 2)).body).toMatchObject({ completed: true, positionMs: 100000 });
    expect((await h.play(sub.client, title.id)).body.resumePositionMs).toBe(0);
    expect((await sub.client.get('/me/history')).body.page.total).toBeGreaterThan(0);
  });

  it('validates input', async () => {
    const sub = await h.subscriber();
    const title = await h.title();
    const { body } = await h.play(sub.client, title.id);
    const bad = await progress(sub.client, body.sessionId, -5, 0);
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.length).toBeGreaterThan(0);
    expect((await sub.client.put('/playback/sessions/not-a-uuid/progress', { positionMs: 1, seq: 1 })).status).toBe(400);
    expect((await h.api().post('/api/v1/playback/authorize').set(sub.client.auth).send({ titleId: title.id })).body.error.message).toContain('Idempotency-Key');
  });
});

describe('subscription lifecycle', () => {
  it('moves to grace on a failed renewal, then expires when grace ends', async () => {
    const sub = await h.subscriber();
    const staff = await h.login((await h.user(['support'])).email);
    const grace = await staff.post(`/sandbox/subscriptions/${sub.subscriptionId}/simulate`, { event: 'renewal_failed' });
    expect(grace.body.subscription.status).toBe('grace');
    expect(grace.body.entitledTier).toBe(2);
    h.advance(4 * 86400);
    const later = await h.login(sub.email);
    expect((await later.get('/me/subscription')).body).toMatchObject({ entitledTier: 0, subscription: { status: 'expired' } });
    h.advance(-4 * 86400);
  });

  it('support can extend grace only with a reason, and the action is audited', async () => {
    const sub = await h.subscriber();
    const account = await h.user(['support']);
    const staff = await h.login(account.email);
    const lapsed = await staff.post(`/sandbox/subscriptions/${sub.subscriptionId}/simulate`, { event: 'lapse' });
    expect(lapsed.status).toBe(200);
    expect(lapsed.body).toMatchObject({ entitledTier: 0, subscription: { status: 'expired' } });
    expect((await staff.post(`/support/users/${sub.id}/actions`, { action: 'extend_grace', days: 3 })).status).toBe(400);
    const ok = await staff.post(`/support/users/${sub.id}/actions`, { action: 'extend_grace', days: 3, reason: 'Bank outage confirmed by customer' });
    expect(ok.status).toBe(200);
    const view = await staff.get(`/support/users/${sub.id}`);
    expect(view.body.entitledTier).toBe(2);
    expect(view.body.actions[0]).toMatchObject({ action: 'support.extend_grace', reason: 'Bank outage confirmed by customer' });
    expect(JSON.stringify(view.body)).not.toMatch(/card|cvv/i);
    await expect(h.db.query("UPDATE audit_logs SET reason='rewritten'")).rejects.toThrow(/append-only/);
  });
});
