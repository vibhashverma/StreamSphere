/**
 * Regenerates documentation artefacts from the running, seeded stack so they match the code:
 * ER diagram sources, hot-path query plans, media sample input/output and API examples
 * (all tokens and keys replaced by dummies).
 *   node scripts/docs-generate.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readEnv, ROOT } from './lib.mjs';

const env = readEnv();
const pg = createRequire(join(ROOT, 'apps/api/package.json'))('pg');
const db = new pg.Client({ connectionString: env.DATABASE_URL });
await db.connect();
const q = async (sql, params) => (await db.query(sql, params)).rows;
const out = (path, text) => {
  mkdirSync(join(ROOT, path, '..'), { recursive: true });
  writeFileSync(join(ROOT, path), text);
};

// ER diagrams from the live catalogue
const columns = await q(`
  SELECT c.table_name AS t, c.column_name AS col, c.udt_name AS type,
    EXISTS (SELECT 1 FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage k USING (constraint_name, table_name)
            WHERE tc.constraint_type = 'PRIMARY KEY' AND k.table_name = c.table_name AND k.column_name = c.column_name) AS pk
  FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name <> 'schema_migrations'
  ORDER BY c.table_name, c.ordinal_position`);
const foreign = await q(`
  SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent,
    (SELECT string_agg(a.attname, ',') FROM unnest(con.conkey) k JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k) AS cols,
    (SELECT bool_or(NOT a.attnotnull) FROM unnest(con.conkey) k JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k) AS nullable
  FROM pg_constraint con WHERE contype = 'f' ORDER BY 1, 3`);
const tables = [...new Set(columns.map((c) => c.t))];
const isForeign = new Set(foreign.flatMap((f) => f.cols.split(',').map((c) => `${f.child}.${c}`)));
function entity(table, compact) {
  let own = columns.filter((c) => c.t === table);
  if (compact) own = own.filter((c) => c.pk || isForeign.has(`${table}.${c.col}`) || c.col === 'status').slice(0, 6);
  const lines = own.map((c) => `    ${c.type.replace(/^_/, 'arr_')} ${c.col}${c.pk ? ' PK' : isForeign.has(`${table}.${c.col}`) ? ' FK' : ''}`);
  return `  ${table} {\n${lines.join('\n')}\n  }`;
}
const relation = (f) => `  ${f.parent} ${f.nullable ? '|o' : '||'}--o{ ${f.child} : "${f.cols}"`;
const diagram = (list, compact) =>
  ['erDiagram', ...list.map((t) => entity(t, compact)), ...foreign.filter((f) => list.includes(f.child) && list.includes(f.parent)).map(relation)].join('\n') + '\n';
const groups = {
  'er-identity-billing': ['users', 'user_roles', 'roles', 'role_permissions', 'permissions', 'devices', 'refresh_tokens', 'plans', 'device_policies', 'subscriptions', 'subscription_events', 'entitlements', 'payments'],
  'er-content-media': ['titles', 'metadata_versions', 'categories', 'title_categories', 'genres', 'title_genres', 'availability_windows', 'media_assets', 'source_uploads', 'upload_chunks', 'processing_jobs', 'job_attempts', 'renditions', 'thumbnails'],
  'er-playback': ['users', 'devices', 'titles', 'media_assets', 'playback_sessions', 'watch_progress', 'watch_history', 'playlists', 'playlist_items'],
};
for (const [name, list] of Object.entries(groups)) out(`docs/diagrams/${name}.mmd`, diagram(list.filter((t) => tables.includes(t)), true));
out('docs/diagrams/er-full.mmd', diagram(tables, false));
const indexes = await q(`SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname NOT LIKE '%\\_pkey' ORDER BY tablename, indexname`);
out('docs/examples/indexes.sql', indexes.map((i) => `${i.indexdef};`).join('\n') + '\n');
console.log(`tables ${tables.length}, foreign keys ${foreign.length}, secondary indexes ${indexes.length}`);

// Query plans of the hot paths
const hot = [
  ['Live sessions of a user (stream limit)', "SELECT * FROM playback_sessions WHERE user_id=(SELECT id FROM users LIMIT 1) AND status IN ('authorized','active')"],
  ['Next claimable job', "SELECT * FROM processing_jobs WHERE (status='queued' AND run_after <= now()) OR (status='running' AND lease_expires_at <= now()) ORDER BY run_after LIMIT 1"],
  ['Watch history of a user', 'SELECT * FROM watch_history WHERE user_id=(SELECT id FROM users LIMIT 1) ORDER BY updated_at DESC LIMIT 20'],
  ['Entitled tier of a user', 'SELECT max(tier) FROM entitlements WHERE user_id=(SELECT id FROM users LIMIT 1) AND revoked_at IS NULL AND valid_until > now()'],
];
let plans = 'EXPLAIN ANALYZE on the small seeded local database. With tables this small the planner may choose sequential\nscans; the second plan of each pair disables them to show whether an index can serve the query. This is not a load test.\n';
for (const [name, sql] of hot) {
  for (const seqscan of ['on', 'off']) {
    await db.query(`SET enable_seqscan = ${seqscan}`);
    const rows = await q(`EXPLAIN (ANALYZE, COSTS OFF) ${sql}`);
    plans += `\n== ${name} (enable_seqscan=${seqscan})\n${rows.map((r) => r['QUERY PLAN']).join('\n')}\n`;
  }
}
out('evidence/assessment-03-media-database/query-plans.txt', plans);

// Real sample input and output of the media worker
const [job] = await q(`SELECT j.id, j.profile_version, u.filename, u.size_bytes, a.id AS asset, a.duration_ms, a.width, a.height, a.video_codec, a.audio_codec, a.transcoder
  FROM processing_jobs j JOIN media_assets a ON a.id = j.asset_id JOIN source_uploads u ON u.asset_id = a.id
  WHERE j.status = 'succeeded' ORDER BY u.filename LIMIT 1`);
const attempts = await q('SELECT attempt, outcome, error, log FROM job_attempts WHERE job_id=$1 ORDER BY attempt', [job.id]);
const renditions = await q('SELECT name, width, height, bitrate_kbps, segment_count FROM renditions WHERE asset_id=$1 ORDER BY height', [job.asset]);
const rejected = await q(`SELECT u.filename, j.status, t.attempt, t.outcome, t.error FROM processing_jobs j
  JOIN source_uploads u ON u.asset_id = j.asset_id JOIN job_attempts t ON t.job_id = j.id WHERE u.filename LIKE 'truncated%' ORDER BY t.attempt`);
const sample = {
  note: 'Read from the local database after the real worker processed synthetic clips',
  input: { filename: job.filename, sizeBytes: Number(job.size_bytes), profileVersion: job.profile_version },
  output: { metadata: { durationMs: job.duration_ms, width: job.width, height: job.height, videoCodec: job.video_codec, audioCodec: job.audio_codec }, transcoder: job.transcoder, renditions, attempts },
  rejectedInput: rejected,
};
out('evidence/assessment-05-python-media-processing/sample-input-output.json', JSON.stringify(sample, null, 2) + '\n');
await db.end();

// API examples from the running stack
const base = `http://127.0.0.1:${env.WEB_PORT || 3600}/api/v1`;
const password = env.SEED_PASSWORD || 'StreamSphere!Demo1';
async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const scrub = (value) =>
  JSON.parse(
    JSON.stringify(value)
      .replace(/\/media\/t\/[^/"]+\//g, '/media/t/DUMMY-PLAYBACK-TOKEN/')
      .replace(/"(token|accessToken|stepUpToken)":"[^"]+"/g, '"$1":"DUMMY-TOKEN"')
      .replace(/"key":"[^"]+"/g, '"key":"DUMMY-DEVICE-KEY"'),
  );
const auth = { authorization: 'Bearer DUMMY-TOKEN' };
const example = (name, request, response) => out(`docs/examples/${name}.json`, JSON.stringify({ request, response: scrub(response) }, null, 2) + '\n');
const signIn = async (email) => (await call('/auth/login', { method: 'POST', body: { email, password, device: { name: 'Docs', platform: 'web' } } })).body.accessToken;

const token = await signIn('viewer@streamsphere.test');
for (const d of (await call('/me/devices', { token })).body.data.filter((x) => !x.current)) await call(`/me/devices/${d.id}`, { method: 'DELETE', token });
const title = (await call('/catalog/titles/aurora-test-pattern', { token })).body;
const play = await call('/playback/authorize', { method: 'POST', token, body: { titleId: title.id }, headers: { 'idempotency-key': `docs-${Date.now()}` } });
const session = play.body.sessionId;
example('playback-authorize-api-example', { method: 'POST', path: '/api/v1/playback/authorize', headers: { ...auth, 'idempotency-key': 'example-key-0001' }, body: { titleId: title.id } }, play);
const progress = (body) => call(`/playback/sessions/${session}/progress`, { method: 'PUT', token, body });
example('progress-update-example', { method: 'PUT', path: '/api/v1/playback/sessions/{sessionId}/progress', headers: auth, body: { positionMs: 12000, seq: 1 } }, await progress({ positionMs: 12000, seq: 1 }));
example('error-validation-example', { method: 'PUT', path: '/api/v1/playback/sessions/{sessionId}/progress', headers: auth, body: { positionMs: -1, seq: 0 } }, await progress({ positionMs: -1, seq: 0 }));
await call(`/playback/sessions/${session}`, { method: 'DELETE', token });
example('error-session-ended-example', { method: 'POST', path: '/api/v1/playback/sessions/{sessionId}/heartbeat', headers: auth }, await call(`/playback/sessions/${session}/heartbeat`, { method: 'POST', token }));
const lapsed = await signIn('expired@streamsphere.test');
example(
  'error-subscription-expired-example',
  { method: 'POST', path: '/api/v1/playback/authorize', headers: { ...auth, 'idempotency-key': 'example-key-0002' }, body: { titleId: title.id } },
  await call('/playback/authorize', { method: 'POST', token: lapsed, body: { titleId: title.id }, headers: { 'idempotency-key': `docs-expired-${Date.now()}` } }),
);
example('error-forbidden-example', { method: 'GET', path: '/api/v1/admin/users', headers: auth }, await call('/admin/users', { token }));
example('recommendations-example', { method: 'GET', path: '/api/v1/me/recommendations', headers: auth }, await call('/me/recommendations', { token }));
console.log('examples written to docs/examples');
