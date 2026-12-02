/** Forward-only SQL migrations, each in its own transaction, with checksum verification. */
import { loadDotEnv, REPO_ROOT, sha256 } from '@streamsphere/shared/server';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPool, many, tx, type Db } from './index';

export async function migrate(db: Db, directory = join(REPO_ROOT, 'database/migrations')): Promise<string[]> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
  const applied = new Map((await many<{ name: string; checksum: string }>(db, 'SELECT name, checksum FROM schema_migrations')).map((r) => [r.name, r.checksum]));
  const ran: string[] = [];
  for (const name of readdirSync(directory)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const sql = readFileSync(join(directory, name), 'utf8').replace(/\r\n/g, '\n');
    const checksum = sha256(sql);
    const previous = applied.get(name);
    if (previous) {
      if (previous !== checksum) throw new Error(`Migration ${name} was edited after being applied`);
      continue;
    }
    await tx(db, async (client) => {
      // Serialise concurrent migrators.
      await client.query('SELECT pg_advisory_xact_lock(727274)');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(name, checksum) VALUES ($1,$2)', [name, checksum]);
    });
    ran.push(name);
  }
  return ran;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  loadDotEnv();
  const db = createPool(process.env.DATABASE_URL ?? '');
  const ran = await migrate(db);
  console.log(ran.length ? `Applied: ${ran.join(', ')}` : 'Database is up to date');
  await db.end();
}
