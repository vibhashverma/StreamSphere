/**
 * Runs the whole local stack without Docker:
 *   node scripts/stack.mjs [--no-web] [--dev-web]
 * Refuses to start if a port is taken. Ctrl+C stops everything it started.
 */
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { portBusy, python, readEnv, ROOT, waitFor } from './lib.mjs';

const env = readEnv();
if (!existsSync(join(ROOT, '.env'))) throw new Error('Run: node scripts/init-env.mjs');
const flags = new Set(process.argv.slice(2));
const ports = { api: +(env.API_PORT || 4600), edge: +(env.EDGE_PORT || 4610), recommendations: +(env.RECO_PORT || 8600), web: +(env.WEB_PORT || 3600) };
if (flags.has('--no-web')) delete ports.web;
for (const [name, port] of Object.entries(ports)) {
  if (await portBusy(port)) {
    console.error(`Port ${port} (${name}) is already in use. Stop that process or change the port in .env. Nothing was started.`);
    process.exit(1);
  }
}

const logs = join(ROOT, '.local', 'logs');
mkdirSync(logs, { recursive: true });
const stopFile = join(ROOT, '.local', 'stack.stop');
rmSync(stopFile, { force: true });
const children = [];
function start(name, command, args, cwd, extra = {}) {
  const child = spawn(command, args, { cwd, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = createWriteStream(join(logs, `${name}.log`));
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.on('exit', (code) => !stopping && console.error(`${name} exited with code ${code}; see .local/logs/${name}.log`));
  children.push(child);
}
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  setTimeout(() => process.exit(0), 1000);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// `node scripts/stack-stop.mjs` creates this file; useful when the stack runs in the background.
setInterval(() => existsSync(stopFile) && stop(), 500);

const node = process.execPath;
const tsx = join(ROOT, 'node_modules/tsx/dist/cli.mjs');
start('api', node, [tsx, 'src/server.ts'], join(ROOT, 'apps/api'));
await waitFor(`http://127.0.0.1:${ports.api}/ready`);
start('edge', node, [tsx, 'src/server.ts'], join(ROOT, 'apps/edge'));
start(
  'recommendations',
  python(),
  ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(ports.recommendations), '--no-access-log'],
  join(ROOT, 'apps/recommendations'),
);
start('worker', python(), ['main.py'], join(ROOT, 'apps/media-worker'));
await waitFor(`http://127.0.0.1:${ports.edge}/ready`);
await waitFor(`http://127.0.0.1:${ports.recommendations}/ready`);
if (ports.web) {
  const next = join(ROOT, 'node_modules/next/dist/bin/next');
  start('web', node, [next, flags.has('--dev-web') ? 'dev' : 'start', '-p', String(ports.web), '-H', '127.0.0.1'], join(ROOT, 'apps/web'));
  await waitFor(`http://127.0.0.1:${ports.web}/login`, 180);
}
writeFileSync(join(ROOT, '.local', 'stack.pid'), String(process.pid));
console.log(
  `StreamSphere is up: ${Object.entries(ports)
    .map(([n, p]) => `${n}=${p}`)
    .join(' ')}. Logs in .local/logs`,
);
