import { sha256 } from '@streamsphere/shared/server';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, type Harness } from './helpers';

let h: Harness;
let ops: Awaited<ReturnType<Harness['login']>>;
beforeAll(async () => {
  h = await harness();
  ops = await h.login((await h.user(['media_ops'])).email);
});
afterAll(() => h.close());

const CHUNK = 65536;
async function startUpload(data: Buffer, declared = sha256(data)) {
  const title = await h.title({ media: false });
  const res = await ops.post('/media/uploads', { titleId: title.id, filename: 'clip.mp4', sizeBytes: data.length, sha256: declared, chunkSize: CHUNK });
  expect(res.status).toBe(201);
  return { ...res.body, title } as { uploadId: string; assetId: string; totalChunks: number; title: { id: string } };
}
const sendChunk = (uploadId: string, index: number, data: Buffer, digest = sha256(data)) =>
  h.api().put(`/api/v1/media/uploads/${uploadId}/chunks/${index}`).set(ops.auth).set('content-type', 'application/octet-stream').set('x-chunk-sha256', digest).send(data);
const complete = (uploadId: string) => ops.post(`/media/uploads/${uploadId}/complete`);
/** Isolates tests: retires any job left queued or leased by an earlier one. */
const drain = () => h.db.query("UPDATE processing_jobs SET status='cancelled', lease_token=NULL, lease_expires_at=NULL WHERE status IN ('queued','running')");

describe('upload', () => {
  const data = randomBytes(CHUNK * 2 + 100);

  it('resumes, rejects corrupt chunks and creates exactly one job under concurrent completion', async () => {
    const u = await startUpload(data);
    expect((await sendChunk(u.uploadId, 0, data.subarray(0, CHUNK))).status).toBe(200);
    expect((await complete(u.uploadId)).body.error).toMatchObject({ code: 'upload_incomplete', details: { missing: [1, 2] } });
    expect((await sendChunk(u.uploadId, 1, data.subarray(CHUNK, CHUNK * 2), 'f'.repeat(64))).body.error.code).toBe('chunk_checksum_mismatch');
    expect((await sendChunk(u.uploadId, 0, data.subarray(0, CHUNK))).body.duplicate).toBe(true);
    expect((await sendChunk(u.uploadId, 0, randomBytes(CHUNK))).body.error.code).toBe('chunk_conflict');
    expect((await ops.get(`/media/uploads/${u.uploadId}`)).body.receivedChunks).toEqual([0]);
    await sendChunk(u.uploadId, 1, data.subarray(CHUNK, CHUNK * 2));
    await sendChunk(u.uploadId, 2, data.subarray(CHUNK * 2));
    const results = await Promise.all([complete(u.uploadId), complete(u.uploadId), complete(u.uploadId)]);
    expect(results.some((r) => r.status === 200)).toBe(true);
    const jobs = await h.db.query('SELECT count(*)::int AS n FROM processing_jobs WHERE asset_id=$1', [u.assetId]);
    expect(jobs.rows[0].n).toBe(1);
    await drain();
  });

  it('fails an upload whose content does not match the declared checksum', async () => {
    const u = await startUpload(data, 'a'.repeat(64));
    for (let i = 0; i < 3; i += 1) await sendChunk(u.uploadId, i, data.subarray(i * CHUNK, (i + 1) * CHUNK));
    expect((await complete(u.uploadId)).body.error.code).toBe('checksum_mismatch');
    expect((await ops.get(`/media/assets/${u.assetId}`)).body.status).toBe('failed');
    expect((await complete(u.uploadId)).body.error.code).toBe('upload_closed');
  });

  it('validates file names, sizes and roles', async () => {
    const title = await h.title({ media: false });
    const base = { titleId: title.id, sizeBytes: 10, sha256: 'a'.repeat(64) };
    expect((await ops.post('/media/uploads', { ...base, filename: '../evil.exe' })).status).toBe(400);
    expect((await ops.post('/media/uploads', { ...base, filename: 'ok.mp4', sizeBytes: 10 ** 12 })).status).toBe(400);
    const viewer = await h.login((await h.user()).email);
    expect((await viewer.post('/media/uploads', { ...base, filename: 'ok.mp4' })).status).toBe(403);
  });
});

describe('processing jobs are retry-safe', () => {
  async function queued() {
    await drain();
    const u = await startUpload(Buffer.from('tiny'));
    await sendChunk(u.uploadId, 0, Buffer.from('tiny'));
    const done = await complete(u.uploadId);
    return { ...u, jobId: done.body.jobId as string };
  }
  const claim = () => h.worker('/claim', { workerId: 'w1' });

  it('does not create a second job for the same asset and profile', async () => {
    const q = await queued();
    const again = await ops.post(`/media/assets/${q.assetId}/jobs`, { profileVersion: 1 });
    expect(again.body).toMatchObject({ jobId: q.jobId, created: false });
  });

  it('can claim a new job at once even when the application clock is behind the database clock', async () => {
    h.advance(-60);
    try {
      const q = await queued();
      expect((await claim()).body.jobId).toBe(q.jobId);
    } finally {
      h.advance(60);
    }
  });

  it('gives one job to only one of many concurrent workers', async () => {
    await queued();
    const claims = await Promise.all(Array.from({ length: 5 }, claim));
    expect(claims.filter((c) => c.status === 200)).toHaveLength(1);
  });

  it('fences a crashed worker: after lease expiry only the new holder can publish', async () => {
    const q = await queued();
    const first = (await claim()).body;
    h.advance(61);
    const second = (await claim()).body;
    expect(second).toMatchObject({ jobId: q.jobId, attempt: 2 });
    await h.writeOutputs(second.outputPrefix);
    expect((await h.worker(`/${q.jobId}/complete`, h.jobResult(first.leaseToken))).body.error.code).toBe('lease_lost');
    expect((await h.worker(`/${q.jobId}/heartbeat`, { leaseToken: first.leaseToken })).status).toBe(409);
    expect((await h.worker(`/${q.jobId}/complete`, h.jobResult(second.leaseToken))).body.duplicate).toBe(false);
    // The response was lost and the worker repeats the call: no further effect.
    expect((await h.worker(`/${q.jobId}/complete`, h.jobResult(second.leaseToken))).body.duplicate).toBe(true);
    const renditions = await h.db.query('SELECT count(*)::int AS n FROM renditions WHERE asset_id=$1', [q.assetId]);
    expect(renditions.rows[0].n).toBe(1);
  });

  it('refuses to publish when outputs are missing from storage', async () => {
    const q = await queued();
    const lease = (await claim()).body;
    const res = await h.worker(`/${q.jobId}/complete`, h.jobResult(lease.leaseToken));
    expect(res.body.error.code).toBe('outputs_missing');
    expect((await ops.get(`/media/assets/${q.assetId}`)).body.status).toBe('processing');
    const editor = await h.login((await h.user(['content_editor'])).email);
    expect((await editor.post(`/editor/titles/${q.title.id}/publish`)).body.error.code).toBe('publish_blocked');
  });

  it('backs off, dead-letters after the last attempt and recovers through an audited retry', async () => {
    const q = await queued();
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const lease = (await claim()).body;
      expect(lease.attempt).toBe(attempt);
      const failed = await h.worker(`/${q.jobId}/fail`, { leaseToken: lease.leaseToken, error: 'storage write failed', retryable: true });
      expect(failed.body.status).toBe(attempt < 4 ? 'queued' : 'dead');
      if (attempt < 4) {
        expect((await claim()).status).toBe(204); // backing off
        h.advance(failed.body.retryInSeconds + 1);
      }
    }
    expect((await ops.post(`/media/jobs/${q.jobId}/retry`)).status).toBe(200);
    expect((await claim()).body.attempt).toBe(5);
    expect((await ops.get(`/media/jobs/${q.jobId}`)).body.history).toHaveLength(5);
  });

  it('cancels a running job and takes the lease away', async () => {
    const q = await queued();
    const lease = (await claim()).body;
    await ops.post(`/media/jobs/${q.jobId}/cancel`);
    expect((await h.worker(`/${q.jobId}/heartbeat`, { leaseToken: lease.leaseToken })).body.error.code).toBe('lease_lost');
    expect((await ops.post(`/media/jobs/${q.jobId}/cancel`)).body.error.code).toBe('invalid_state_transition');
    expect((await ops.post(`/media/jobs/${randomUUID()}/retry`)).status).toBe(409);
  });
});
