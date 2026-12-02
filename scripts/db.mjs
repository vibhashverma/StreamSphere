/**
 * A private PostgreSQL cluster for this project in .local/pgdata, bound to 127.0.0.1 on
 * its own port. Existing PostgreSQL services and their databases are not touched.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { portBusy, readEnv, ROOT } from './lib.mjs';

const env = readEnv();
const url = new URL(env.DATABASE_URL ?? 'postgres://streamsphere@127.0.0.1:5470/streamsphere');
const port = Number(url.port || 5432);
const data = join(ROOT, '.local', 'pgdata');
const bin = env.PG_BIN || (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/18/bin' : '');
const tool = (name) => (bin ? join(bin, name) : name);
const running = () => existsSync(data) && spawnSync(tool('pg_ctl'), ['-D', data, 'status']).status === 0;

async function start() {
  if (!existsSync(join(data, 'PG_VERSION'))) {
    mkdirSync(join(ROOT, '.local'), { recursive: true });
    const pwfile = join(ROOT, '.local', 'pw.tmp');
    writeFileSync(pwfile, decodeURIComponent(url.password));
    try {
      execFileSync(tool('initdb'), ['-D', data, '-U', url.username, '-A', 'scram-sha-256', `--pwfile=${pwfile}`, '-E', 'UTF8', '--no-locale'], { stdio: 'ignore' });
    } finally {
      rmSync(pwfile, { force: true });
    }
    appendFileSync(join(data, 'postgresql.conf'), `\nlisten_addresses = '127.0.0.1'\nport = ${port}\nshared_buffers = 64MB\nmax_connections = 60\n`);
  }
  if (!running()) {
    if (await portBusy(port)) throw new Error(`Port ${port} is in use by another process; change DATABASE_URL`);
    // stdio must be ignored: the postmaster would otherwise keep our pipes open on Windows.
    const started = spawnSync(tool('pg_ctl'), ['-D', data, '-l', join(ROOT, '.local', 'postgres.log'), '-w', 'start'], { stdio: 'ignore' });
    if (started.status !== 0) throw new Error('PostgreSQL did not start; see .local/postgres.log');
  }
  const pg = createRequire(join(ROOT, 'apps/api/package.json'))('pg');
  const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString() });
  await admin.connect();
  for (const name of [url.pathname.slice(1), `${url.pathname.slice(1)}_test`]) {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [name]);
    if (!found.rowCount) await admin.query(`CREATE DATABASE "${name.replace(/[^a-z0-9_]/gi, '')}"`);
  }
  await admin.end();
  console.log(`PostgreSQL ready on 127.0.0.1:${port}`);
}

const command = process.argv[2];
if (command === 'start') await start();
else if (command === 'stop') {
  if (running()) spawnSync(tool('pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
  console.log('PostgreSQL stopped');
} else {
  console.error('usage: node scripts/db.mjs start|stop');
  process.exit(1);
}
