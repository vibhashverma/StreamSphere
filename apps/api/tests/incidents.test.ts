/**
 * Assessment 15: five incidents, each reproduced against the real API, database and edge,
 * diagnosed from the evidence an operator would have, fixed, and pinned by a regression test.
 * Set INCIDENT_EVIDENCE=<dir> to write the timeline of each run to a log file.
 * The playback-interruption defect in the browser player is covered by e2e/journey.spec.ts.
 */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEdge, httpSessionCheck, type SessionCheck } from '../../edge/src/app';
import { harness, type Harness } from './helpers';

let h: Harness;
let ops: Awaited<ReturnType<Harness['login']>>;
let support: Awaited<ReturnType<Harness['login']>>;
beforeAll(async () => {
  h = await harness();
  ops = await h.login((await h.user(['media_ops'])).email);
  support = await h.login((await h.user(['support'])).email);
});
afterAll(() => h.close());

function recorder(file: string) {
  const lines: string[] = [];
  const started = performance.now();
  return {
    note: (message: string, data?: unknown) =>
      lines.push(`+${(performance.now() - started).toFixed(0).padStart(6)} ms  ${message}${data === undefined ? '' : `  ${JSON.stringify(data)}`}`),
    save() {
      const dir = process.env.INCIDENT_EVIDENCE;
      if (!dir) return;
      const target = resolve(__dirname, '../../..', dir);
      mkdirSync(target, { recursive: true });
      writeFileSync(resolve(target, file), `${new Date().toISOString()}\n${lines.join('\n')}\n`);
    },
  };
}

async function watching() {
  const sub = await h.subscriber();
  const title = await h.title();
  const res = await h.play(sub.client, title.id);
  expect(res.status).toBe(201);
  const manifest: string = res.body.manifestUrl;
  return { sub, title, manifest, segment: manifest.replace('master.m3u8', '240p/seg_000.ts'), sessionId: res.body.sessionId as string, key: sub.client.device.key };
}

describe('incident 1: failed transcoding', () => {
  it('shows the failure, keeps the title unpublishable, and recovers through an audited retry', async () => {
    const log = recorder('incident-1-failed-transcoding.log');
    const title = await h.title({ media: false });
    const asset = (await h.db.query("INSERT INTO media_assets(title_id,status) VALUES ($1,'uploaded') RETURNING id", [title.id])).rows[0].id as string;
    await h.db.query(
      "INSERT INTO source_uploads(id,asset_id,filename,size_bytes,sha256,chunk_size,total_chunks,status,storage_key,expires_at) VALUES (gen_random_uuid(),$1,'broken.mp4',3,$2,3,1,'completed','uploads/broken/source',now())",
      [asset, 'a'.repeat(64)],
    );
    const jobId = (await h.db.query('INSERT INTO processing_jobs(asset_id,profile_version,run_after) VALUES ($1,1,$2) RETURNING id', [asset, h.ctx.clock.now()])).rows[0]
      .id as string;

    const first = (await h.worker('/claim', { workerId: 'w1' })).body;
    log.note('reproduce: worker claims the job', { jobId: first.jobId, attempt: first.attempt });
    h.advance(61);
    const second = (await h.worker('/claim', { workerId: 'w2' })).body;
    log.note('reproduce: first worker dies; lease expires; second worker takes over', { attempt: second.attempt });
    const stale = await h.worker(`/${jobId}/complete`, h.jobResult(first.leaseToken));
    log.note('evidence: the dead worker returns and is fenced', { status: stale.status, code: stale.body.error?.code });
    expect(stale.body.error.code).toBe('lease_lost');

    const failed = await h.worker(`/${jobId}/fail`, { leaseToken: second.leaseToken, error: 'moov atom not found: the source file is truncated', retryable: false });
    expect(failed.body.status).toBe('failed'); // permanent errors are not retried automatically
    const detail = (await ops.get(`/media/jobs/${jobId}`)).body;
    log.note('evidence: job dashboard', { status: detail.status, history: detail.history.map((a: any) => ({ attempt: a.attempt, outcome: a.outcome, error: a.error })) });
    expect(detail.history.map((a: any) => a.outcome)).toContain('lease_expired');
    expect((await ops.get(`/media/assets/${asset}`)).body.status).toBe('failed');

    const editor = await h.login((await h.user(['content_editor'])).email);
    const publish = await editor.post(`/editor/titles/${title.id}/publish`);
    log.note('containment: publishing is blocked', { code: publish.body.error?.code });
    expect(publish.body.error.code).toBe('publish_blocked');

    expect((await ops.post(`/media/jobs/${jobId}/retry`)).status).toBe(200);
    const third = (await h.worker('/claim', { workerId: 'w3' })).body;
    await h.writeOutputs(third.outputPrefix);
    const done = await h.worker(`/${jobId}/complete`, h.jobResult(third.leaseToken));
    log.note('fix: source replaced in storage, operator retries, job succeeds', { attempt: third.attempt, status: done.body.status });
    expect(done.status).toBe(200);
    expect((await ops.get(`/media/assets/${asset}`)).body.status).toBe('ready');
    const audit = await h.db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='media.job_retried' AND entity_id=$1", [jobId]);
    log.note('prevention: retry is audited', { auditRows: audit.rows[0].n });
    expect(audit.rows[0].n).toBe(1);
    log.save();
  });
});

describe('incident 2: playback interruption', () => {
  it('ends a session whose heartbeats stopped and resumes a new one at the saved position', async () => {
    const log = recorder('incident-2-playback-interruption.log');
    const w = await watching();
    await w.sub.client.put(`/playback/sessions/${w.sessionId}/progress`, { positionMs: 42000, seq: 1 });
    log.note('reproduce: viewer at 42 s loses the network for longer than the 60 s session timeout');
    h.advance(61);
    const media = await h.media(w.segment, w.key);
    const beat = await w.sub.client.post(`/playback/sessions/${w.sessionId}/heartbeat`);
    log.note('evidence', { segment: media.status, segmentCode: media.body.error?.code, heartbeat: beat.body.error?.code });
    expect(media.status).toBe(403);
    expect(beat.body.error.code).toBe('session_ended');
    const again = await h.play(w.sub.client, w.title.id);
    log.note('recovery: a new authorisation resumes', { status: again.status, resumePositionMs: again.body.resumePositionMs });
    expect(again.body.resumePositionMs).toBe(42000);
    const segment = await h.media(again.body.manifestUrl.replace('master.m3u8', '240p/seg_000.ts'), w.key);
    expect(segment.status).toBe(200);
    log.note('verified: segments flow again', { status: segment.status });
    log.save();
  });
});

describe('incident 3: entitlement mismatch', () => {
  const state = async (userId: string) => (await support.get(`/support/users/${userId}`)).body;

  it('repairs a paying customer who lost the entitlement, with a reason and an audit record', async () => {
    const log = recorder('incident-3-entitlement-mismatch.log');
    const sub = await h.subscriber();
    const title = await h.title();
    // Fault injection: the materialised entitlement disagrees with the subscription.
    await h.db.query('UPDATE entitlements SET revoked_at=now() WHERE subscription_id=$1', [sub.subscriptionId]);
    const denied = await h.play(sub.client, title.id);
    const before = await state(sub.id);
    log.note('reproduce: paying customer is refused', { code: denied.body.error?.code });
    log.note('evidence: support timeline', { subscription: before.subscriptions[0].status, entitledTier: before.entitledTier, entitlements: before.entitlements });
    expect(denied.status).toBe(403);
    expect(before.subscriptions[0].status).toBe('active');
    expect(before.entitledTier).toBe(0);

    const noReason = await support.post(`/support/users/${sub.id}/actions`, { action: 'resync_entitlements' });
    expect(noReason.status).toBe(400);
    const fixed = await support.post(`/support/users/${sub.id}/actions`, { action: 'resync_entitlements', reason: 'Active subscription without entitlement' });
    log.note('fix: resync from the authoritative subscription rows', fixed.body);
    expect((await h.play(sub.client, title.id)).status).toBe(201);
    expect((await state(sub.id)).actions[0].action).toBe('support.resync_entitlements');
    log.note('verified: playback authorised and the action audited');
    log.save();
  });

  it('also removes access that should no longer exist and stops live playback', async () => {
    const w = await watching();
    await h.db.query("UPDATE subscriptions SET status='refunded' WHERE id=$1", [w.sub.subscriptionId]);
    expect((await h.media(w.segment, w.key)).status).toBe(200); // the mismatch: refunded yet still served
    const fixed = await support.post(`/support/users/${w.sub.id}/actions`, { action: 'resync_entitlements', reason: 'Refunded subscription still entitled' });
    expect(fixed.body.revokedSessions).toBe(1);
    expect((await h.media(w.segment, w.key)).status).toBe(403);
  });
});

describe('incident 4: high CDN and API latency', () => {
  const DELAY = 150;
  const REQUESTS = 30;

  function edgeWith(cacheMs: number) {
    const real = httpSessionCheck(h.ctx.config.apiUrl, h.ctx.config.edgeToken);
    let calls = 0;
    const slow: SessionCheck = async (sessionId, requestId) => {
      calls += 1;
      await new Promise((r) => setTimeout(r, DELAY));
      return real(sessionId, requestId);
    };
    const edge = createEdge({ keys: h.ctx.config.keys, skewSeconds: 5, storage: h.ctx.storage, cacheMs, now: () => h.ctx.clock.now().getTime(), checkSession: slow });
    return { app: edge.app, calls: () => calls };
  }
  async function measure(cacheMs: number, url: string, key: string) {
    const edge = edgeWith(cacheMs);
    const times: number[] = [];
    for (let i = 0; i < REQUESTS; i += 1) {
      const start = performance.now();
      expect((await request(edge.app).get(url).set('x-device-key', key)).status).toBe(200);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const at = (p: number) => Math.round(times[Math.min(times.length - 1, Math.floor(p * times.length))]!);
    return { requests: REQUESTS, introspections: edge.calls(), p50Ms: at(0.5), p95Ms: at(0.95), totalMs: Math.round(times.reduce((a, b) => a + b, 0)) };
  }

  it('cuts segment latency with a short positive cache, keeping revocation bounded', async () => {
    const log = recorder('incident-4-latency.log');
    const w = await watching();
    log.note(`reproduce: every session check takes an extra ${DELAY} ms`);
    const before = await measure(0, w.segment, w.key);
    log.note('before (edge session cache disabled)', before);
    const after = await measure(1000, w.segment, w.key);
    log.note('after (1000 ms positive cache with request coalescing)', after);
    expect(before.p50Ms).toBeGreaterThanOrEqual(DELAY - 10);
    expect(after.p50Ms).toBeLessThan(before.p50Ms / 3);
    expect(after.introspections).toBeLessThan(before.introspections / 3);

    const edge = edgeWith(1000);
    const get = () => request(edge.app).get(w.segment).set('x-device-key', w.key);
    expect((await get()).status).toBe(200);
    await w.sub.client.del(`/playback/sessions/${w.sessionId}`);
    h.advance(2);
    const revoked = await get();
    log.note('verified: a revoked session is refused once the cache window has passed', { status: revoked.status });
    expect(revoked.status).toBe(403);
    log.save();
  });

  it('fails closed within the timeout when the API stops answering', async () => {
    const log = recorder('incident-4-hung-api.log');
    const w = await watching();
    const hung = createServer(() => undefined).listen(0);
    await new Promise((r) => hung.once('listening', r));
    const edge = createEdge({
      keys: h.ctx.config.keys,
      skewSeconds: 5,
      storage: h.ctx.storage,
      cacheMs: 1000,
      now: () => h.ctx.clock.now().getTime(),
      checkSession: httpSessionCheck(`http://127.0.0.1:${(hung.address() as AddressInfo).port}`, h.ctx.config.edgeToken, 500),
    });
    const start = performance.now();
    const res = await request(edge.app).get(w.segment).set('x-device-key', w.key);
    const elapsed = Math.round(performance.now() - start);
    hung.closeAllConnections();
    hung.close();
    log.note('API accepts connections but never answers; timeout 500 ms', {
      status: res.status,
      code: res.body.error?.code,
      retryAfter: res.headers['retry-after'],
      elapsedMs: elapsed,
    });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('authorization_unavailable');
    expect(elapsed).toBeLessThan(2000);
    log.save();
  });
});

describe('incident 5: media storage outage', () => {
  it('degrades with clear 503s, publishes nothing, and recovers when storage returns', async () => {
    const log = recorder('incident-5-storage-outage.log');
    const w = await watching();
    await h.db.query("UPDATE processing_jobs SET status='cancelled' WHERE status IN ('queued','running')");
    const title = await h.title({ media: false });
    const asset = (await h.db.query("INSERT INTO media_assets(title_id,status) VALUES ($1,'uploaded') RETURNING id", [title.id])).rows[0].id as string;
    await h.db.query(
      "INSERT INTO source_uploads(id,asset_id,filename,size_bytes,sha256,chunk_size,total_chunks,status,storage_key,expires_at) VALUES (gen_random_uuid(),$1,'a.mp4',3,$2,3,1,'completed','uploads/outage/source',now())",
      [asset, 'a'.repeat(64)],
    );
    await h.db.query('INSERT INTO processing_jobs(asset_id,profile_version,run_after) VALUES ($1,1,$2)', [asset, h.ctx.clock.now()]);
    const lease = (await h.worker('/claim', { workerId: 'w1' })).body;
    await h.writeOutputs(lease.outputPrefix);

    const offline = `${h.root}-offline`;
    renameSync(h.root, offline);
    try {
      log.note('reproduce: the storage root disappears');
      const media = await h.media(w.segment, w.key);
      const apiReady = await h.api().get('/ready');
      const edgeReady = await request(h.edge.app).get('/ready');
      const done = await h.worker(`/${lease.jobId}/complete`, h.jobResult(lease.leaseToken));
      log.note('evidence', {
        segment: { status: media.status, code: media.body.error?.code, retryAfter: media.headers['retry-after'] },
        apiReady: { status: apiReady.status, checks: apiReady.body.checks },
        edgeReady: { status: edgeReady.status, checks: edgeReady.body.checks },
        completeJob: { status: done.status, code: done.body.error?.code },
      });
      expect(media.status).toBe(503);
      expect(media.body.error.code).toBe('storage_unavailable');
      expect(apiReady.status).toBe(503);
      expect(edgeReady.status).toBe(503);
      expect(done.status).toBe(503);
      const row = await h.db.query('SELECT status FROM media_assets WHERE id=$1', [asset]);
      expect(row.rows[0].status).toBe('processing');
    } finally {
      renameSync(offline, h.root);
    }

    log.note('fix: storage restored');
    expect((await h.media(w.segment, w.key)).status).toBe(200);
    expect((await h.api().get('/ready')).status).toBe(200);
    const done = await h.worker(`/${lease.jobId}/complete`, h.jobResult(lease.leaseToken));
    expect(done.body.status).toBe('succeeded');
    log.note('verified: playback, readiness and the interrupted job all recover', { job: done.body.status });
    log.save();
  });
});
