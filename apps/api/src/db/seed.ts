/**
 * Synthetic demo data. Media is uploaded to storage and processed by the REAL worker, so
 * run this while the API and worker are up. Idempotent: skips when demo users exist.
 * All accounts are fictitious and for local use only.
 */
import { createLogger, createMetrics, loadDotEnv, REPO_ROOT, sha256, storageFromEnv } from '@streamsphere/shared/server';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../config';
import type { Context } from '../context';
import { hashPassword } from '../modules/auth/tokens';
import { enqueueJob } from '../modules/media/jobs';
import { transition, type SubscriptionRow } from '../modules/subscriptions/state';
import { MemoryCache } from '../services/cache';
import { createPool, many, one, tx } from './index';
import { migrate } from './migrate';

loadDotEnv();
if (process.env.NODE_ENV === 'production') throw new Error('Seeding synthetic data is disabled in production');
const config = loadConfig();
const ctx: Context = {
  config,
  db: createPool(config.databaseUrl),
  storage: storageFromEnv(process.env, REPO_ROOT),
  cache: new MemoryCache(),
  clock: { now: () => new Date() },
  log: createLogger('seed'),
  metrics: createMetrics(),
};
const PASSWORD = process.env.SEED_PASSWORD || 'StreamSphere!Demo1';
const db = ctx.db;
await migrate(db);

if (await one(db, "SELECT 1 FROM users WHERE email='admin@streamsphere.test'")) {
  console.log('Demo data already present');
  await db.end();
  process.exit(0);
}

const passwordHash = await hashPassword(PASSWORD);
async function user(email: string, name: string, roles: string[]) {
  const row = await one(db, 'INSERT INTO users(email,password_hash,display_name) VALUES ($1,$2,$3) RETURNING id', [email, passwordHash, name]);
  for (const role of roles) await db.query('INSERT INTO user_roles(user_id,role) VALUES ($1,$2)', [row!.id, role]);
  return row!.id as string;
}

const basic = (await one(db, "INSERT INTO plans(code,name,tier,price_minor,currency,period_days) VALUES ('basic','Basic',1,19900,'INR',30) RETURNING id"))!.id;
const premium = (await one(db, "INSERT INTO plans(code,name,tier,price_minor,currency,period_days) VALUES ('premium','Premium',2,49900,'INR',30) RETURNING id"))!.id;
for (const [plan, devices, streams] of [
  [null, 3, 1],
  [basic, 3, 1],
  [premium, 5, 2],
] as const) {
  await db.query('INSERT INTO device_policies(plan_id,max_devices,max_streams,session_timeout_seconds,heartbeat_seconds) VALUES ($1,$2,$3,45,10)', [plan, devices, streams]);
}

const editor = await user('editor@streamsphere.test', 'Esha Editor', ['content_editor']);
await user('admin@streamsphere.test', 'Arun Admin', ['admin']);
await user('ops@streamsphere.test', 'Omar Ops', ['media_ops']);
await user('support@streamsphere.test', 'Sana Support', ['support']);
const viewer = await user('viewer@streamsphere.test', 'Vik Viewer', ['viewer']);
const basicViewer = await user('basic@streamsphere.test', 'Bela Basic', ['viewer']);
const lapsed = await user('expired@streamsphere.test', 'Lee Lapsed', ['viewer']);
const graced = await user('grace@streamsphere.test', 'Gia Grace', ['viewer']);
await user('new@streamsphere.test', 'Nia Newcomer', ['viewer']);

async function subscribe(userId: string, planId: string, end: 'active' | 'expired' | 'grace') {
  await tx(db, async (client) => {
    const sub = (await one(client, "INSERT INTO subscriptions(user_id,plan_id,status,provider_ref) VALUES ($1,$2,'pending',$3) RETURNING *", [
      userId,
      planId,
      `sub_${randomUUID()}`,
    ])) as SubscriptionRow;
    await transition(ctx, client, sub, 'active', { type: 'seed_activation', actor: 'seed', periodEnd: new Date(Date.now() + 30 * 86400_000) });
    if (end !== 'active') await transition(ctx, client, sub, end, { type: `seed_${end}`, actor: 'seed' });
  });
}
await subscribe(viewer, premium, 'active');
await subscribe(basicViewer, basic, 'active');
await subscribe(lapsed, basic, 'expired');
await subscribe(graced, premium, 'grace');

for (const [slug, name] of [
  ['featured', 'Featured'],
  ['science', 'Science and signals'],
  ['art', 'Generative art'],
]) {
  await db.query('INSERT INTO categories(slug,name) VALUES ($1,$2)', [slug, name]);
}
for (const [slug, name] of [
  ['documentary', 'Documentary'],
  ['abstract', 'Abstract'],
  ['music', 'Music'],
  ['education', 'Education'],
]) {
  await db.query('INSERT INTO genres(slug,name) VALUES ($1,$2)', [slug, name]);
}

interface Seed {
  slug: string;
  name: string;
  synopsis: string;
  media?: string;
  tier: number;
  categories: string[];
  genres: string[];
  kind?: 'movie' | 'series' | 'episode';
  parent?: string;
  episode?: number;
  pick?: boolean;
  window?: [number, number | null];
  publish?: boolean;
}
const seeds: Seed[] = [
  {
    slug: 'aurora-test-pattern',
    name: 'Aurora Test Pattern',
    synopsis: 'A moving synthetic test pattern with a steady tone.',
    media: 'aurora-test-pattern',
    tier: 1,
    categories: ['featured', 'science'],
    genres: ['documentary', 'education'],
    pick: true,
  },
  {
    slug: 'colour-bars',
    name: 'Colour Bars: A Free Classic',
    synopsis: 'Broadcast colour bars, free for every signed-in viewer.',
    media: 'colour-bars',
    tier: 0,
    categories: ['science'],
    genres: ['education'],
  },
  {
    slug: 'fractal-voyage',
    name: 'Fractal Voyage',
    synopsis: 'A slow dive into the Mandelbrot set. Premium plan.',
    media: 'fractal-voyage',
    tier: 2,
    categories: ['featured', 'art'],
    genres: ['abstract', 'documentary'],
    pick: true,
  },
  { slug: 'signal-lab', name: 'Signal Lab', synopsis: 'A short synthetic series about test signals.', tier: 1, categories: ['science'], genres: ['education'], kind: 'series' },
  {
    slug: 'signal-lab-s1e1',
    name: 'Signal Lab: Grids',
    synopsis: 'Episode one.',
    media: 'grid-study',
    tier: 1,
    categories: [],
    genres: ['education'],
    kind: 'episode',
    parent: 'signal-lab',
    episode: 1,
  },
  { slug: 'grid-study', name: 'Grid Study', synopsis: 'RGB grids set to a single tone.', media: 'grid-study', tier: 1, categories: ['art'], genres: ['abstract', 'music'] },
  {
    slug: 'premiere-next-month',
    name: 'Premiere Next Month',
    synopsis: 'Published, but its window has not opened yet.',
    media: 'colour-bars',
    tier: 1,
    categories: ['featured'],
    genres: ['abstract'],
    window: [30, null],
  },
  { slug: 'unfinished-draft', name: 'Unfinished Draft', synopsis: 'A draft without media.', tier: 1, categories: ['art'], genres: ['abstract'], publish: false },
  {
    slug: 'broken-upload-sample',
    name: 'Broken Upload Sample',
    synopsis: 'Its source file is truncated, so processing fails.',
    media: 'truncated',
    tier: 1,
    categories: ['science'],
    genres: ['education'],
    publish: false,
  },
];

const ids = new Map<string, string>();
const days = (n: number) => new Date(Date.now() + n * 86400_000);
for (const s of seeds) {
  const kind = s.kind ?? 'movie';
  const title = await one(db, 'INSERT INTO titles(slug,kind,parent_id,season_number,episode_number,min_tier) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [
    s.slug,
    kind,
    s.parent ? ids.get(s.parent) : null,
    s.parent ? 1 : null,
    s.episode ?? null,
    s.tier,
  ]);
  ids.set(s.slug, title!.id);
  await db.query('INSERT INTO metadata_versions(title_id,version,name,synopsis,release_year,editorial_pick,created_by) VALUES ($1,1,$2,$3,2026,$4,$5)', [
    title!.id,
    s.name,
    s.synopsis,
    s.pick ?? false,
    editor,
  ]);
  for (const c of s.categories) await db.query('INSERT INTO title_categories SELECT $1, id FROM categories WHERE slug=$2', [title!.id, c]);
  for (const g of s.genres) await db.query('INSERT INTO title_genres SELECT $1, id FROM genres WHERE slug=$2', [title!.id, g]);
  const [from, to] = s.window ?? [-1, null];
  if (s.publish !== false) await db.query('INSERT INTO availability_windows(title_id,starts_at,ends_at) VALUES ($1,$2,$3)', [title!.id, days(from), to === null ? null : days(to)]);
  if (s.media) {
    const file = readFileSync(join(REPO_ROOT, '.local/test-media', `${s.media}.mp4`));
    const asset = (await one(db, "INSERT INTO media_assets(title_id,status) VALUES ($1,'uploaded') RETURNING id", [title!.id]))!.id;
    const uploadId = randomUUID();
    const key = `uploads/${uploadId}/source`;
    await ctx.storage.put(key, file);
    await db.query(
      "INSERT INTO source_uploads(id,asset_id,filename,size_bytes,sha256,chunk_size,total_chunks,status,storage_key,expires_at) VALUES ($1,$2,$3,$4,$5,$8,1,'completed',$6,$7)",
      [uploadId, asset, `${s.media}.mp4`, file.length, sha256(file), key, days(1), file.length],
    );
    await enqueueJob(db, asset, 1, new Date());
  }
}

console.log('Waiting for the media worker to process the test clips...');
const deadline = Date.now() + 8 * 60_000;
for (;;) {
  const pending = await one(db, "SELECT count(*)::int AS n FROM processing_jobs WHERE status IN ('queued','running')");
  if (pending!.n === 0) break;
  if (Date.now() > deadline) throw new Error('Processing did not finish. Is the media worker running?');
  await new Promise((r) => setTimeout(r, 1500));
}
for (const s of seeds.filter((x) => x.publish !== false)) {
  await db.query("UPDATE titles SET status='published', published_at=$2 WHERE id=$1", [ids.get(s.slug), new Date(Date.now() - seeds.indexOf(s) * 86400_000)]);
}

// Synthetic audience, so popularity and analytics have something to work with.
const watchable = await many(db, "SELECT t.id, a.duration_ms FROM titles t JOIN media_assets a ON a.title_id=t.id AND a.is_active WHERE t.status='published' ORDER BY t.slug");
for (let i = 0; i < 14; i += 1) {
  const fan = await user(`audience${i}@streamsphere.test`, `Synthetic Viewer ${i}`, ['viewer']);
  for (let j = 0; j < 1 + (i % 4); j += 1) {
    const t = watchable[(i + j * 2) % watchable.length]!;
    const fraction = [1, 0.35, 0.95, 0.6][(i + j) % 4]!;
    await db.query('INSERT INTO watch_history(user_id,title_id,watched_ms,completed,platform,started_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)', [
      fan,
      t.id,
      Math.round(t.duration_ms * fraction),
      fraction >= 0.9,
      ['web', 'mobile', 'tv'][i % 3],
      days(-(i % 12)),
    ]);
  }
}
// Give the main demo viewer a taste, so recommendations are personalised.
const fav = await one(db, "SELECT t.id, a.duration_ms FROM titles t JOIN media_assets a ON a.title_id=t.id AND a.is_active WHERE t.slug='fractal-voyage'");
if (fav) {
  const past = new Date(Date.now() - 86400_000);
  await db.query('INSERT INTO watch_progress(user_id,title_id,position_ms,duration_ms,completed,session_started_at,seq,updated_at) VALUES ($1,$2,$3,$4,false,$5,1,$5)', [
    viewer,
    fav.id,
    Math.round(fav.duration_ms * 0.4),
    fav.duration_ms,
    past,
  ]);
  await db.query("INSERT INTO watch_history(user_id,title_id,watched_ms,platform,started_at,updated_at) VALUES ($1,$2,$3,'web',$4,$4)", [
    viewer,
    fav.id,
    Math.round(fav.duration_ms * 0.4),
    past,
  ]);
}
const list = await one(db, "INSERT INTO playlists(user_id,name) VALUES ($1,'Weekend watch') RETURNING id", [viewer]);
await db.query('INSERT INTO playlist_items(playlist_id,title_id,position) VALUES ($1,$2,1),($1,$3,2)', [list!.id, ids.get('aurora-test-pattern'), ids.get('colour-bars')]);
console.log(`Seeded. Demo accounts (*@streamsphere.test) use the password from SEED_PASSWORD or the documented default.`);
await db.end();
