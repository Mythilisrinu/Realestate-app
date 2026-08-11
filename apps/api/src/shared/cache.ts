import { logger } from '../config/logger.js';

/**
 * A tiny in-process TTL cache behind an interface.
 *
 * Scope note: this is per-instance and therefore only correct for data where a
 * few seconds of staleness across pods is acceptable — similar-property lists,
 * city facets. It is deliberately an interface so that swapping in Redis for a
 * multi-instance deployment is a constructor change, not a refactor; nothing
 * outside this file knows which implementation it is talking to.
 *
 * Anything requiring read-your-writes consistency (a user's own listing after
 * an edit) must not be cached here.
 */
export interface CacheStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  delete(keyOrPrefix: string, options?: { prefix?: boolean }): Promise<void>;
}

interface Entry {
  value: unknown;
  expiresAt: number;
}

export class MemoryCacheStore implements CacheStore {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly maxEntries = 5_000) {}

  async get<T>(key: string): Promise<T | undefined> {
    const entry = this.entries.get(key);
    if (!entry) return undefined;

    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }

    // Re-insert to move the key to the tail: Map preserves insertion order, so
    // the head is always the least-recently-used key.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
    this.entries.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1_000 });
  }

  async delete(keyOrPrefix: string, options?: { prefix?: boolean }): Promise<void> {
    if (!options?.prefix) {
      this.entries.delete(keyOrPrefix);
      return;
    }
    for (const key of this.entries.keys()) {
      if (key.startsWith(keyOrPrefix)) this.entries.delete(key);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

export const cache: CacheStore = new MemoryCacheStore();

/** Read-through helper: `cached(key, 60, () => expensiveQuery())`. */
export async function cached<T>(
  key: string,
  ttlSeconds: number,
  producer: () => Promise<T>,
): Promise<T> {
  const hit = await cache.get<T>(key);
  if (hit !== undefined) return hit;

  const value = await producer();
  // A cache write must never fail the request it was meant to speed up.
  await cache.set(key, value, ttlSeconds).catch((error: unknown) => {
    logger.warn({ err: error, key }, 'Cache write failed');
  });
  return value;
}
