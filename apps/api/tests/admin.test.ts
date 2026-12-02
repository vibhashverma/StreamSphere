/** Staff operations: step-up, mandatory reasons, effects on live playback, audit trail and role boundaries. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, PASSWORD, type Harness } from './helpers';

let h: Harness;
let admin: Awaited<ReturnType<Harness['login']>>;
let support: Awaited<ReturnType<Harness['login']>>;
let stepUp: string;
beforeAll(async () => {
  h = await harness();
  admin = await h.login((await h.user(['admin'])).email);
  support = await h.login((await h.user(['support'])).email);
  stepUp = (await admin.post('/auth/step-up', { password: PASSWORD })).body.stepUpToken;
});
afterAll(() => h.close());

async function watching() {
  const sub = await h.subscriber();
  const title = await h.title();
  const res = await h.play(sub.client, title.id);
  expect(res.status).toBe(201);
  const segment = res.body.manifestUrl.replace('master.m3u8', '240p/seg_000.ts') as string;
  return { sub, title, segment, media: () => h.media(segment, sub.client.device.key) };
}

describe('administration', () => {
  it('disables an account: playback and sign-in stop, and the reason is audited', async () => {
    const w = await watching();
    const body = { status: 'disabled', reason: 'Reported account takeover' };
    expect((await admin.put(`/admin/users/${w.sub.id}/status`, body)).body.error.code).toBe('step_up_required');
    expect((await admin.put(`/admin/users/${w.sub.id}/status`, { status: 'disabled' }).set('x-step-up', stepUp)).status).toBe(400);
    expect((await admin.put(`/admin/users/${w.sub.id}/status`, body).set('x-step-up', stepUp)).status).toBe(200);
    expect((await w.media()).status).toBe(403);
    await expect(h.login(w.sub.email)).rejects.toThrow(/login failed/);
    const audit = await admin.get('/admin/audit?action=admin.user_disabled');
    expect(audit.body.data[0]).toMatchObject({ entityId: w.sub.id, reason: 'Reported account takeover' });
  });

  it('refuses self-lockout and validates policy changes', async () => {
    const me = (await admin.get('/auth/me')).body;
    const myId = me.id ?? me.user.id;
    expect((await admin.put(`/admin/users/${myId}/status`, { status: 'disabled', reason: 'Testing the guard rails' }).set('x-step-up', stepUp)).body.error.code).toBe(
      'self_lockout',
    );
    const policies = (await admin.get('/admin/device-policies')).body.data;
    const bad = { maxDevices: 3, maxStreams: 1, sessionTimeoutSeconds: 20, heartbeatSeconds: 30, reason: 'Testing the guard rails' };
    expect((await admin.put(`/admin/device-policies/${policies[0].id}`, bad).set('x-step-up', stepUp)).status).toBe(400);
    const good = { ...bad, heartbeatSeconds: 10, sessionTimeoutSeconds: 60 };
    expect((await admin.put(`/admin/device-policies/${policies[0].id}`, good).set('x-step-up', stepUp)).status).toBe(200);
  });

  it('lists users and reports dependencies, labelling mocked integrations', async () => {
    expect((await admin.get('/admin/users?q=example')).body.page.total).toBeGreaterThan(0);
    const overview = (await admin.get('/admin/overview')).body;
    expect(overview.dependencies.storage).toBe(true);
    expect(overview.integrations.payments).toContain('mock');
  });
});

describe('subscription support', () => {
  it('finds a customer and revokes their sessions with a reason', async () => {
    const w = await watching();
    const found = await support.get(`/support/users?q=${encodeURIComponent(w.sub.email)}`);
    expect(found.body.data[0]).toMatchObject({ id: w.sub.id, subscriptionStatus: 'active' });
    const done = await support.post(`/support/users/${w.sub.id}/actions`, { action: 'revoke_sessions', reason: 'Customer reports unknown device' });
    expect(done.body.revokedSessions).toBe(1);
    expect((await w.media()).status).toBe(403);
  });

  it('stays inside its role', async () => {
    const w = await watching();
    for (const path of ['/admin/users', '/admin/audit', '/admin/overview', '/media/jobs']) expect((await support.get(path)).status).toBe(403);
    expect((await w.sub.client.get(`/support/users/${w.sub.id}`)).status).toBe(403);
  });
});

describe('viewing analytics', () => {
  it('is available to permitted staff only and survives the analytics service being down', async () => {
    expect((await (await h.subscriber()).client.get('/analytics/viewing')).status).toBe(403);
    const res = await admin.get('/analytics/viewing');
    expect([200, 503]).toContain(res.status);
    if (res.status === 503) expect(res.body.error.code).toMatch(/unavailable/);
  });
});
