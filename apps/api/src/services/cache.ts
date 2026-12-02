/**
 * Cache and rate-limit counters. Redis when REDIS_URL is set; otherwise an in-process
 * fallback that is only correct for a single API instance. PostgreSQL stays authoritative
 * for sessions and revocation, so losing the cache never grants access.
 */
import { createClient } from 'redis';

export interface Cache {
  readonly kind: 'redis' | 'memory';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** Increments a fixed-window counter and returns the new value. */
  hit(key: string, windowSeconds: number): Promise<number>;
  healthy(): Promise<boolean>;
  close(): Promise<void>;
}

export class MemoryCache implements Cache {
  readonly kind = 'memory' as const;
  private readonly items = new Map<string, { value: string; expires: number }>();
  private read(key: string) {
    const item = this.items.get(key);
    if (item && item.expires > Date.now()) return item;
    this.items.delete(key);
    return undefined;
  }
  async get(key: string) {
    return this.read(key)?.value ?? null;
  }
  async set(key: string, value: string, ttlSeconds: number) {
    if (this.items.size > 10000) this.items.clear();
    this.items.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
  }
  async hit(key: string, windowSeconds: number) {
    const item = this.read(key);
    const next = Number(item?.value ?? 0) + 1;
    this.items.set(key, { value: String(next), expires: item?.expires ?? Date.now() + windowSeconds * 1000 });
    return next;
  }
  async healthy() {
    return true;
  }
  async close() {
    this.items.clear();
  }
}

class RedisCache implements Cache {
  readonly kind = 'redis' as const;
  private readonly fallback = new MemoryCache();
  constructor(private readonly client: ReturnType<typeof createClient>) {}
  async get(key: string) {
    return this.client.get(key).catch(() => this.fallback.get(key));
  }
  async set(key: string, value: string, ttlSeconds: number) {
    await this.client.set(key, value, { EX: ttlSeconds }).catch(() => this.fallback.set(key, value, ttlSeconds));
  }
  async hit(key: string, windowSeconds: number) {
    try {
      const count = await this.client.incr(key);
      if (count === 1) await this.client.expire(key, windowSeconds);
      return count;
    } catch {
      return this.fallback.hit(key, windowSeconds);
    }
  }
  async healthy() {
    return this.client.ping().then(
      () => true,
      () => false,
    );
  }
  async close() {
    await this.client.quit().catch(() => undefined);
  }
}

export async function createCache(redisUrl: string): Promise<Cache> {
  if (!redisUrl) return new MemoryCache();
  const client = createClient({ url: redisUrl, disableOfflineQueue: true, socket: { connectTimeout: 2000 } });
  client.on('error', () => undefined);
  await client.connect();
  return new RedisCache(client);
}
