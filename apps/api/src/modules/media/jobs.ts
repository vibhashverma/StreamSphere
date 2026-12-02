/**
 * Processing job queue owned by the API. PostgreSQL FOR UPDATE SKIP LOCKED hands each
 * job to one worker under a time-limited lease. The lease token fences every later call,
 * so a worker that lost its lease (crash, pause, network split) cannot publish results.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Context } from '../../context';
import { many, one, tx, type Queryable } from '../../db/index';
import { AppError, conflict, notFound } from '../../http/errors';
import { revokeSessionsWithoutAccess } from '../entitlements/access';

export const outputPrefix = (assetId: string, profileVersion: number) => `media/${assetId}/pv${profileVersion}`;

/** Idempotent: one job per (asset, profile version), guaranteed by a unique index. */
export async function enqueueJob(db: Queryable, assetId: string, profileVersion: number, now: Date) {
  // run_after comes from the application clock, the same one claimJob compares against.
  const created = await one(
    db,
    'INSERT INTO processing_jobs(asset_id,profile_version,run_after) VALUES ($1,$2,$3) ON CONFLICT (asset_id,profile_version) DO NOTHING RETURNING id, status',
    [assetId, profileVersion, now],
  );
  if (created) return { jobId: created.id as string, status: created.status as string, created: true };
  const existing = await one(db, 'SELECT id, status FROM processing_jobs WHERE asset_id=$1 AND profile_version=$2', [assetId, profileVersion]);
  return { jobId: existing!.id as string, status: existing!.status as string, created: false };
}

/** A failed (re)processing attempt must not take down an asset that is already serving a good version. */
async function markAssetFailed(db: Queryable, assetId: string, reason: string) {
  await db.query("UPDATE media_assets SET status = CASE WHEN is_active THEN 'ready' ELSE 'failed' END, failure_reason=$2, updated_at=now() WHERE id=$1", [assetId, reason]);
}

export async function claimJob(ctx: Context, workerId: string) {
  return tx(ctx.db, async (client) => {
    for (;;) {
      const now = ctx.clock.now();
      const job = await one(
        client,
        `SELECT * FROM processing_jobs
         WHERE (status='queued' AND run_after <= $1) OR (status='running' AND lease_expires_at <= $1)
         ORDER BY run_after LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [now],
      );
      if (!job) return null;
      if (job.status === 'running') {
        await client.query("UPDATE job_attempts SET outcome='lease_expired', finished_at=$3, error='worker stopped sending heartbeats' WHERE job_id=$1 AND attempt=$2", [
          job.id,
          job.attempts,
          now,
        ]);
        ctx.metrics.inc('job_lease_expired_total');
        if (job.attempts >= job.max_attempts) {
          await client.query(
            "UPDATE processing_jobs SET status='dead', lease_token=NULL, lease_expires_at=NULL, last_error='lease expired on final attempt', updated_at=$2 WHERE id=$1",
            [job.id, now],
          );
          await markAssetFailed(client, job.asset_id, 'processing did not finish');
          continue;
        }
      }
      const lease = randomUUID();
      const attempt = job.attempts + 1;
      await client.query("UPDATE processing_jobs SET status='running', attempts=$2, lease_token=$3, lease_owner=$4, lease_expires_at=$5, updated_at=$6 WHERE id=$1", [
        job.id,
        attempt,
        lease,
        workerId,
        new Date(now.getTime() + ctx.config.leaseSeconds * 1000),
        now,
      ]);
      await client.query('INSERT INTO job_attempts(job_id,attempt,worker,started_at) VALUES ($1,$2,$3,$4)', [job.id, attempt, workerId, now]);
      await client.query("UPDATE media_assets SET status = CASE WHEN is_active THEN status ELSE 'processing' END, updated_at=$2 WHERE id=$1", [job.asset_id, now]);
      const upload = await one(client, 'SELECT storage_key, sha256, size_bytes FROM source_uploads WHERE asset_id=$1', [job.asset_id]);
      return {
        jobId: job.id,
        assetId: job.asset_id,
        profileVersion: job.profile_version,
        attempt,
        leaseToken: lease,
        leaseSeconds: ctx.config.leaseSeconds,
        sourceKey: upload!.storage_key,
        sourceSha256: upload!.sha256,
        sourceSizeBytes: upload!.size_bytes,
        outputPrefix: outputPrefix(job.asset_id, job.profile_version),
      };
    }
  });
}

const leaseLost = () => conflict('lease_lost', 'The job lease is no longer held by this worker');

export async function heartbeatJob(ctx: Context, jobId: string, leaseToken: string) {
  const updated = await ctx.db.query("UPDATE processing_jobs SET lease_expires_at=$3, updated_at=$4 WHERE id=$1 AND lease_token=$2 AND status='running'", [
    jobId,
    leaseToken,
    new Date(ctx.clock.now().getTime() + ctx.config.leaseSeconds * 1000),
    ctx.clock.now(),
  ]);
  if (!updated.rowCount) throw leaseLost();
  return { leaseSeconds: ctx.config.leaseSeconds };
}

export const resultSchema = z.object({
  leaseToken: z.uuid(),
  transcoder: z.enum(['ffmpeg', 'mock']),
  metadata: z.object({
    durationMs: z.number().int().positive(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    videoCodec: z.string().max(40),
    audioCodec: z.string().max(40).nullable(),
  }),
  renditions: z
    .array(
      z.object({
        name: z.string().regex(/^[0-9]{3,4}p$/),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        bitrateKbps: z.number().int().positive(),
        segmentCount: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(8),
  thumbnailCount: z.number().int().min(1).max(20),
  log: z.string().max(8000).default(''),
});

export async function completeJob(ctx: Context, jobId: string, result: z.infer<typeof resultSchema>) {
  const current = await one(ctx.db, 'SELECT * FROM processing_jobs WHERE id=$1', [jobId]);
  if (!current) throw notFound('Job');
  if (current.status === 'succeeded' && current.completed_lease === result.leaseToken) {
    return { status: 'succeeded', duplicate: true };
  }
  if (current.status !== 'running' || current.lease_token !== result.leaseToken) throw leaseLost();

  // The API does not take the worker's word for it: the promoted outputs must exist.
  const prefix = outputPrefix(current.asset_id, current.profile_version);
  const required = [`${prefix}/manifest.json`, `${prefix}/master.m3u8`];
  for (const r of result.renditions) required.push(`${prefix}/${r.name}/index.m3u8`);
  for (let i = 0; i < result.thumbnailCount; i += 1) required.push(`${prefix}/thumbs/thumb_${i}.jpg`);
  for (const key of required) {
    const object = await ctx.storage.open(key);
    if (!object) throw new AppError(422, 'outputs_missing', 'Processing outputs are incomplete in storage', { key });
    object.stream.destroy();
  }

  return tx(ctx.db, async (client) => {
    const job = await one(client, 'SELECT * FROM processing_jobs WHERE id=$1 FOR UPDATE', [jobId]);
    if (job!.status === 'succeeded' && job!.completed_lease === result.leaseToken) return { status: 'succeeded', duplicate: true };
    if (job!.status !== 'running' || job!.lease_token !== result.leaseToken) throw leaseLost();
    const now = ctx.clock.now();
    const { assetId, version } = { assetId: job!.asset_id, version: job!.profile_version };
    await client.query('DELETE FROM renditions WHERE asset_id=$1 AND profile_version=$2', [assetId, version]);
    await client.query('DELETE FROM thumbnails WHERE asset_id=$1 AND profile_version=$2', [assetId, version]);
    for (const r of result.renditions) {
      await client.query('INSERT INTO renditions(asset_id,profile_version,name,width,height,bitrate_kbps,playlist_key,segment_count) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [
        assetId,
        version,
        r.name,
        r.width,
        r.height,
        r.bitrateKbps,
        `${prefix}/${r.name}/index.m3u8`,
        r.segmentCount,
      ]);
    }
    for (let i = 0; i < result.thumbnailCount; i += 1) {
      await client.query('INSERT INTO thumbnails(asset_id,profile_version,idx,storage_key) VALUES ($1,$2,$3,$4)', [assetId, version, i, `${prefix}/thumbs/thumb_${i}.jpg`]);
    }
    const asset = await one(client, 'SELECT title_id FROM media_assets WHERE id=$1 FOR UPDATE', [assetId]);
    await client.query('UPDATE media_assets SET is_active=false WHERE title_id=$1 AND id<>$2', [asset!.title_id, assetId]);
    await client.query(
      `UPDATE media_assets SET status='ready', is_active=true, profile_version=$2, duration_ms=$3, width=$4, height=$5,
         video_codec=$6, audio_codec=$7, output_prefix=$8, transcoder=$9, failure_reason=NULL, updated_at=$10 WHERE id=$1`,
      [
        assetId,
        version,
        result.metadata.durationMs,
        result.metadata.width,
        result.metadata.height,
        result.metadata.videoCodec,
        result.metadata.audioCodec,
        prefix,
        result.transcoder,
        now,
      ],
    );
    await client.query("UPDATE processing_jobs SET status='succeeded', completed_lease=$2, lease_token=NULL, lease_expires_at=NULL, last_error=NULL, updated_at=$3 WHERE id=$1", [
      jobId,
      result.leaseToken,
      now,
    ]);
    await client.query("UPDATE job_attempts SET outcome='succeeded', finished_at=$3, log=$4 WHERE job_id=$1 AND attempt=$2", [jobId, job!.attempts, now, result.log]);
    await revokeSessionsWithoutAccess(ctx, client, { titleId: asset!.title_id });
    ctx.metrics.inc('jobs_succeeded_total');
    return { status: 'succeeded', duplicate: false };
  });
}

export async function failJob(ctx: Context, jobId: string, input: { leaseToken: string; error: string; retryable: boolean; log?: string }) {
  return tx(ctx.db, async (client) => {
    const job = await one(client, 'SELECT * FROM processing_jobs WHERE id=$1 FOR UPDATE', [jobId]);
    if (!job) throw notFound('Job');
    if (job.status !== 'running' || job.lease_token !== input.leaseToken) throw leaseLost();
    const now = ctx.clock.now();
    const status = !input.retryable ? 'failed' : job.attempts >= job.max_attempts ? 'dead' : 'queued';
    const delay = ctx.config.jobBackoffSeconds * 2 ** (job.attempts - 1);
    await client.query('UPDATE processing_jobs SET status=$2, lease_token=NULL, lease_expires_at=NULL, last_error=$3, run_after=$4, updated_at=$5 WHERE id=$1', [
      jobId,
      status,
      input.error,
      new Date(now.getTime() + delay * 1000),
      now,
    ]);
    await client.query("UPDATE job_attempts SET outcome='failed', finished_at=$3, error=$4, log=$5 WHERE job_id=$1 AND attempt=$2", [
      jobId,
      job.attempts,
      now,
      input.error,
      input.log ?? null,
    ]);
    if (status !== 'queued') await markAssetFailed(client, job.asset_id, input.error);
    ctx.metrics.inc(`jobs_failed_total{result="${status}"}`);
    return { status, retryInSeconds: status === 'queued' ? delay : null };
  });
}

/** Controlled recovery path for failed, dead or cancelled jobs. */
export async function retryJob(ctx: Context, db: Queryable, jobId: string) {
  const updated = await one(
    db,
    // Attempt numbers keep increasing so the history is preserved; the retry grants a fresh budget.
    "UPDATE processing_jobs SET status='queued', max_attempts=attempts+4, run_after=$2, last_error=NULL, updated_at=$2 WHERE id=$1 AND status IN ('failed','dead','cancelled') RETURNING asset_id",
    [jobId, ctx.clock.now()],
  );
  if (!updated) throw conflict('invalid_state_transition', 'Only failed, dead or cancelled jobs can be retried');
  await db.query("UPDATE media_assets SET status = CASE WHEN is_active THEN 'ready' ELSE 'uploaded' END, failure_reason=NULL WHERE id=$1", [updated.asset_id]);
  return many(db, 'SELECT id, status FROM processing_jobs WHERE id=$1', [jobId]).then((r) => r[0]);
}

export async function cancelJob(ctx: Context, db: Queryable, jobId: string) {
  const updated = await one(
    db,
    "UPDATE processing_jobs SET status='cancelled', lease_token=NULL, lease_expires_at=NULL, updated_at=$2 WHERE id=$1 AND status IN ('queued','running') RETURNING asset_id, attempts",
    [jobId, ctx.clock.now()],
  );
  if (!updated) throw conflict('invalid_state_transition', 'Only queued or running jobs can be cancelled');
  await db.query("UPDATE job_attempts SET outcome='cancelled', finished_at=$3 WHERE job_id=$1 AND attempt=$2 AND outcome IS NULL", [jobId, updated.attempts, ctx.clock.now()]);
  await markAssetFailed(db, updated.asset_id, 'processing was cancelled');
  return { id: jobId, status: 'cancelled' };
}
