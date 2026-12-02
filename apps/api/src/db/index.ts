/**
 * Query layer: node-postgres with hand-written SQL. Chosen over an ORM because the
 * correctness of this system rests on row locks, SKIP LOCKED, partial unique indexes
 * and triggers, which should be visible in the code that relies on them.
 */
import pg from 'pg';

// Return bigint as a number: all bigint columns here are far below 2^53.
pg.types.setTypeParser(20, Number);

export type Db = pg.Pool;
export type Queryable = Pick<pg.PoolClient, 'query'>;

export function createPool(connectionString: string): Db {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
    idle_in_transaction_session_timeout: 15000,
  });
  pool.on('error', () => undefined); // a dropped idle connection must not crash the process
  return pool;
}

export async function tx<T>(db: Db, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function one<T = Record<string, any>>(db: Queryable, sql: string, values: unknown[] = []): Promise<T | undefined> {
  return (await db.query(sql, values)).rows[0] as T | undefined;
}

export async function many<T = Record<string, any>>(db: Queryable, sql: string, values: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, values)).rows as T[];
}
