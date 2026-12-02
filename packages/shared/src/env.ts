import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Loads the repo .env without overriding variables already set by the environment. */
export function loadDotEnv(path = join(REPO_ROOT, '.env')): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match && process.env[match[1]!] === undefined) process.env[match[1]!] = match[2];
  }
}

export function requireSecret(name: string): string {
  const value = process.env[name];
  if (!value || value.length < 32 || (process.env.NODE_ENV === 'production' && value.startsWith('replace-me'))) {
    throw new Error(`${name} must be set to a random value of at least 32 characters`);
  }
  return value;
}
