/**
 * Mutation check of the key guards: disable one guard at a time, run the tests that should
 * notice, and require them to FAIL. The source file is restored after every mutation.
 *   node scripts/mutation-check.mjs [--out file]
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROOT } from './lib.mjs';

const TOKEN = 'packages/shared/src/playbackToken.ts';
const SERVICE = 'apps/api/src/modules/playback/service.ts';
const WEBHOOK = 'apps/api/src/modules/payments/webhook.ts';
const API = ['apps/api', 'tests/capstone.test.ts'];

const mutations = [
  {
    guard: 'Token signature verification',
    file: TOKEN,
    from: "return { ok: false, reason: 'bad_signature' };\n  }",
    to: '/* mutated */\n  }',
    tests: API,
  },
  { guard: 'Token expiry', file: TOKEN, from: "if (nowSeconds >= claims.exp + skewSeconds) return { ok: false, reason: 'expired' };", to: '', tests: API },
  {
    guard: 'Edge device-key binding',
    file: 'apps/edge/src/app.ts',
    from: "if (!key || given.length !== expected.length || !timingSafeEqual(given, expected)) return refuse(res, 403, 'device_mismatch');",
    to: 'void timingSafeEqual; void given; void expected;',
    tests: API,
  },
  {
    guard: 'Edge honours the session check',
    file: 'apps/edge/src/app.ts',
    from: "if (!state.active) return refuse(res, 403, 'session_inactive', state.reason ?? 'session_inactive');",
    to: '',
    tests: API,
  },
  {
    guard: 'Entitlement re-check during edge introspection',
    file: SERVICE,
    from: '// Re-evaluated here so a lapsed subscription is refused even if no event or sweeper has run yet.\n    const access = await evaluateAccess(client, session.user_id, session.title_id, now);\n    if (!access.ok || access.asset.assetId !== session.asset_id) {',
    to: 'const access = await evaluateAccess(client, session.user_id, session.title_id, now);\n    if (!access.ok && Number.isNaN(0) && access.code) {',
    tests: API,
  },
  {
    guard: 'Entitlement expiry time bound',
    file: 'apps/api/src/modules/entitlements/access.ts',
    from: 'AND valid_from <= $2 AND valid_until > $2), 0) AS tier',
    to: 'AND valid_from <= $2), 0) AS tier',
    tests: API,
  },
  {
    guard: 'Per-user row lock for stream and device limits',
    file: SERVICE,
    from: "await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user.id]);",
    to: '',
    tests: ['apps/api', 'tests/playback.test.ts'],
  },
  {
    guard: 'Progress ordering rule',
    file: SERVICE,
    from: 'WHERE EXCLUDED.session_started_at > w.session_started_at\n          OR (EXCLUDED.session_started_at = w.session_started_at AND EXCLUDED.seq > w.seq)',
    to: 'WHERE true',
    tests: ['apps/api', 'tests/playback.test.ts'],
  },
  {
    guard: 'Webhook signature verification',
    file: WEBHOOK,
    from: "return timingSafeEqual(expected, Buffer.from(match[2]!, 'hex'));",
    to: 'void timingSafeEqual; void expected; return true;',
    tests: API,
  },
  {
    guard: 'Webhook event de-duplication',
    file: WEBHOOK,
    from: 'if (seen) return { received: true, duplicate: true, outcome: seen.outcome };',
    to: '',
    tests: API,
  },
  {
    guard: 'Job lease fencing on completion',
    file: 'apps/api/src/modules/media/jobs.ts',
    from: "if (current.status !== 'running' || current.lease_token !== result.leaseToken) throw leaseLost();",
    to: '',
    also: { from: "if (job!.status !== 'running' || job!.lease_token !== result.leaseToken) throw leaseLost();", to: '' },
    tests: ['apps/api', 'tests/media.test.ts'],
  },
  {
    guard: 'Server-side permission check',
    file: 'apps/api/src/http/router.ts',
    from: 'if (def.permission && !user.permissions.includes(def.permission)) {',
    to: 'if (def.permission && !user.permissions) {',
    tests: API,
  },
];

const vitest = join(ROOT, 'node_modules/vitest/vitest.mjs');
const run = ([cwd, file]) =>
  spawnSync(process.execPath, [vitest, 'run', file], { cwd: join(ROOT, cwd), encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, timeout: 300000 });
const summary = (output) => /^\s*Tests\s+(.*)$/m.exec(output)?.[1]?.trim() ?? 'no test summary';

const report = [`Mutation check ${new Date().toISOString()}`, 'A guard is KILLED (good) when disabling it makes at least one test fail.', ''];
let survived = 0;

for (const suite of [...new Set(mutations.map((m) => m.tests.join(' ')))]) {
  const result = run(suite.split(' '));
  report.push(`baseline ${suite}: exit ${result.status}, ${summary(result.stdout)}`);
  if (result.status !== 0) {
    console.error(report.join('\n'), result.stdout);
    throw new Error('Baseline must pass before mutating');
  }
}
report.push('');

for (const m of mutations) {
  const path = join(ROOT, m.file);
  const original = readFileSync(path, 'utf8');
  let mutated = original;
  for (const change of [m, ...(m.also ? [m.also] : [])]) {
    if (!mutated.includes(change.from)) throw new Error(`${m.guard}: guard text not found in ${m.file}`);
    mutated = mutated.replace(change.from, () => change.to);
  }
  let result;
  try {
    writeFileSync(path, mutated);
    result = run(m.tests);
  } finally {
    writeFileSync(path, original);
  }
  // Only a genuine assertion failure counts; a mutation that merely breaks compilation proves nothing.
  const killed = result.status !== 0 && /\d+ failed/.test(summary(result.stdout));
  if (!killed) survived += 1;
  const failing = [...result.stdout.matchAll(/^\s*[×✗]\s+(.*?)(?:\s+\d+ms)?$/gm)].map((x) => x[1]).slice(0, 4);
  report.push(
    `${killed ? 'KILLED  ' : 'SURVIVED'} ${m.guard}`,
    `         file: ${m.file}`,
    `         tests: ${m.tests[1]} -> ${summary(result.stdout)}`,
    ...failing.map((f) => `         failed: ${f}`),
  );
  console.log(`${killed ? 'KILLED  ' : 'SURVIVED'} ${m.guard}`);
}

report.push('', `${mutations.length - survived}/${mutations.length} mutations killed`);
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;
if (out) {
  mkdirSync(dirname(join(ROOT, out)), { recursive: true });
  writeFileSync(join(ROOT, out), report.join('\n') + '\n');
}
console.log(report.join('\n'));
process.exit(survived ? 1 : 0);
