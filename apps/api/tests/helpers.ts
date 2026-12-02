/** Test harness: real PostgreSQL, real HTTP server, real edge verifier, controllable clock. */
import { createLogger, createMetrics, FsStorage, loadDotEnv, parseKeyRing, sha256 } from '@streamsphere/shared/server';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createEdge, httpSessionCheck } from '../../edge/src/app';
import { createApp } from '../src/app';
import type { Config } from '../src/config';
import type { Context } from '../src/context';
import { createPool, one } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import { hashPassword } from '../src/modules/auth/tokens';
import { MemoryCache } from '../src/services/cache';

loadDotEnv();
export const PASSWORD = 'Correct-Horse-9-Battery';
const secret = (c: string) => c.repeat(40);

export async function harness(overrides: Partial<Config> = {}) {
  const base = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL!);
  if (!process.env.TEST_DATABASE_URL) base.pathname = `${base.pathname}_test`;
  const db = createPool(base.toString());
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate(db);

  const root = mkdtempSync(join(tmpdir(), 'ss-storage-'));
  let offset = 0;
  const clock = { now: () => new Date(Date.now() + offset) };
  const config: Config = {
    databaseUrl: base.toString(),
    port: 0,
    apiUrl: '',
    recoUrl: 'http://127.0.0.1:1',
    webOrigin: 'http://localhost:3600',
    jwtSecret: secret('j'),
    keys: parseKeyRing(`k1:${secret('a')}`),
    activeKid: 'k1',
    workerToken: secret('w'),
    edgeToken: secret('e'),
    recoToken: secret('r'),
    webhookSecret: secret('p'),
    playbackTtlSeconds: 120,
    accessTtlSeconds: 86400,
    skewSeconds: 5,
    leaseSeconds: 60,
    jobBackoffSeconds: 5,
    loginLimitPerMinute: 10000,
    authorizeLimitPerMinute: 10000,
    redisUrl: '',
    mailDir: join(root, 'mail'),
    production: false,
    ...overrides,
  };
  const ctx: Context = { config, db, storage: new FsStorage(root), cache: new MemoryCache(), clock, log: createLogger('test'), metrics: createMetrics() };
  const server = createApp(ctx).listen(0);
  await new Promise((r) => server.once('listening', r));
  config.apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const api = () => request(config.apiUrl);

  const edge = createEdge({
    keys: config.keys,
    skewSeconds: config.skewSeconds,
    storage: ctx.storage,
    cacheMs: 0,
    now: () => clock.now().getTime(),
    checkSession: httpSessionCheck(config.apiUrl, config.edgeToken),
  });

  const passwordHash = await hashPassword(PASSWORD);

  async function login(email: string, device?: { id: string; key: string }) {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD, device: { name: 'Test device', platform: 'web', ...device } });
    if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
    const token = res.body.accessToken as string;
    const auth = { authorization: `Bearer ${token}` };
    return {
      token,
      cookie: res.headers['set-cookie'] as unknown as string[],
      device: res.body.device as { id: string; key: string },
      get: (path: string) => api().get(`/api/v1${path}`).set(auth),
      post: (path: string, body?: object) =>
        api()
          .post(`/api/v1${path}`)
          .set(auth)
          .set('idempotency-key', randomUUID())
          .send(body ?? {}),
      put: (path: string, body?: object) =>
        api()
          .put(`/api/v1${path}`)
          .set(auth)
          .set('idempotency-key', randomUUID())
          .send(body ?? {}),
      del: (path: string) => api().delete(`/api/v1${path}`).set(auth),
      auth,
    };
  }
  type Client = Awaited<ReturnType<typeof login>>;

  async function user(roles: string[] = ['viewer']) {
    const email = `${randomUUID().slice(0, 8)}@example.test`;
    const row = await one(db, 'INSERT INTO users(email,password_hash,display_name) VALUES ($1,$2,$3) RETURNING id', [email, passwordHash, 'Test User']);
    for (const role of roles) await db.query('INSERT INTO user_roles(user_id,role) VALUES ($1,$2)', [row!.id, role]);
    return { id: row!.id as string, email };
  }

  const plan = async (code: string, tier: number, streams: number, devices: number) => {
    const p = await one(db, "INSERT INTO plans(code,name,tier,price_minor,currency,period_days) VALUES ($1,$1,$2,19900,'INR',30) RETURNING id", [code, tier]);
    await db.query('INSERT INTO device_policies(plan_id,max_devices,max_streams,session_timeout_seconds,heartbeat_seconds) VALUES ($1,$2,$3,60,10)', [p!.id, devices, streams]);
  };
  await db.query('INSERT INTO device_policies(plan_id,max_devices,max_streams,session_timeout_seconds,heartbeat_seconds) VALUES (NULL,2,1,60,10)');
  await plan('basic', 1, 1, 3);
  await plan('premium', 2, 2, 6);

  /** A viewer who bought a plan through the real checkout and signed webhook. */
  async function subscriber(planCode = 'premium') {
    const account = await user();
    const client = await login(account.email);
    const checkout = await client.post('/subscriptions/checkout', { planCode });
    const paid = await client.post(`/sandbox/payments/${checkout.body.paymentRef}/complete`, { outcome: 'succeed' });
    if (paid.status !== 200) throw new Error(`payment failed ${JSON.stringify(paid.body)}`);
    return { ...account, client, subscriptionId: checkout.body.subscriptionId as string };
  }

  /** Writes plausible outputs the way the worker does, then completes the job through the worker API. */
  async function writeOutputs(prefix: string) {
    const files: Record<string, string> = {
      'manifest.json': '{}',
      'master.m3u8': '#EXTM3U\n240p/index.m3u8\n',
      '240p/index.m3u8': '#EXTM3U\nseg_000.ts\n',
      '240p/seg_000.ts': 'SEGMENT-BYTES',
      'thumbs/thumb_0.jpg': 'JPEG',
    };
    for (const [name, content] of Object.entries(files)) await ctx.storage.put(`${prefix}/${name}`, Buffer.from(content));
  }
  const jobResult = (leaseToken: string) => ({
    leaseToken,
    transcoder: 'mock',
    thumbnailCount: 1,
    log: '',
    metadata: { durationMs: 100000, width: 426, height: 240, videoCodec: 'h264', audioCodec: 'aac' },
    renditions: [{ name: '240p', width: 426, height: 240, bitrateKbps: 464, segmentCount: 1 }],
  });
  const worker = (path: string, body: object) => api().post(`/api/v1/internal/jobs${path}`).set('authorization', `Bearer ${config.workerToken}`).send(body);

  async function title(options: { minTier?: number; publish?: boolean; media?: boolean; kind?: string } = {}) {
    const slug = `t-${randomUUID().slice(0, 8)}`;
    const t = await one(db, 'INSERT INTO titles(slug,kind,min_tier) VALUES ($1,$2,$3) RETURNING id', [slug, options.kind ?? 'movie', options.minTier ?? 1]);
    await db.query('INSERT INTO metadata_versions(title_id,version,name) VALUES ($1,1,$2)', [t!.id, `Title ${slug}`]);
    await db.query("INSERT INTO availability_windows(title_id,starts_at) VALUES ($1, now() - interval '1 day')", [t!.id]);
    let assetId = '';
    let prefix = '';
    if (options.media !== false) {
      const a = await one(db, "INSERT INTO media_assets(title_id,status) VALUES ($1,'uploaded') RETURNING id", [t!.id]);
      assetId = a!.id;
      const uploadId = randomUUID();
      await db.query(
        "INSERT INTO source_uploads(id,asset_id,filename,size_bytes,sha256,chunk_size,total_chunks,status,storage_key,expires_at) VALUES ($1,$2,'a.mp4',3,$3,3,1,'completed',$4,now())",
        [uploadId, assetId, sha256('abc'), `uploads/${uploadId}/source`],
      );
      await db.query('INSERT INTO processing_jobs(asset_id,profile_version,run_after) VALUES ($1,1,$2)', [assetId, clock.now()]);
      const claim = await worker('/claim', { workerId: 'test' });
      if (claim.body.assetId !== assetId) throw new Error(`expected to claim the new job, got ${claim.status} ${JSON.stringify(claim.body)}`);
      prefix = claim.body.outputPrefix;
      await writeOutputs(prefix);
      const done = await worker(`/${claim.body.jobId}/complete`, jobResult(claim.body.leaseToken));
      if (done.status !== 200) throw new Error(`complete failed ${JSON.stringify(done.body)}`);
      if (options.publish !== false) await db.query("UPDATE titles SET status='published', published_at=now() WHERE id=$1", [t!.id]);
    }
    return { id: t!.id as string, slug, assetId, prefix };
  }

  const play = (client: Client, titleId: string, key = randomUUID()) => client.post('/playback/authorize', { titleId }).set('idempotency-key', key);

  /** A media request as the player makes it. */
  const media = (url: string, deviceKey?: string) => {
    const req = request(edge.app).get(url);
    return deviceKey ? req.set('x-device-key', deviceKey) : req;
  };

  return {
    ctx,
    db,
    api,
    login,
    user,
    subscriber,
    title,
    play,
    media,
    edge,
    worker,
    jobResult,
    writeOutputs,
    root,
    advance: (seconds: number) => (offset += seconds * 1000),
    async close() {
      server.closeAllConnections();
      server.close();
      await db.end();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
export type Harness = Awaited<ReturnType<typeof harness>>;
