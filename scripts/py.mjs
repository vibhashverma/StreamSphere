import { spawnSync } from 'node:child_process';
import { python, ROOT } from './lib.mjs';

process.exit(spawnSync(python(), process.argv.slice(2), { cwd: ROOT, stdio: 'inherit' }).status ?? 1);
