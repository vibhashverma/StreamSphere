import { sha256 } from '@streamsphere/shared/server';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { many, one, tx } from '../../db/index';
import { AppError, conflict, invalid, notFound } from '../../http/errors';
import { route } from '../../http/types';
import { page, pageQuery, uuid } from '../../http/validate';
import { audit } from '../../services/audit';
import { signedThumbnails } from '../catalog/thumbnails';
import { cancelJob, claimJob, completeJob, enqueueJob, failJob, heartbeatJob, resultSchema, retryJob } from './jobs';

export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const MIN_CHUNK = 64 * 1024;
const MAX_CHUNK = 8 * 1024 * 1024;
const chunkKey = (uploadId: string, index: number) => `uploads/${uploadId}/chunk_${index}`;
const hex64 = z.string().regex(/^[0-9a-f]{64}$/, 'lowercase hex SHA-256');

export const mediaRoutes = [
  route({
    method: 'post',
    path: '/media/uploads',
    tag: 'Upload',
    summary: 'Create a media asset and a resumable chunked upload for it',
    auth: 'user',
    permission: 'media:operate',
    idempotency: 'key',
    status: 201,
    body: z.object({
      titleId: uuid,
      filename: z.string().regex(/^[^\\/\0]{1,180}\.(mp4|mov|mkv|webm)$/i, 'a .mp4, .mov, .mkv or .webm file name'),
      sizeBytes: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
      sha256: hex64,
      chunkSize: z
        .number()
        .int()
        .min(MIN_CHUNK)
        .max(MAX_CHUNK)
        .default(4 * 1024 * 1024),
    }),
    handler: async ({ ctx, user, body, requestId }) =>
      tx(ctx.db, async (client) => {
        const title = await one(client, 'SELECT kind FROM titles WHERE id=$1', [body.titleId]);
        if (!title) throw notFound('Title');
        if (title.kind === 'series') throw invalid('Upload media to an episode, not to a series');
        const asset = await one(client, 'INSERT INTO media_assets(title_id,created_by) VALUES ($1,$2) RETURNING id', [body.titleId, user.id]);
        const uploadId = randomUUID();
        const totalChunks = Math.ceil(body.sizeBytes / body.chunkSize);
        await client.query(
          `INSERT INTO source_uploads(id,asset_id,filename,size_bytes,sha256,chunk_size,total_chunks,storage_key,expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            uploadId,
            asset!.id,
            body.filename,
            body.sizeBytes,
            body.sha256,
            body.chunkSize,
            totalChunks,
            `uploads/${uploadId}/source`,
            new Date(ctx.clock.now().getTime() + 86400_000),
          ],
        );
        await audit(client, { actor: user, action: 'media.upload_created', entityType: 'asset', entityId: asset!.id, requestId });
        return { assetId: asset!.id, uploadId, chunkSize: body.chunkSize, totalChunks };
      }),
  }),
  route({
    method: 'get',
    path: '/media/uploads/:uploadId',
    tag: 'Upload',
    summary: 'Upload state and received chunk indexes, used to resume',
    auth: 'user',
    permission: 'media:operate',
    handler: async ({ ctx, params }) => {
      const upload = await one(
        ctx.db,
        'SELECT id, asset_id AS "assetId", filename, size_bytes AS "sizeBytes", chunk_size AS "chunkSize", total_chunks AS "totalChunks", status FROM source_uploads WHERE id=$1',
        [params.uploadId],
      );
      if (!upload) throw notFound('Upload');
      const chunks = await many(ctx.db, 'SELECT idx FROM upload_chunks WHERE upload_id=$1 ORDER BY idx', [params.uploadId]);
      return { ...upload, receivedChunks: chunks.map((c) => c.idx) };
    },
  }),
  route({
    method: 'put',
    path: '/media/uploads/:uploadId/chunks/:index',
    tag: 'Upload',
    summary: 'Send one chunk (raw body) with its SHA-256 in x-chunk-sha256; re-sending the same chunk is harmless',
    auth: 'user',
    permission: 'media:operate',
    binary: true,
    errors: ['chunk_checksum_mismatch', 'chunk_conflict', 'upload_closed'],
    handler: async ({ ctx, req, params, body }) => {
      const data = body as unknown as Buffer;
      const index = Number(params.index);
      const upload = await one(ctx.db, 'SELECT * FROM source_uploads WHERE id=$1', [params.uploadId]);
      if (!upload) throw notFound('Upload');
      if (upload.status !== 'pending' || upload.expires_at <= ctx.clock.now()) throw conflict('upload_closed', 'This upload is no longer accepting data');
      if (!Number.isInteger(index) || index < 0 || index >= upload.total_chunks) throw invalid('Chunk index is out of range');
      const expected = index === upload.total_chunks - 1 ? upload.size_bytes - index * upload.chunk_size : upload.chunk_size;
      if (!Buffer.isBuffer(data) || data.length !== expected) throw invalid(`Chunk ${index} must be ${expected} bytes`);
      const digest = sha256(data);
      if (req.get('x-chunk-sha256') !== digest) throw new AppError(422, 'chunk_checksum_mismatch', 'The chunk was corrupted in transit. Send it again');
      const existing = await one(ctx.db, 'SELECT sha256 FROM upload_chunks WHERE upload_id=$1 AND idx=$2', [upload.id, index]);
      if (existing && existing.sha256 !== digest) throw conflict('chunk_conflict', 'A different chunk was already stored at this index');
      if (!existing) {
        await ctx.storage.put(chunkKey(upload.id, index), data);
        await ctx.db.query('INSERT INTO upload_chunks(upload_id,idx,size_bytes,sha256) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [upload.id, index, data.length, digest]);
      }
      return { index, stored: true, duplicate: Boolean(existing) };
    },
  }),
  route({
    method: 'post',
    path: '/media/uploads/:uploadId/complete',
    tag: 'Upload',
    summary: 'Verify size and checksum, store the source and enqueue exactly one processing job',
    auth: 'user',
    permission: 'media:operate',
    idempotency: 'key',
    errors: ['upload_incomplete', 'checksum_mismatch', 'upload_closed'],
    handler: async ({ ctx, user, params, requestId }) => {
      const upload = await one(ctx.db, 'SELECT * FROM source_uploads WHERE id=$1', [params.uploadId]);
      if (!upload) throw notFound('Upload');
      if (upload.status === 'completed') {
        const job = await enqueueJob(ctx.db, upload.asset_id, 1, ctx.clock.now());
        return { assetId: upload.asset_id, jobId: job.jobId, status: job.status };
      }
      if (upload.status !== 'pending') throw conflict('upload_closed', 'This upload failed. Start a new one');
      const received = await many(ctx.db, 'SELECT idx FROM upload_chunks WHERE upload_id=$1', [upload.id]);
      if (received.length !== upload.total_chunks) {
        const have = new Set(received.map((r) => r.idx));
        const missing = Array.from({ length: upload.total_chunks }, (_, i) => i).filter((i) => !have.has(i));
        throw conflict('upload_incomplete', 'Some chunks are missing', { missing });
      }
      const parts: Buffer[] = [];
      const hash = createHash('sha256');
      for (let i = 0; i < upload.total_chunks; i += 1) {
        const part = await ctx.storage.get(chunkKey(upload.id, i));
        if (!part) throw conflict('upload_incomplete', 'A stored chunk is missing', { missing: [i] });
        hash.update(part);
        parts.push(part);
      }
      const whole = Buffer.concat(parts);
      if (whole.length !== upload.size_bytes || hash.digest('hex') !== upload.sha256) {
        await ctx.db.query("UPDATE source_uploads SET status='failed' WHERE id=$1", [upload.id]);
        await ctx.db.query("UPDATE media_assets SET status='failed', failure_reason='checksum mismatch' WHERE id=$1", [upload.asset_id]);
        throw new AppError(422, 'checksum_mismatch', 'The uploaded file does not match its declared checksum');
      }
      await ctx.storage.put(upload.storage_key, whole);
      const job = await tx(ctx.db, async (client) => {
        await client.query("UPDATE source_uploads SET status='completed' WHERE id=$1", [upload.id]);
        await client.query("UPDATE media_assets SET status='uploaded', updated_at=now() WHERE id=$1 AND status='uploading'", [upload.asset_id]);
        await audit(client, { actor: user, action: 'media.upload_completed', entityType: 'asset', entityId: upload.asset_id, requestId });
        return enqueueJob(client, upload.asset_id, 1, ctx.clock.now());
      });
      await Promise.all(parts.map((_, i) => ctx.storage.remove(chunkKey(upload.id, i)).catch(() => undefined)));
      return { assetId: upload.asset_id, jobId: job.jobId, status: job.status };
    },
  }),
  route({
    method: 'get',
    path: '/media/assets',
    tag: 'Media assets',
    summary: 'Assets with processing status',
    auth: 'user',
    permission: 'media:operate',
    query: pageQuery.extend({ status: z.enum(['uploading', 'uploaded', 'processing', 'ready', 'failed']).optional() }),
    handler: async ({ ctx, query }) => {
      const rows = await many(
        ctx.db,
        `SELECT a.id, a.title_id AS "titleId", m.name AS title, a.status, a.is_active AS "isActive", a.profile_version AS "profileVersion",
                a.duration_ms AS "durationMs", a.width, a.height, a.transcoder, a.failure_reason AS "failureReason", a.created_at AS "createdAt",
                count(*) OVER()::int AS total
         FROM media_assets a JOIN titles t ON t.id=a.title_id JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version
         WHERE ($3::text IS NULL OR a.status=$3) ORDER BY a.created_at DESC LIMIT $1 OFFSET $2`,
        [query.limit, query.offset, query.status ?? null],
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
    path: '/media/assets/:assetId',
    tag: 'Media assets',
    summary: 'Asset detail with renditions, thumbnails and jobs',
    auth: 'user',
    permission: 'media:operate',
    handler: async ({ ctx, params }) => {
      const asset = await one(
        ctx.db,
        'SELECT id, title_id AS "titleId", status, is_active AS "isActive", profile_version AS "profileVersion", duration_ms AS "durationMs", width, height, video_codec AS "videoCodec", audio_codec AS "audioCodec", transcoder, failure_reason AS "failureReason", output_prefix FROM media_assets WHERE id=$1',
        [params.assetId],
      );
      if (!asset) throw notFound('Asset');
      const { output_prefix: prefix, ...view } = asset;
      return {
        ...view,
        renditions: await many(
          ctx.db,
          'SELECT name, width, height, bitrate_kbps AS "bitrateKbps", segment_count AS "segmentCount", profile_version AS "profileVersion" FROM renditions WHERE asset_id=$1 ORDER BY profile_version DESC, height',
          [asset.id],
        ),
        thumbnails: prefix
          ? await signedThumbnails(
              ctx,
              prefix,
              (await one(ctx.db, 'SELECT count(*)::int AS n FROM thumbnails WHERE asset_id=$1 AND profile_version=$2', [asset.id, asset.profileVersion]))!.n,
            )
          : [],
        jobs: await many(
          ctx.db,
          'SELECT id, status, profile_version AS "profileVersion", attempts, last_error AS "lastError" FROM processing_jobs WHERE asset_id=$1 ORDER BY profile_version DESC',
          [asset.id],
        ),
      };
    },
  }),
  route({
    method: 'post',
    path: '/media/assets/:assetId/jobs',
    tag: 'Processing',
    summary: 'Reprocess with a rendition profile version; a duplicate request returns the existing job',
    auth: 'user',
    permission: 'media:operate',
    idempotency: 'key',
    body: z.object({ profileVersion: z.number().int().min(1).max(2) }),
    handler: async ({ ctx, user, params, body, requestId }) => {
      const upload = await one(ctx.db, "SELECT 1 FROM source_uploads WHERE asset_id=$1 AND status='completed'", [params.assetId]);
      if (!upload) throw conflict('processing_not_ready', 'The asset has no completed source upload');
      const job = await enqueueJob(ctx.db, params.assetId!, body.profileVersion, ctx.clock.now());
      if (job.created) await audit(ctx.db, { actor: user, action: 'media.job_created', entityType: 'job', entityId: job.jobId, requestId });
      return job;
    },
  }),
  route({
    method: 'get',
    path: '/media/jobs',
    tag: 'Processing',
    summary: 'Processing jobs',
    auth: 'user',
    permission: 'media:operate',
    query: pageQuery.extend({ status: z.enum(['queued', 'running', 'succeeded', 'failed', 'dead', 'cancelled']).optional() }),
    handler: async ({ ctx, query }) => {
      const rows = await many(
        ctx.db,
        `SELECT j.id, j.asset_id AS "assetId", m.name AS title, j.status, j.profile_version AS "profileVersion", j.attempts,
                j.max_attempts AS "maxAttempts", j.last_error AS "lastError", j.lease_owner AS worker, j.updated_at AS "updatedAt", count(*) OVER()::int AS total
         FROM processing_jobs j JOIN media_assets a ON a.id=j.asset_id JOIN titles t ON t.id=a.title_id
         JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version
         WHERE ($3::text IS NULL OR j.status=$3) ORDER BY j.updated_at DESC LIMIT $1 OFFSET $2`,
        [query.limit, query.offset, query.status ?? null],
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
    path: '/media/jobs/:jobId',
    tag: 'Processing',
    summary: 'Job with its attempt history and logs',
    auth: 'user',
    permission: 'media:operate',
    handler: async ({ ctx, params }) => {
      const job = await one(
        ctx.db,
        'SELECT id, asset_id AS "assetId", status, profile_version AS "profileVersion", attempts, max_attempts AS "maxAttempts", last_error AS "lastError", run_after AS "runAfter" FROM processing_jobs WHERE id=$1',
        [params.jobId],
      );
      if (!job) throw notFound('Job');
      return {
        ...job,
        history: await many(
          ctx.db,
          'SELECT attempt, worker, outcome, error, log, started_at AS "startedAt", finished_at AS "finishedAt" FROM job_attempts WHERE job_id=$1 ORDER BY attempt',
          [job.id],
        ),
      };
    },
  }),
  route({
    method: 'post',
    path: '/media/jobs/:jobId/retry',
    tag: 'Processing',
    summary: 'Re-queue a failed, dead or cancelled job',
    auth: 'user',
    permission: 'media:operate',
    errors: ['invalid_state_transition'],
    handler: ({ ctx, user, params, requestId }) =>
      tx(ctx.db, async (client) => {
        const job = await retryJob(ctx, client, params.jobId!);
        await audit(client, { actor: user, action: 'media.job_retried', entityType: 'job', entityId: params.jobId!, requestId });
        return job;
      }),
  }),
  route({
    method: 'post',
    path: '/media/jobs/:jobId/cancel',
    tag: 'Processing',
    summary: 'Cancel a queued or running job; the worker loses its lease',
    auth: 'user',
    permission: 'media:operate',
    errors: ['invalid_state_transition'],
    handler: ({ ctx, user, params, requestId }) =>
      tx(ctx.db, async (client) => {
        const job = await cancelJob(ctx, client, params.jobId!);
        await audit(client, { actor: user, action: 'media.job_cancelled', entityType: 'job', entityId: params.jobId!, requestId });
        return job;
      }),
  }),
  route({
    method: 'get',
    path: '/media/upload-targets',
    tag: 'Upload',
    summary: 'Titles that media can be uploaded to (names and states only)',
    auth: 'user',
    permission: 'media:operate',
    handler: async ({ ctx }) => ({
      data: await many(
        ctx.db,
        "SELECT t.id, m.name, t.status FROM titles t JOIN metadata_versions m ON m.title_id=t.id AND m.version=t.current_version WHERE t.kind <> 'series' ORDER BY t.created_at DESC LIMIT 200",
      ),
    }),
  }),
  route({
    method: 'get',
    path: '/media/storage-health',
    tag: 'Media assets',
    summary: 'Object storage reachability and queue depth',
    auth: 'user',
    permission: 'media:operate',
    handler: async ({ ctx }) => ({
      driver: ctx.storage.driver,
      healthy: await ctx.storage.healthy(),
      queue: await many(ctx.db, 'SELECT status, count(*)::int AS count FROM processing_jobs GROUP BY status ORDER BY status'),
    }),
  }),
  route({
    method: 'post',
    path: '/internal/jobs/claim',
    tag: 'Internal (service to service)',
    summary: 'Worker: lease the next runnable job (204 when there is none)',
    auth: 'worker',
    body: z.object({ workerId: z.string().min(1).max(80) }),
    handler: ({ ctx, body }) => claimJob(ctx, body.workerId),
  }),
  route({
    method: 'post',
    path: '/internal/jobs/:jobId/heartbeat',
    tag: 'Internal (service to service)',
    summary: 'Worker: extend the lease',
    auth: 'worker',
    body: z.object({ leaseToken: uuid }),
    errors: ['lease_lost'],
    handler: ({ ctx, params, body }) => heartbeatJob(ctx, params.jobId!, body.leaseToken),
  }),
  route({
    method: 'post',
    path: '/internal/jobs/:jobId/complete',
    tag: 'Internal (service to service)',
    summary: 'Worker: publish verified outputs; repeating the call has no extra effect',
    auth: 'worker',
    body: resultSchema,
    errors: ['lease_lost', 'outputs_missing'],
    handler: ({ ctx, params, body }) => completeJob(ctx, params.jobId!, body),
  }),
  route({
    method: 'post',
    path: '/internal/jobs/:jobId/fail',
    tag: 'Internal (service to service)',
    summary: 'Worker: report a failure; retryable failures back off, then dead-letter',
    auth: 'worker',
    body: z.object({ leaseToken: uuid, error: z.string().min(1).max(500), retryable: z.boolean(), log: z.string().max(8000).optional() }),
    errors: ['lease_lost'],
    handler: ({ ctx, params, body }) => failJob(ctx, params.jobId!, body),
  }),
];
