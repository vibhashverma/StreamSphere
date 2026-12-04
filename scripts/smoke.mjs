/**
 * Smoke test of a running environment, used after a staging or production deployment.
 *   SMOKE_BASE_URL=https://staging.example SMOKE_EMAIL=... SMOKE_PASSWORD=... node scripts/smoke.mjs
 * Defaults target the local seeded stack. It never prints tokens or media URLs.
 */
import { readEnv } from './lib.mjs';

const env = readEnv();
const base = env.SMOKE_BASE_URL || `http://127.0.0.1:${env.WEB_PORT || 3600}`;
const email = env.SMOKE_EMAIL || 'viewer@streamsphere.test';
const password = env.SMOKE_PASSWORD || env.SEED_PASSWORD || 'StreamSphere!Demo1';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
};
const call = async (path, { token, headers = {}, body, method = body ? 'POST' : 'GET' } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, json, text };
};

console.log(`Smoke test of ${base} at ${new Date().toISOString()}`);
check('web page served', (await call('/login')).status === 200);
check('public API: plans', (await call('/api/v1/plans')).status === 200);
check('protected API refuses anonymous calls', (await call('/api/v1/me/subscription')).status === 401);
check('internal endpoints are not reachable through the web address', (await call('/api/v1/internal/jobs/claim', { method: 'POST' })).status === 404);
const login = await call('/api/v1/auth/login', { body: { email, password, device: { name: 'Smoke test', platform: 'web' } } });
check('sign in', login.status === 200, `HTTP ${login.status}`);
if (login.status === 200) {
  const token = login.json.accessToken;
  const device = login.json.device;
  const devices = (await call('/api/v1/me/devices', { token })).json?.data ?? [];
  for (const d of devices.filter((x) => !x.current)) await call(`/api/v1/me/devices/${d.id}`, { token, method: 'DELETE' });
  const title = await call('/api/v1/catalog/titles/aurora-test-pattern', { token });
  check('catalog title', title.status === 200, `HTTP ${title.status}`);
  const play = await call('/api/v1/playback/authorize', { token, body: { titleId: title.json?.id }, headers: { 'idempotency-key': crypto.randomUUID() } });
  check('playback authorised', play.status === 201, `HTTP ${play.status}`);
  if (play.status === 201) {
    const headers = { 'x-device-key': device.key };
    const manifest = await call(play.json.manifestUrl, { headers });
    check('manifest served to the authorised device', manifest.status === 200 && manifest.text.startsWith('#EXTM3U'));
    check('same link refused without the device key', (await call(play.json.manifestUrl)).status === 403);
    await call(`/api/v1/playback/sessions/${play.json.sessionId}`, { token, method: 'DELETE' });
    await new Promise((r) => setTimeout(r, 1500));
    check('link refused after the session ends', (await call(play.json.manifestUrl, { headers })).status === 403);
  }
}
console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
process.exit(failures ? 1 : 0);
