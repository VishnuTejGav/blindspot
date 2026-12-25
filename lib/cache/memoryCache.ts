/**
 * Bounded in-memory LRU TTL cache for academic provider responses.
 * Keeps toggle/re-analysis responses fast and protects OpenAlex daily quotas.
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  createdAt: number;
}

export class MemoryCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;

  constructor(maxEntries = 200, defaultTtlMs = 1000 * 60 * 30) {
    this.maxEntries = maxEntries;
    this.defaultTtlMs = defaultTtlMs;
  }

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs?: number): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      } else {
        break;
      }
    }
    this.store.set(key, {
      value,
      createdAt: Date.now(),
      expiresAt: Date.now() + (ttlMs ?? this.defaultTtlMs),
    });
  }

  has(key: string): boolean {
    return this.get(key) !== null;
  }

  size(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }
}

// Shared module-level cache (survives across route invocations in same server process)
const globalForCache = globalThis as typeof globalThis & {
  __blindspotOpenAlexCache?: MemoryCache<unknown>;
};

export function getOpenAlexCache<T>(): MemoryCache<T> {
  if (!globalForCache.__blindspotOpenAlexCache) {
    globalForCache.__blindspotOpenAlexCache = new MemoryCache<unknown>(250, 1000 * 60 * 60);
  }
  return globalForCache.__blindspotOpenAlexCache as MemoryCache<T>;
}
