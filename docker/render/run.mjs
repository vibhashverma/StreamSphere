/**
 * Runs the whole project inside one container, for a free single-service demo host.
 *   node docker/render/run.mjs bake    (image build: creates the database and processes the test clips)
 *   node docker/render/run.mjs start   (container start)
 * The database and media live inside the container, so every restart returns to the baked demo data.
 * Secrets are random per start. Only the web port is reachable from outside.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = '/app';
const PGDATA = join(ROOT, '.local/pgdata');
const mode = process.argv[2];
if (mode !== 'bake' && mode !== 'start') throw new Error('usage: run.mjs bake|start');

const pgBin = join('/usr/lib/postgresql', readdirSync('/usr/lib/postgresql')[0], 'bin');
const secret = () => randomBytes(32).toString('hex');
const port = process.env.PORT || '10000';
const password = mode === 'bake' ? secret() : process.env.SEED_PASSWORD || '';
if (password.length < 12) throw new Error('Set SEED_PASSWORD (at least 12 characters): it is the password of the demo accounts');

const env = {
  ...process.env,
  NODE_ENV: 'development', // like staging: keeps the labelled mock billing controls available
  BIND_HOST: '127.0.0.1',
  DATABASE_URL: 'postgres://app@127.0.0.1:5432/streamsphere',
  API_INTERNAL_URL: 'http://127.0.0.1:4600',
  RECO_URL: 'http://127.0.0.1:8600',
  WEB_ORIGIN: process.env.RENDER_EXTERNAL_URL || process.env.WEB_ORIGIN || `http://127.0.0.1:${port}`,
  JWT_SECRET: secret(),
  PLAYBACK_SIGNING_KEYS: `k1:${secret()}`,
  PLAYBACK_ACTIVE_KID: 'k1',
  WORKER_TOKEN: secret(),
  EDGE_TOKEN: secret(),
  RECO_TOKEN: secret(),
  PAYMENT_WEBHOOK_SECRET: secret(),
  SEED_PASSWORD: password,
  STORAGE_DRIVER: 'fs',
  STORAGE_FS_ROOT: '.local/storage',
  MAIL_SINK_DIR: '.local/mail',
  JOB_BACKOFF_SECONDS: '5',
  NEXT_TELEMETRY_DISABLED: '1',
};

const run = (command, args, cwd = ROOT) => {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
};

const children = [];
let stopping = false;
function service(name, command, args, cwd, extra = {}) {
  const child = spawn(command, args, { cwd: join(ROOT, cwd), env: { ...env, ...extra }, stdio: 'inherit' });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.error(`${name} stopped unexpectedly (${signal || code}); stopping the container so it restarts`);
    shutdown(1);
  });
  children.push(child);
}
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  spawnSync(join(pgBin, 'pg_ctl'), ['-D', PGDATA, '-m', 'fast', '-w', 'stop'], { stdio: 'inherit' });
  process.exit(code);
}
process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));

async function ready(url, seconds) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(5000) })).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${url} did not become ready`);
}

const startDatabase = () =>
  run(join(pgBin, 'pg_ctl'), [
    '-D', PGDATA, '-w', '-t', '300', '-l', '/tmp/postgres.log',
    '-o', '-c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp -c shared_buffers=16MB -c max_connections=30',
    'start',
  ]);

const node = process.execPath;
const small = { NODE_OPTIONS: '--max-old-space-size=128' };
const api = () => service('api', node, ['--import', 'tsx', 'src/server.ts'], 'apps/api', small);
const worker = () => service('worker', 'python', ['main.py'], 'apps/media-worker');

try {
  if (mode === 'bake') {
    run(join(pgBin, 'initdb'), ['-D', PGDATA, '-U', 'app', '--auth=trust', '-E', 'UTF8']);
    startDatabase();
    run(join(pgBin, 'createdb'), ['-h', '127.0.0.1', '-U', 'app', 'streamsphere']);
    run('python', ['media/generate.py']);
    run(node, ['--import', 'tsx', 'src/db/migrate.ts'], join(ROOT, 'apps/api'));
    api();
    await ready('http://127.0.0.1:4600/ready', 120);
    worker();
    // Asynchronous, so that the API can answer the worker while the seed waits for it.
    await new Promise((resolve, reject) => {
      const seed = spawn(node, ['--import', 'tsx', 'src/db/seed.ts'], { cwd: join(ROOT, 'apps/api'), env, stdio: 'inherit' });
      seed.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('seeding failed'))));
    });
    shutdown(0);
  } else {
    startDatabase();
    run(node, ['--import', 'tsx', 'src/db/demo-password.ts'], join(ROOT, 'apps/api'));
    api();
    await ready('http://127.0.0.1:4600/ready', 300);
    service('edge', node, ['--import', 'tsx', 'src/server.ts'], 'apps/edge', small);
    service('recommendations', 'python', ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8600', '--no-access-log'], 'apps/recommendations');
    worker();
    service('web', node, [join(ROOT, 'node_modules/next/dist/bin/next'), 'start', '-p', port, '-H', '0.0.0.0'], 'apps/web', {
      NODE_ENV: 'production',
      NODE_OPTIONS: '--max-old-space-size=160',
    });
  }
} catch (error) {
  console.error(error.message);
  spawnSync('tail', ['-n', '30', '/tmp/postgres.log'], { stdio: 'inherit' });
  shutdown(1);
}
