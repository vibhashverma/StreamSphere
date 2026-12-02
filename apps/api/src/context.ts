import { createLogger, createMetrics, type ObjectStorage } from '@streamsphere/shared/server';
import type { Config } from './config';
import type { Db } from './db/index';
import type { Cache } from './services/cache';

export interface Clock {
  now(): Date;
}

export interface Context {
  config: Config;
  db: Db;
  storage: ObjectStorage;
  cache: Cache;
  clock: Clock;
  log: ReturnType<typeof createLogger>;
  metrics: ReturnType<typeof createMetrics>;
}
