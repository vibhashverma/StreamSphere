import { expect, test, type Page, type APIRequestContext } from '@playwright/test';

const PASSWORD = process.env.SEED_PASSWORD || 'StreamSphere!Demo1';
const shot = (page: Page, name: string) => (process.env.EVIDENCE_DIR ? page.screenshot({ path: `${process.env.EVIDENCE_DIR}/${name}.png` }) : Promise.resolve(null));

async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}
async function staffToken(request: APIRequestContext, email: string) {
  const res = await request.post('/api/v1/auth/login', { data: { email, password: PASSWORD, device: { name: 'E2E staff', platform: 'web' } } });
  return (await res.json()).accessToken as string;
}
/** Each browser context is a new device. Release earlier ones so reruns stay inside the plan's device limit. */
async function releaseDevices(request: APIRequestContext, email: string) {
  const headers = { authorization: `Bearer ${await staffToken(request, email)}` };
  const devices = (await (await request.get('/api/v1/me/devices', { headers })).json()).data as { id: string; current?: boolean }[];
  for (const device of devices.filter((d) => !d.current)) await request.delete(`/api/v1/me/devices/${device.id}`, { headers });
}
const playing = (page: Page, seconds: number) => page.waitForFunction((s) => (document.querySelector('video')?.currentTime ?? 0) > s, seconds, { timeout: 30000 });

test('subscribe, play, resume, then lose access when the subscription lapses', async ({ page, request }) => {
  const email = `e2e-${Date.now()}@streamsphere.test`;
  await page.goto('/login');
  await page.getByRole('button', { name: 'Create a new account' }).click();
  await page.getByLabel('Name').fill('End To End');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Popular picks for new viewers' })).toBeVisible();
  await shot(page, 'home-new-user');

  await page.goto('/titles/aurora-test-pattern');
  await expect(page.getByText('Subscribe to watch this title')).toBeVisible();
  await shot(page, 'not-entitled-detail');
  await page.getByRole('link', { name: 'View plans' }).click();
  await page.getByRole('button', { name: 'Choose Premium' }).click();
  await expect(page.getByText('This is a mock payment provider')).toBeVisible();
  await shot(page, 'payment-sandbox');
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  await expect(page.getByRole('region', { name: 'Subscription' }).getByText('active')).toBeVisible();
  await shot(page, 'account-active-subscription');

  let manifest = '';
  page.on('request', (r) => {
    if (r.url().includes('/media/t/') && r.url().endsWith('master.m3u8')) manifest = r.url();
  });
  await page.goto('/titles/aurora-test-pattern');
  await page.getByRole('button', { name: '▶ Play' }).click();
  await playing(page, 6);
  await shot(page, 'player-playback');
  await page.locator('video').evaluate((v: HTMLVideoElement) => v.pause());
  await expect(page.getByText(/Progress saved at/)).toBeVisible();

  await page.reload();
  await expect(page.getByText(/Resumed from/)).toBeVisible();
  await playing(page, 6);
  await shot(page, 'player-resumed');

  // Subscription lapses (sandbox control used by support staff).
  const device = await page.evaluate(() => JSON.parse(localStorage.getItem('streamsphere.device')!));
  const copied = manifest;
  expect((await request.get(copied, { headers: { 'x-device-key': device.key } })).status()).toBe(200);
  const token = await staffToken(request, 'support@streamsphere.test');
  const headers = { authorization: `Bearer ${token}` };
  const found = await (await request.get(`/api/v1/support/users?q=${encodeURIComponent(email)}`, { headers })).json();
  const detail = await (await request.get(`/api/v1/support/users/${found.data[0].id}`, { headers })).json();
  await request.post(`/api/v1/sandbox/subscriptions/${detail.subscriptions[0].id}/simulate`, { headers, data: { event: 'lapse' } });

  await expect(page.getByRole('heading', { name: 'Subscription needed' })).toBeVisible({ timeout: 25000 });
  await shot(page, 'expired-mid-playback');
  await page.waitForTimeout(1500); // outlast the edge's one second positive cache
  const replay = await request.get(copied, { headers: { 'x-device-key': device.key } });
  expect(replay.status()).toBe(403);
});

test('a copied link is refused without the device key, and viewers cannot open staff screens', async ({ page, request }) => {
  await releaseDevices(request, 'viewer@streamsphere.test');
  await signIn(page, 'viewer@streamsphere.test');
  const wait = page.waitForRequest((r) => r.url().endsWith('master.m3u8'));
  await page.goto('/titles/fractal-voyage');
  await page.getByRole('button', { name: '▶ Play' }).click();
  const url = (await wait).url();
  await playing(page, 1);
  expect((await request.get(url)).status()).toBe(403);
  await page.goto('/admin');
  await expect(page.getByText('You do not have access to this page.')).toBeVisible();
  await shot(page, 'viewer-blocked-from-admin');
});

test('shows a recoverable error when segments fail mid-stream', async ({ page, request }) => {
  await releaseDevices(request, 'viewer@streamsphere.test');
  await signIn(page, 'viewer@streamsphere.test');
  await page.route('**/media/t/**/*.ts', (route) => route.abort('connectionfailed'));
  await page.goto('/titles/aurora-test-pattern');
  await page.getByRole('button', { name: '▶ Play' }).click();
  await expect(page.getByRole('heading', { name: 'Playback interrupted' })).toBeVisible({ timeout: 60000 });
  await shot(page, 'segment-failure');
  await page.unroute('**/media/t/**/*.ts');
  await page.getByRole('button', { name: 'Try again' }).click();
  await playing(page, 1);
});

test('content editors can publish and unpublish from the studio, and see why publishing is refused', async ({ page, request }) => {
  await releaseDevices(request, 'editor@streamsphere.test');
  await signIn(page, 'editor@streamsphere.test');

  await page.goto('/studio');
  await page.getByRole('link', { name: 'Unfinished Draft' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('Cannot publish');
  await expect(page.getByText('No such endpoint')).toHaveCount(0);

  await page.goto('/studio');
  await page.getByRole('link', { name: 'Colour Bars' }).click();
  await page.getByRole('button', { name: 'Unpublish' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unpublish' })).toBeVisible();
});

test('staff consoles load for their roles', async ({ browser }) => {
  for (const [email, path, heading, name] of [
    ['editor@streamsphere.test', '/studio', 'Content studio', 'content-studio'],
    ['ops@streamsphere.test', '/operations', 'Media operations', 'processing-job-dashboard'],
    ['support@streamsphere.test', '/support', 'Subscription support', 'support-search'],
    ['admin@streamsphere.test', '/admin', 'Administration', 'admin-overview'],
  ] as const) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, email);
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await page.waitForTimeout(1500);
    await shot(page, name);
    await context.close();
  }
});
