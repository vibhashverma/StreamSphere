// Checks a deployed demo with a throwaway synthetic account and the mock payment. Prints no tokens or media links.
//   node scripts/live-check.mjs https://your-demo.example
import { randomBytes, randomUUID } from 'node:crypto';

const base = process.argv[2];
if (!base) throw new Error('usage: node scripts/live-check.mjs <base-url>');
const call = async (path, { token, headers = {}, body, method = body ? 'POST' : 'GET' } = {}) => {
  const res = await fetch(new URL(path, base), {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90000),
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  let json;
  try {
    json = JSON.parse(buffer.toString());
  } catch {
    // not JSON
  }
  return { status: res.status, json, buffer, headers: res.headers };
};
let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const key = () => ({ 'idempotency-key': randomUUID() });
const device = { name: 'Deployment check', platform: 'web' };

console.log(`Live check of ${base} at ${new Date().toISOString()}`);
const published = await call('/api/v1/auth/login', { body: { email: 'viewer@streamsphere.test', password: 'StreamSphere!Demo1', device } });
check('the demo password published in the repository is refused', published.status === 401, `HTTP ${published.status}`);

const reg = await call('/api/v1/auth/register', {
  body: { email: `deploy-check-${randomBytes(4).toString('hex')}@streamsphere.test`, password: randomBytes(18).toString('base64'), displayName: 'Deployment Check', device },
});
check('register a synthetic account', reg.status === 201, `HTTP ${reg.status}`);
const token = reg.json.accessToken;
const cookie = reg.headers.get('set-cookie') ?? '';
check('session cookie is HttpOnly and Secure', /httponly/i.test(cookie) && /secure/i.test(cookie));
const title = (await call('/api/v1/catalog/titles/aurora-test-pattern', { token })).json;
const authorize = () => call('/api/v1/playback/authorize', { token, body: { titleId: title.id }, headers: key() });
const before = await authorize();
check('playback refused without a subscription', before.status === 403, `HTTP ${before.status} ${before.json?.error?.code ?? ''}`);
const checkout = await call('/api/v1/subscriptions/checkout', { token, body: { planCode: 'basic' }, headers: key() });
const ref = checkout.json?.paymentRef;
const paid = await call(`/api/v1/sandbox/payments/${ref}/complete`, { token, body: { outcome: 'succeed' } });
check('mock payment activates the subscription', paid.status === 200, `HTTP ${checkout.status}/${paid.status}`);
const play = await authorize();
check('playback authorised after subscribing', play.status === 201, `HTTP ${play.status}`);
const headers = { 'x-device-key': reg.json.device.key };
let url = new URL(play.json.manifestUrl, base);
let res = await call(url, { headers });
check('master manifest served', res.status === 200 && res.buffer.toString().startsWith('#EXTM3U'), `HTTP ${res.status}`);
const next = () => new URL(res.buffer.toString().split('\n').find((l) => l && !l.startsWith('#')).trim(), url);
url = next();
res = await call(url, { headers });
check('variant manifest served', res.status === 200, `HTTP ${res.status}`);
const segment = next();
res = await call(segment, { headers });
check('video segment served', res.status === 200 && res.buffer.length > 10000, `HTTP ${res.status}, ${res.buffer.length} bytes`);
const noKey = await call(segment);
check('segment refused without the device key', noKey.status === 403, `HTTP ${noKey.status}`);
const cancel = await call('/api/v1/subscriptions/cancel', { token, body: { immediately: true }, headers: key() });
check('subscription ended', cancel.status === 200, `HTTP ${cancel.status}`);
await new Promise((r) => setTimeout(r, 2500));
const replay = await call(segment, { headers });
check('old segment link refused after the subscription ends', replay.status === 403, `HTTP ${replay.status}`);
const again = await authorize();
check('new playback refused after the subscription ends', again.status === 403, `HTTP ${again.status} ${again.json?.error?.code ?? ''}`);
const internal = await call('/api/v1/internal/jobs/claim', { method: 'POST' });
check('internal endpoints hidden from the internet', internal.status === 404, `HTTP ${internal.status}`);
process.exitCode = failures ? 1 : 0;
