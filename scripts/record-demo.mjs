/**
 * Records the demonstration video from the RUNNING, freshly seeded application in Google Chrome,
 * with on-screen captions, then converts it to MP4. Nothing is mocked up: pages are the live UI,
 * "live request" panels show real responses from this run, and test panels show captured output files.
 *   node scripts/record-demo.mjs
 */
/* global window, document, MutationObserver -- evaluated inside the browser page */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { python, readEnv, ROOT } from './lib.mjs';

const env = readEnv();
const { chromium } = createRequire(join(ROOT, 'apps/web/package.json'))('@playwright/test');
const pg = createRequire(join(ROOT, 'apps/api/package.json'))('pg');
const BASE = `http://127.0.0.1:${env.WEB_PORT || 3600}`;
const API_DOCS = `http://127.0.0.1:${env.API_PORT || 4600}/api/v1/docs/`;
const PASSWORD = env.SEED_PASSWORD || 'StreamSphere!Demo1';
const HOLD = Number(env.DEMO_HOLD || 1);
const OUT = join(ROOT, 'videos/final-demo');
const RAW = join(OUT, 'raw');
const SHOTS = join(ROOT, 'evidence/screenshots');
const media = (name) => join(ROOT, '.local/test-media', name);
rmSync(RAW, { recursive: true, force: true });
mkdirSync(RAW, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const db = new pg.Client({ connectionString: env.DATABASE_URL });
await db.connect();

// ---------- plain API helpers (used for background actors and for the live request panels) ----------
async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function actor(email, name = 'Background device') {
  const res = await call('/auth/login', { method: 'POST', body: { email, password: PASSWORD, device: { name, platform: 'web' } } });
  if (res.status !== 200) throw new Error(`actor login ${email}: ${res.status}`);
  return { token: res.body.accessToken, device: res.body.device };
}
const authorize = (a, titleId) => call('/playback/authorize', { method: 'POST', token: a.token, body: { titleId }, headers: { 'idempotency-key': `demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` } });
async function fetchMedia(url, deviceKey) {
  const res = await fetch(BASE + url, { headers: deviceKey ? { 'x-device-key': deviceKey } : {} });
  const text = await res.text();
  let code = '';
  try {
    code = JSON.parse(text).error.code;
  } catch {
    code = text.split('\n')[0];
  }
  return `HTTP ${res.status}  ${code}`;
}

// ---------- recorder ----------
const browser = await chromium.launch({ channel: env.E2E_CHANNEL || 'chrome' });
const context = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 720 }, recordVideo: { dir: RAW, size: { width: 1280, height: 720 } } });
await context.addInitScript(() => {
  const draw = () => {
    let box = document.getElementById('demo-caption');
    const data = JSON.parse(window.sessionStorage.getItem('demo-caption') || 'null');
    if (!data) return box?.remove();
    if (!box) {
      box = document.createElement('div');
      box.id = 'demo-caption';
      box.setAttribute('style', 'position:fixed;left:0;right:0;bottom:0;z-index:99999;pointer-events:none;background:rgba(2,6,23,.94);border-top:3px solid #38bdf8;color:#fff;padding:10px 28px 12px;font:17px/1.4 Segoe UI,sans-serif');
      document.documentElement.appendChild(box);
    }
    box.innerHTML = '';
    const head = document.createElement('div');
    head.textContent = data.title;
    head.setAttribute('style', 'font-weight:700;color:#7dd3fc;font-size:19px');
    const body = document.createElement('div');
    body.textContent = data.text;
    box.append(head, body);
  };
  window.__demoDraw = draw;
  window.addEventListener('DOMContentLoaded', () => {
    try {
      draw();
      new MutationObserver(() => !document.getElementById('demo-caption') && draw()).observe(document.documentElement, { childList: true });
    } catch {
      /* pages without storage */
    }
  });
});
const page = await context.newPage();
page.setDefaultTimeout(30000);
const started = Date.now();
const chapters = [];
let current = { title: '', text: '' };

const wait = (seconds) => page.waitForTimeout(seconds * 1000 * HOLD);
async function caption(title, text, seconds = 0) {
  if (title !== current.title) chapters.push({ at: Math.round((Date.now() - started) / 1000), title });
  current = { title, text };
  await page.evaluate((c) => {
    window.sessionStorage.setItem('demo-caption', JSON.stringify(c));
    window.__demoDraw?.();
  }, current);
  if (seconds) await wait(seconds);
}
const expect = (ok, what) => {
  if (!ok) throw new Error(`unexpected result, recording abandoned: ${what}`);
};
const shot = (name) =>page.screenshot({ path: join(SHOTS, `${name}.png`) });
const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
async function slide(title, inner, seconds) {
  // Leave the application first: replacing a page that is playing video can leave the old picture recorded.
  await page.goto('about:blank');
  chapters.push({ at: Math.round((Date.now() - started) / 1000), title });
  await page.setContent(
    `<body style="margin:0;background:#020617;color:#e2e8f0;font:20px/1.55 Segoe UI,sans-serif;padding:44px 70px">
     <h1 style="color:#38bdf8;margin:0 0 18px;font-size:34px">${escape(title)}</h1>${inner}</body>`,
  );
  await wait(seconds);
}
const bullets = (items) => `<ul style="font-size:23px;line-height:1.75">${items.map((i) => `<li>${escape(i)}</li>`).join('')}</ul>`;
const terminal = (text, size = 15) => `<pre style="background:#000;border:1px solid #334155;border-radius:10px;padding:18px;font:${size}px/1.45 Consolas,monospace;white-space:pre-wrap;max-height:540px;overflow:hidden">${escape(text)}</pre>`;
const testExcerpt = (file, pattern, limit = 22) => {
  const lines = readFileSync(join(ROOT, file), 'utf8').split(/\r?\n/);
  const picked = lines.filter((l) => pattern.test(l)).slice(0, limit);
  return `${picked.join('\n')}\n\n(source: ${file})`;
};

const type = (locator, text) => locator.pressSequentially(text, { delay: 28 });
async function signOut() {
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Sign out', exact: true }).first();
  await button.or(page.getByLabel('E-mail')).first().waitFor();
  if (await button.isVisible()) {
    await button.click();
    await page.waitForURL(/login/);
  }
}
async function signIn(email, { newDevice = false } = {}) {
  await signOut();
  await page.goto('/login');
  if (newDevice) await page.evaluate(() => window.localStorage.removeItem('streamsphere.device'));
  await type(page.getByLabel('E-mail'), email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Home' }).waitFor();
}
const playing = (seconds) => page.waitForFunction((s) => (document.querySelector('video')?.currentTime ?? 0) > s, seconds, { timeout: 45000 });
async function releaseDevices(email) {
  const a = await actor(email, 'Cleanup');
  for (const d of (await call('/me/devices', { token: a.token })).body.data.filter((x) => !x.current)) await call(`/me/devices/${d.id}`, { method: 'DELETE', token: a.token });
}
const title = async (slug) => (await db.query('SELECT id FROM titles WHERE slug=$1', [slug])).rows[0].id;
async function waitJob(assetId, version, statuses, seconds = 120) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const row = (await db.query('SELECT id, status, attempts FROM processing_jobs WHERE asset_id=$1 AND profile_version=$2', [assetId, version])).rows[0];
    if (row && statuses.includes(row.status)) return row;
    if (Date.now() > end) throw new Error(`job did not reach ${statuses}: ${JSON.stringify(row)}`);
    await page.waitForTimeout(1000);
  }
}

// ==================== INTRODUCTION ====================
await page.goto('/login');
await slide(
  'StreamSphere — project demonstration',
  `<p style="font-size:24px">Video content, playback entitlements and subscription platform (educational assessment, Project 14)</p>${bullets([
    'Next.js interface · Express API · Python media worker · FastAPI recommendations · PostgreSQL',
    'Recorded from the running application on a local Windows machine',
    'Synthetic accounts and generated test media only',
    'Mocked: CDN (edge verifier), payments (sandbox), e-mail (file sink)',
    'Signed URLs are access control, not DRM. Nothing is deployed',
  ])}`,
  16,
);
await slide('Architecture', `<img src="data:image/png;base64,${readFileSync(join(ROOT, 'docs/diagrams/architecture.png')).toString('base64')}" style="width:100%;background:#fff;border-radius:10px">`, 18);

// ==================== SIGN IN AND ROLES ====================
await page.goto('/login');
await caption('1. Sign in', 'Validation happens in the browser and again on the server. First an empty form.', 3);
await page.getByRole('button', { name: 'Sign in', exact: true }).click();
await wait(5);
await shot('login-validation');
await type(page.getByLabel('E-mail'), 'viewer@streamsphere.test');
await page.getByLabel('Password').fill('wrong-password');
await page.getByRole('button', { name: 'Sign in', exact: true }).click();
await caption('1. Sign in', 'A wrong password gets a safe error that does not reveal whether the account exists.', 7);
await releaseDevices('viewer@streamsphere.test');
await page.getByLabel('Password').fill(PASSWORD);
await page.getByRole('button', { name: 'Sign in', exact: true }).click();
await page.getByRole('heading', { name: 'Home' }).waitFor();
await caption('2. Viewer home', 'Premium viewer: continue watching, explainable recommendations with reasons, and catalog rails.', 12);
await shot('home-recommendations');

await page.goto('/browse');
await caption('3. Browse, category and search', 'Only published titles inside their availability window are listed. Search and filters run on the server.', 7);
await shot('browse');
await type(page.getByLabel('Search titles'), 'fractal');
await wait(6);
await shot('search-results');
await page.getByLabel('Search titles').fill('zzzz');
await caption('3. Browse, category and search', 'Empty results have a clear empty state.', 5);
await page.goto('/categories/science');
await caption('3. Browse, category and search', 'A category page.', 6);
await shot('category-page');
await page.goto('/titles/aurora-test-pattern');
await caption('4. Title detail', 'The access decision shown here comes from the server, using the same rule that guards playback.', 7);
await shot('title-detail-entitled');
await page.getByRole('button', { name: 'Add to playlist' }).click();
await caption('4. Title detail', 'This title is already in the playlist, so adding it a second time is refused.', 3);

// ==================== UPLOAD AND PROCESSING ====================
await signIn('editor@streamsphere.test');
await page.goto('/studio');
await caption('5. Content editor: new title', 'The editor creates metadata. Editors cannot upload media; media operations cannot edit the catalog.', 6);
await type(page.getByLabel('Name', { exact: true }), 'Demo Premiere');
await type(page.getByLabel('Slug'), 'demo-premiere');
await page.getByRole('button', { name: 'Create draft title' }).click();
await page.getByRole('heading', { name: 'Demo Premiere' }).waitFor();
const editorUrl = new URL(page.url()).pathname;
await wait(3);
await page.getByRole('button', { name: 'Publish', exact: true }).click();
await caption('5. Content editor: publish guard', 'Publishing a title without processed media is refused by the API (and by a database trigger).', 9);
await shot('publish-blocked');

await signIn('ops@streamsphere.test');
await page.goto('/operations');
await caption('6. Media operations: upload validation', 'First a text file: rejected before anything is sent.', 3);
const targetOption = 'Demo Premiere (draft)';
await page.getByLabel('Title', { exact: true }).selectOption({ label: targetOption });
await page.getByLabel('Video file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not video') });
await page.getByRole('button', { name: 'Upload', exact: true }).click();
await wait(6);
await shot('upload-validation-error');
await page.getByLabel('Video file').setInputFiles(media('not-a-video.mp4'));
await page.getByRole('button', { name: 'Upload', exact: true }).click();
await caption('6. Media operations: content validation', 'A file that only pretends to be MP4 passes the name check, but the worker inspects its content and fails it permanently.', 12);
await shot('upload-fake-mp4-failed');
await page.getByLabel('Video file').setInputFiles(media('grid-study.mp4'));
await page.getByRole('button', { name: 'Upload', exact: true }).click();
await page.getByText('Upload verified. Processing job queued.').waitFor();
await caption('7. Processing job dashboard', 'A valid synthetic clip: chunked upload with checksums, then exactly one job. The real FFmpeg worker is processing it now.', 6);
const demoTitle = await title('demo-premiere');
const asset = (await db.query('SELECT a.id, u.storage_key FROM media_assets a JOIN source_uploads u ON u.asset_id=a.id WHERE a.title_id=$1 ORDER BY a.created_at DESC LIMIT 1', [demoTitle])).rows[0];
const job1 = await waitJob(asset.id, 1, ['succeeded']);
await page.reload();
await wait(5);
await shot('processing-job-dashboard');
await page.goto(`/operations/jobs/${job1.id}`);
await caption('8. Probe, renditions and thumbnails', 'Attempt log: content validated and probed, three HLS renditions, three thumbnails, then atomic promotion.', 12);
await shot('processing-job-detail');
await page.goto('/operations');
await page.getByRole('button', { name: /Demo Premiere/ }).first().click();
await page.getByText(/Renditions:/).waitFor();
await page.getByText(/Renditions:/).scrollIntoViewIfNeeded();
await page.mouse.wheel(0, 250);
await caption('8. Probe, renditions and thumbnails', 'The asset with its metadata, renditions and generated thumbnails.', 10);
await shot('asset-renditions-thumbnails');

// ---------- failed job and retry ----------
const source = join(ROOT, env.STORAGE_FS_ROOT || '.local/storage', asset.storage_key);
renameSync(source, `${source}.offline`);
await caption('9. Failure and retry', 'Fault injected now: the source object is moved away, then the asset is reprocessed with ladder v2.', 5);
await page.getByRole('button', { name: 'Reprocess with ladder v2' }).first().click();
const job2 = await waitJob(asset.id, 2, ['queued', 'running'], 30);
await page.goto(`/operations/jobs/${job2.id}`);
await caption('9. Failure and retry', 'Missing storage is treated as transient: attempts repeat with exponential backoff (5, 10, 20 seconds)…', 12);
await waitJob(asset.id, 2, ['dead'], 120);
await page.reload();
await caption('9. Failure and retry', '…and after four attempts the job is dead-lettered with its full history. The v1 version keeps serving.', 11);
await shot('job-dead-letter-attempts');
renameSync(`${source}.offline`, source);
await page.goto('/operations');
const deadRow = page.getByRole('row').filter({ hasText: 'Demo Premiere' }).filter({ hasText: 'dead' });
await deadRow.scrollIntoViewIfNeeded();
await caption('9. Failure and retry', 'Storage is restored. The operator presses Retry (audited).', 6);
await deadRow.getByRole('button', { name: 'Retry' }).click();
await waitJob(asset.id, 2, ['succeeded']);
await page.goto(`/operations/jobs/${job2.id}`);
await caption('9. Failure and retry', 'Attempt five succeeds. Earlier attempts remain in the history.', 11);
await shot('job-retry-succeeded');

// ---------- duplicate job ----------
const ops = await actor('ops@streamsphere.test', 'Operations console');
const enqueue = (key) => call(`/media/assets/${asset.id}/jobs`, { method: 'POST', token: ops.token, body: { profileVersion: 2 }, headers: { 'idempotency-key': `${key}-${Date.now()}` } });
const dup1 = await enqueue('demo-duplicate-a');
const dup2 = await enqueue('demo-duplicate-b');
const count = (await db.query('SELECT count(*)::int AS n FROM processing_jobs WHERE asset_id=$1 AND profile_version=2', [asset.id])).rows[0].n;
expect(dup1.status === 200 && dup2.status === 200 && dup1.body.created === false && dup2.body.created === false && count === 1, `duplicate panel ${dup1.status} ${dup2.status} ${count}`);
await slide(
  'Duplicate processing job has no effect (live requests)',
  terminal(`POST /api/v1/media/assets/{assetId}/jobs  {"profileVersion":2}   -> HTTP ${dup1.status} created=${dup1.body.created} status=${dup1.body.status}\nPOST again with a new Idempotency-Key                         -> HTTP ${dup2.status} created=${dup2.body.created} status=${dup2.body.status}\n\nrows in processing_jobs for this asset and profile: ${count}\n\nGuaranteed by the unique index one_job_per_profile. A crashed worker is fenced by its lease token,\nand repeating a completion call returns duplicate=true.`),
  15,
);

// ---------- metadata, window, plan, publish ----------
await signIn('editor@streamsphere.test');
await page.goto(editorUrl);
await caption('10. Metadata, window, plan and publish', 'The editor adds a synopsis and genre as a new metadata version.', 3);
await type(page.getByLabel('Synopsis'), 'A new synthetic clip published during the demonstration.');
await page.getByLabel('Education').check().catch(() => undefined);
await page.getByRole('button', { name: 'Save new version' }).click();
await page.getByText('Metadata (version 2)').waitFor();
await wait(4);
await caption('10. Metadata, window, plan and publish', 'An availability window and the minimum plan are set.', 2);
const yesterday = new Date(Date.now() - 86400_000);
await page.getByLabel('Starts').fill(new Date(yesterday.getTime() - yesterday.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
await page.getByRole('button', { name: 'Save window' }).click();
await wait(4);
await page.getByLabel('Minimum plan').selectOption('1');
await wait(3);
await page.mouse.wheel(0, -2000);
await page.getByRole('button', { name: 'Publish', exact: true }).click();
await page.getByRole('button', { name: 'Unpublish' }).waitFor();
await caption('10. Metadata, window, plan and publish', 'Published: renditions are ready and a window exists.', 8);
await shot('title-published');

// ==================== SUBSCRIPTION AND PLAYBACK ====================
await signOut();
await page.goto('/login');
await page.evaluate(() => window.localStorage.removeItem('streamsphere.device'));
const email = `demo-${Date.now()}@streamsphere.test`;
await page.getByRole('button', { name: 'Create a new account' }).click();
await caption('11. New viewer', 'A new account is registered.', 2);
await type(page.getByLabel('Name'), 'Demo Viewer');
await type(page.getByLabel('E-mail'), email);
await page.getByLabel('Password').fill(PASSWORD);
await page.getByRole('button', { name: 'Create account', exact: true }).click();
await page.getByRole('heading', { name: 'Popular picks for new viewers' }).waitFor();
await caption('11. Recommendation fallback for new users', 'No history yet: a transparent cold-start ranking by popularity, editor picks and recency. This is rules, not machine learning.', 13);
await shot('home-new-user');
await page.goto('/titles/demo-premiere');
await caption('12. Not entitled', 'The title published a moment ago needs a subscription. The server decides this, not the page.', 8);
await shot('not-entitled-detail');
await page.getByRole('link', { name: 'View plans' }).click();
await caption('13. Sandbox subscription', 'Plans with their stream and device limits.', 7);
await page.getByRole('button', { name: 'Choose Premium' }).click();
await page.getByText('This is a mock payment provider').waitFor();
await caption('13. Sandbox subscription (MOCK)', 'No money and no card data. The mock provider calls a signed webhook, which is what activates the subscription.', 10);
await shot('payment-sandbox');
await page.getByRole('button', { name: 'Simulate successful payment' }).click();
await page.getByRole('region', { name: 'Subscription' }).getByText('active').waitFor();
await wait(6);
await shot('account-active-subscription');

let manifest = '';
page.on('request', (r) => {
  if (r.url().includes('/media/t/') && r.url().endsWith('master.m3u8')) manifest = new URL(r.url()).pathname;
});
await page.goto('/titles/aurora-test-pattern');
await page.getByRole('button', { name: '▶ Play' }).click();
await caption('14. Playback with a short-lived signed URL', 'The API authorises a session and signs a 120 second token bound to this session and device. Heartbeats renew it.', 0);
await playing(8);
await wait(5);
await shot('player-playback');
await page.locator('video').evaluate((v) => v.pause());
await page.getByText(/Progress saved at/).waitFor();
await caption('15. Progress and resume', 'Pausing saves the position on the server.', 6);
await page.goto('/history');
await caption('15. Progress and resume', 'Watch history.', 6);
await shot('watch-history');
await page.goto('/playlists');
await type(page.getByLabel('New playlist name'), 'Demo list');
await page.getByRole('button', { name: 'Create', exact: true }).click();
await wait(2);
await page.goto('/titles/fractal-voyage');
await page.getByRole('button', { name: 'Add to playlist' }).click();
await wait(2);
await page.goto('/playlists');
await page.getByRole('button', { name: /Demo list/ }).click();
await caption('16. Playlists', 'Playlists belong to one user; others get "not found".', 8);
await shot('playlists');

// ---------- second device ----------
await signIn(email, { newDevice: true });
await caption('17. Progress sync across two devices', 'The browser now acts as a second, different device (its device identity was cleared) signing in to the same account.', 8);
await shot('second-device-continue-watching');
await page.goto('/titles/aurora-test-pattern');
await page.getByRole('button', { name: /▶ (Play|Resume)/ }).click();
await page.getByText(/Resumed from/).waitFor();
await caption('17. Progress sync across two devices', 'Playback resumes at the position saved by the first device. Older, out-of-order updates can never move it back.', 0);
await playing(10);
await wait(5);
await shot('progress-sync-resume');

// ==================== LIMITS ====================
await page.goto('/');
await releaseDevices('basic@streamsphere.test');
const aurora = await title('aurora-test-pattern');
const first = await actor('basic@streamsphere.test', 'Living room TV');
const running = await authorize(first, aurora);
await signIn('basic@streamsphere.test', { newDevice: true });
await page.goto('/titles/aurora-test-pattern');
await page.getByRole('button', { name: /▶ (Play|Resume)/ }).click();
await page.getByRole('heading', { name: 'Too many screens' }).waitFor();
await caption('18. Concurrent stream limit', `Basic allows one stream. Another device ("Living room TV", HTTP ${running.status}) is playing, so this one is refused.`, 12);
await shot('stream-limit');
await call(`/playback/sessions/${running.body.sessionId}`, { method: 'DELETE', token: first.token });
const third = await actor('basic@streamsphere.test', 'Tablet');
const s3 = await authorize(third, aurora);
await call(`/playback/sessions/${s3.body.sessionId}`, { method: 'DELETE', token: third.token });
const fourth = await actor('basic@streamsphere.test', 'Phone');
const s4 = await authorize(fourth, aurora);
if (s4.status === 201) await call(`/playback/sessions/${s4.body.sessionId}`, { method: 'DELETE', token: fourth.token });
await signIn('basic@streamsphere.test', { newDevice: true });
await page.goto('/titles/aurora-test-pattern');
await page.getByRole('button', { name: /▶ (Play|Resume)/ }).click();
await page.getByRole('heading', { name: 'Device limit reached' }).waitFor();
await caption('19. Device limit', 'The plan allows three playback devices and a further new device is refused. The viewer can remove a device in the account page.', 11);
await shot('device-limit');
await page.getByRole('link', { name: 'Manage account' }).click();
await wait(3);
await page.getByRole('region', { name: 'Devices' }).scrollIntoViewIfNeeded();
await caption('19. Device limit', 'Registered devices, each of which can be signed out.', 8);
await shot('account-devices');

// ==================== CAPSTONE ====================
await signIn(email, { newDevice: true });
await releaseDevices(email).catch(() => undefined);
await signIn(email, { newDevice: true });
manifest = '';
await page.goto('/titles/aurora-test-pattern');
await page.getByRole('button', { name: /▶ (Play|Resume)/ }).click();
await playing(3);
await caption('20. Capstone: expired subscribers cannot replay old links', 'Playback is running. An attacker copies the media link.', 8);
const copied = manifest;
const key = (await page.evaluate(() => JSON.parse(window.localStorage.getItem('streamsphere.device')))).key;
const stranger = await actor('viewer@streamsphere.test', 'Attacker laptop');
const tamperedUrl = copied.replace(/\.([^./]{10})([^./]+)\/master/, (_, a, b) => `.${a.slice(0, 9)}${a[9] === 'A' ? 'B' : 'A'}${b}/master`);
const attacks = [
  ['Authorised device, original link', await fetchMedia(copied, key)],
  ['Tampered signature', await fetchMedia(tamperedUrl, key)],
  ['Link shared: no device key', await fetchMedia(copied)],
  ["Link shared: another user's device key", await fetchMedia(copied, stranger.device.key)],
  ['Same link, file outside what a viewer may read', await fetchMedia(copied.replace('master.m3u8', 'manifest.json'), key)],
];
expect(attacks[0][1].startsWith('HTTP 200') && attacks.slice(1).every(([, r]) => /^HTTP 40[34]/.test(r)), JSON.stringify(attacks));
await caption('20. Capstone: tampering and sharing', 'Requests with a tampered signature and with the link used from elsewhere have just been sent. The results follow after the lapse.', 8);
const live = manifest;
const liveBefore = await fetchMedia(live, key);
const support = await actor('support@streamsphere.test', 'Support desk');
const found = await call(`/support/users?q=${encodeURIComponent(email)}`, { token: support.token });
const detail = await call(`/support/users/${found.body.data[0].id}`, { token: support.token });
await caption('20. Capstone: the subscription lapses mid-playback', 'The subscription is now lapsed with the sandbox control. The next heartbeat is refused and the player stops.', 3);
await call(`/sandbox/subscriptions/${detail.body.subscriptions[0].id}/simulate`, { method: 'POST', token: support.token, body: { event: 'lapse' } });
await page.getByRole('heading', { name: 'Subscription needed' }).waitFor({ timeout: 30000 });
await caption('20. Capstone: heartbeat denied', 'Server-side re-check: the session is revoked and no new token is issued.', 9);
await shot('expired-mid-playback');
await page.waitForTimeout(1500);
const again = await actor(email, 'Attacker retry');
const retry = await authorize(again, aurora);
const liveAfter = await fetchMedia(live, key);
expect(liveBefore.startsWith('HTTP 200') && liveAfter.startsWith('HTTP 403') && retry.status === 403, `replay panel ${liveBefore} / ${liveAfter} / ${retry.status}`);
await slide(
  'Old link replay is rejected (live requests)',
  terminal(`Copied link before the lapse (authorised device)   ${liveBefore}\nSame link after the lapse                          ${liveAfter}\nNew authorisation after the lapse                  HTTP ${retry.status}  ${retry.body.error?.code}\n\nThe signed token has not expired yet. The edge asks the API whether the session is still entitled,\nand the answer is no.`, 17),
  17,
);

await slide(
  'Tampered and shared links were rejected (live requests)',
  terminal(attacks.map(([n, r]) => `${n.padEnd(54)} ${r}`).join('\n'), 17) + '<p>Sent during the playback shown a moment ago, while the session was still active. Tokens are never printed or logged.</p>',
  16,
);

// ==================== SUPPORT, ANALYTICS, ADMIN ====================
await signIn('support@streamsphere.test');
await page.goto('/support');
await caption('21. Subscription support', 'Find the customer. No payment card data exists anywhere.', 3);
await type(page.getByLabel('Search customers'), email);
await page.getByRole('link', { name: 'Demo Viewer' }).click();
await page.getByRole('heading', { name: 'Demo Viewer' }).waitFor();
await caption('21. Support timeline', 'Subscription state, entitled tier, event timeline and playback sessions with the reason each ended.', 9);
await shot('support-timeline');
await page.getByRole('region', { name: 'Sessions' }).scrollIntoViewIfNeeded();
await wait(7);
await page.mouse.wheel(0, -3000);
await page.getByRole('button', { name: 'Apply' }).click();
await caption('22. Audited support action', 'Actions require a written reason.', 6);
await page.getByLabel('Reason').fill('Customer reports a bank outage; extend access by three days');
await page.getByRole('button', { name: 'Apply' }).click();
await page.getByText('Action applied and recorded').waitFor();
await caption('22. Audited support action', 'Grace period granted: access returns, and the action with its reason is in the audit trail.', 8);
await shot('support-action');
await page.getByRole('region', { name: 'Support history' }).scrollIntoViewIfNeeded();
await wait(6);

await releaseDevices('admin@streamsphere.test');
await signIn('admin@streamsphere.test');
await page.goto('/analytics');
await caption('23. Viewing analytics', 'Computed by the FastAPI service from synthetic watch history with pseudonymised viewer ids.', 12);
await shot('analytics');
await page.goto('/admin');
await caption('24. Administration', 'System counts and dependencies. Mocked integrations are labelled as such.', 10);
await shot('admin-overview');
await page.getByRole('tab', { name: 'Plans and devices' }).click();
await caption('24. Protected changes need step-up', 'Changing device limits requires the password again and a reason.', 4);
await page.getByLabel('Your password').fill(PASSWORD);
await page.getByLabel('Reason (recorded in the audit log)').fill('Demonstrating a protected policy change');
await page.getByRole('button', { name: 'Save', exact: true }).last().click();
await page.getByText('Change applied').waitFor();
await wait(6);
await shot('admin-protected-change');
await page.getByRole('tab', { name: 'Audit log' }).click();
await caption('25. Append-only audit log', 'Sign-ins to protected operations, uploads, retries, support actions and policy changes.', 12);
await shot('admin-audit-log');
await signIn('viewer@streamsphere.test').catch(async () => {
  await releaseDevices('viewer@streamsphere.test');
  await signIn('viewer@streamsphere.test', { newDevice: true });
});
await page.goto('/admin');
await caption('26. Role boundaries', 'A viewer opening the admin address is refused; the API refuses the underlying calls regardless of the page.', 9);
await shot('viewer-blocked-from-admin');

// ==================== API DOCS AND TESTS ====================
await page.goto(API_DOCS);
await page.locator('.swagger-ui .info').waitFor();
await caption('27. API documentation', 'Swagger UI. The OpenAPI file is generated from the route definitions, and a test fails if they drift.', 9);
await shot('swagger-ui');
for (let i = 0; i < 4; i += 1) {
  await page.mouse.wheel(0, 650);
  await wait(2.5);
}
await slide('Automated tests: expiry, replay and tampering (captured output)', terminal(testExcerpt('evidence/capstone/token-replay-tests.txt', /✓|Tests |Test Files/), 14), 17);
await slide('Automated tests: device limits, concurrency and duplicate jobs (captured output)', terminal(`${testExcerpt('evidence/capstone/device-limit-concurrency-tests.txt', /✓|Tests /, 10)}\n\n${testExcerpt('evidence/capstone/duplicate-job-tests.txt', /✓|Tests /, 10)}`, 14), 16);
await slide('Mutation check: disabling a guard must break tests (captured output)', terminal(testExcerpt('evidence/capstone/mutation-check-results.txt', /^KILLED|^SURVIVED|mutations killed/, 14), 18), 15);
await slide(
  'Test results on the capture date',
  bullets(['API, capstone, incidents and staff: 67 passed', 'Edge verifier: 8 passed', 'Media pipeline with real FFmpeg, and recommendations: 25 passed', 'Web components: 11 passed', 'End to end in Google Chrome: 5 passed', 'Lint, format, type check clean; npm audit and pip-audit report no known vulnerabilities']),
  14,
);
await slide('Incidents reproduced and fixed', bullets([
  'Failed transcoding: crashed worker fenced, invalid source, audited retry',
  'Playback interruption: a real player defect, 115 s to report a dead stream before, 1.1 s after',
  'Entitlement mismatch: support resync with a mandatory reason',
  'Latency: edge p50 175 ms to 7 ms with a 1 s session cache under 150 ms injected delay',
  'Storage outage: clear 503s, nothing published, full recovery',
]), 16);

// ==================== ENDING ====================
await slide(
  'Final status and honest limits',
  bullets([
    'Working and tested locally: catalog, upload, processing, entitlements, signed playback, sync, limits, support, admin',
    'Mocked: CDN, payment provider, e-mail',
    'Written but NOT executed: Docker images and Compose, GitHub Actions, S3 and Redis adapters',
    'NOT done: deployment, domain, HTTPS, live URL, GitHub repository',
    'Signed URLs are not DRM; recommendations are rules, not AI',
  ]),
  18,
);
await slide('Thank you', '<p style="font-size:24px">Details: README.md, docs/, evidence/ and reports/ in the repository.</p>', 7);

const scriptSeconds = (Date.now() - started) / 1000;
const video = page.video();
await context.close();
await browser.close();
await db.end();

const webm = await video.path();
const ffmpeg = execFileSync(python(), ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).trim();
const mp4 = join(OUT, 'StreamSphere_Project_Demo.mp4');
execFileSync(ffmpeg, ['-y', '-v', 'error', '-i', webm, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p', '-r', '25', '-movflags', '+faststart', mp4], { stdio: 'inherit' });
const probe = spawnSync(ffmpeg, ['-i', mp4], { encoding: 'utf8' }).stderr;
const [, h, m, sec] = probe.match(/Duration: (\d+):(\d+):([\d.]+)/);
const videoSeconds = Number(h) * 3600 + Number(m) * 60 + Number(sec);
// Chapter times are taken from the script clock; scale them onto the recording's timeline.
const scale = videoSeconds / scriptSeconds;
const minutes = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
writeFileSync(
  join(OUT, 'CHAPTERS.md'),
  `# Demo video chapters\n\nRecorded ${new Date().toISOString().slice(0, 10)} from the running application by \`scripts/record-demo.mjs\`. Captions, no audio. Times are approximate.\n\n| Time | Chapter |\n|---|---|\n${chapters.map((c) => `| ${minutes(Math.round(c.at * scale))} | ${c.title} |`).join('\n')}\n`,
);
console.log(`video: ${mp4} (${(statSync(mp4).size / 1e6).toFixed(1)} MB), ${chapters.length} chapters, ${minutes(Math.round(videoSeconds))} (script ${minutes(Math.round(scriptSeconds))})`);
console.log(readdirSync(OUT).join(', '));
