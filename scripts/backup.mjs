/**
 * Backup and verified restore of the database and (filesystem) media storage.
 *   node scripts/backup.mjs backup [dir]
 *   node scripts/backup.mjs verify <dir>   restores into a scratch database, compares, then drops it
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { readEnv, ROOT } from './lib.mjs';

const env = readEnv();
const url = new URL(env.DATABASE_URL);
const bin = env.PG_BIN || (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/18/bin' : '');
const tool = (name) => (bin ? join(bin, name) : name);
const pg = createRequire(join(ROOT, 'apps/api/package.json'))('pg');
const pgEnv = { ...process.env, PGPASSWORD: decodeURIComponent(url.password) };
const connection = ['-h', url.hostname, '-p', url.port || '5432', '-U', url.username];
const storage = resolve(ROOT, env.STORAGE_FS_ROOT || '.local/storage');
const at = (name) => Object.assign(new URL(url), { pathname: `/${name}` }).toString();

async function query(database, sql) {
  const client = new pg.Client({ connectionString: at(database) });
  await client.connect();
  try {
    return (await client.query(sql)).rows;
  } finally {
    await client.end();
  }
}
async function counts(database) {
  const tables = await query(database, "SELECT table_name AS t FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1");
  const result = {};
  for (const { t } of tables) result[t] = (await query(database, `SELECT count(*)::int AS n FROM "${t}"`))[0].n;
  return result;
}
function files(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), base) : [relative(base, join(dir, e.name)).replace(/\\/g, '/')]));
}
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

async function backup(target) {
  mkdirSync(target, { recursive: true });
  const started = Date.now();
  const rows = await counts(url.pathname.slice(1));
  execFileSync(tool('pg_dump'), [...connection, '-Fc', '--no-owner', '-f', join(target, 'database.dump'), url.pathname.slice(1)], { env: pgEnv });
  cpSync(storage, join(target, 'storage'), { recursive: true });
  const objects = Object.fromEntries(files(join(target, 'storage')).map((f) => [f, digest(join(target, 'storage', f))]));
  const manifest = { createdAt: new Date().toISOString(), counts: rows, dumpSha256: digest(join(target, 'database.dump')), objects };
  writeFileSync(join(target, 'manifest.json'), JSON.stringify(manifest, null, 1));
  console.log(`Backup written ${manifest.createdAt}: ${relative(ROOT, target)}`);
  console.log(`  database dump ${statSync(join(target, 'database.dump')).size} bytes, ${Object.keys(rows).length} tables`);
  console.log(`  media objects ${Object.keys(objects).length}; took ${Date.now() - started} ms`);
}

async function verify(source) {
  const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));
  const problems = [];
  const started = Date.now();
  if (digest(join(source, 'database.dump')) !== manifest.dumpSha256) problems.push('database dump checksum differs');
  for (const [name, sum] of Object.entries(manifest.objects)) {
    const path = join(source, 'storage', name);
    if (!existsSync(path) || digest(path) !== sum) problems.push(`object differs: ${name}`);
  }
  const scratch = `streamsphere_restore_${process.pid}`;
  await query('postgres', `CREATE DATABASE ${scratch}`);
  try {
    execFileSync(tool('pg_restore'), [...connection, '--no-owner', '--exit-on-error', '-d', scratch, join(source, 'database.dump')], { env: pgEnv });
    const restored = await counts(scratch);
    for (const [table, n] of Object.entries(manifest.counts)) if (restored[table] !== n) problems.push(`${table}: expected ${n} rows, restored ${restored[table]}`);
    // Every ready asset in the restored database must have its media in the restored storage.
    const assets = await query(scratch, "SELECT output_prefix FROM media_assets WHERE status='ready' AND output_prefix IS NOT NULL");
    for (const a of assets) if (!manifest.objects[`${a.output_prefix}/master.m3u8`]) problems.push(`missing media for ${a.output_prefix}`);
    const triggers = await query(scratch, 'SELECT count(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal');
    console.log(`Restored into scratch database: ${Object.keys(restored).length} tables, ${Object.values(restored).reduce((x, y) => x + y, 0)} rows, ${triggers[0].n} triggers`);
    console.log(`Checked ${Object.keys(manifest.objects).length} media object checksums and ${assets.length} ready assets`);
  } finally {
    await query('postgres', `DROP DATABASE ${scratch}`);
  }
  console.log(`Restore verification ${problems.length ? 'FAILED' : 'PASSED'} in ${Date.now() - started} ms`);
  problems.slice(0, 20).forEach((p) => console.log(`  ${p}`));
  process.exit(problems.length ? 1 : 0);
}

const [command, dir] = process.argv.slice(2);
if (command === 'backup') await backup(resolve(ROOT, dir || `.local/backups/${new Date().toISOString().replace(/[:.]/g, '-')}`));
else if (command === 'verify' && dir) await verify(resolve(ROOT, dir));
else {
  console.error('usage: node scripts/backup.mjs backup [dir] | verify <dir>');
  process.exit(1);
}
