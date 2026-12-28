import type { Fetched, PlayaClient } from "./client.js";
import { PlayaApiError } from "./errors.js";
import type { PlayaResource, PlayaResources } from "./schemas.js";

export interface PlayaCacheOptions {
  /** Serve a cached result without refetching for this long. Default 1 hour. */
  freshMs?: number;
  /** After `freshMs`, keep serving a cached result while refetches fail, up to this age. Default 24 hours. */
  maxAgeMs?: number;
  /** After a failed refetch, wait this long before trying again. Default 30 s. */
  retryAfterErrorMs?: number;
  /** Most cached results. Also the most concurrent fetches. Default 6. */
  maxEntries?: number;
  /** Total response bytes kept. Oldest entries are evicted first. Default 32 MiB. */
  maxBytes?: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

export interface CachedResult {
  /** When the data was fetched from the API (ISO 8601). */
  fetchedAt: string;
  /** True when this is an older result served because a refetch failed or is backing off. */
  stale: boolean;
}

interface Entry {
  items: unknown[];
  bytes: number;
  fetchedAt: number;
  retryAt: number;
}

/**
 * An in-memory cache in front of `PlayaClient`, for servers that answer many requests from one
 * slow, rate-limited upstream. Concurrent requests for the same key share one fetch. When the API
 * fails, a result younger than `maxAgeMs` is served with `stale: true` instead of an error.
 * Results are deep-copied, so callers cannot change what the next caller sees.
 */
export class PlayaCache {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<Entry>>();
  private readonly options: Required<PlayaCacheOptions>;

  constructor(
    private readonly client: PlayaClient,
    options: PlayaCacheOptions = {},
  ) {
    this.options = {
      freshMs: 60 * 60 * 1000,
      maxAgeMs: 24 * 60 * 60 * 1000,
      retryAfterErrorMs: 30_000,
      maxEntries: 6,
      maxBytes: 32 * 1024 * 1024,
      now: Date.now,
      ...options,
    };
  }

  async list<R extends PlayaResource>(
    resource: R,
    year: number,
  ): Promise<CachedResult & { items: PlayaResources[R][] }> {
    const { items, ...status } = await this.read(`${resource}:year:${year}`, () =>
      this.client.fetchList(resource, year),
    );
    return { items: items as PlayaResources[R][], ...status };
  }

  async get<R extends PlayaResource>(
    resource: R,
    uid: string,
  ): Promise<CachedResult & { item: PlayaResources[R] | null }> {
    const { items, ...status } = await this.read(`${resource}:uid:${uid}`, () =>
      this.client.fetchRecord(resource, uid),
    );
    return { item: (items[0] as PlayaResources[R] | undefined) ?? null, ...status };
  }

  clear(): void {
    this.entries.clear();
    this.pending.clear();
  }

  private async read(key: string, load: () => Promise<Fetched<unknown>>): Promise<CachedResult & { items: unknown[] }> {
    const now = this.options.now();
    const old = this.entries.get(key);
    const age = old ? now - old.fetchedAt : Number.POSITIVE_INFINITY;
    let entry = old;
    let stale = age >= this.options.freshMs;
    const backingOff = old !== undefined && age < this.options.maxAgeMs && old.retryAt > now;

    if (!old || (stale && !backingOff)) {
      try {
        entry = await this.refresh(key, load);
        stale = false;
      } catch (error) {
        if (!old || this.options.now() - old.fetchedAt >= this.options.maxAgeMs) throw error;
        old.retryAt = this.options.now() + this.options.retryAfterErrorMs;
        entry = old;
        stale = true;
      }
    }
    if (!entry) throw new PlayaApiError("Data unavailable", "unavailable");
    return { items: structuredClone(entry.items), fetchedAt: new Date(entry.fetchedAt).toISOString(), stale };
  }

  private refresh(key: string, load: () => Promise<Fetched<unknown>>): Promise<Entry> {
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;
    if (this.pending.size >= this.options.maxEntries) {
      return Promise.reject(new PlayaApiError("Too many requests in flight; retry shortly", "busy"));
    }
    const flight = load()
      .then(({ items, bytes }) => {
        const next: Entry = { items, bytes, fetchedAt: this.options.now(), retryAt: 0 };
        this.store(key, next);
        return next;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, flight);
    return flight;
  }

  /** Insert, evicting the oldest entries until both the count and byte budgets fit. */
  private store(key: string, next: Entry): void {
    this.entries.delete(key);
    let total = [...this.entries.values()].reduce((sum, e) => sum + e.bytes, 0);
    while (this.entries.size >= this.options.maxEntries || total + next.bytes > this.options.maxBytes) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      total -= this.entries.get(oldest.value)?.bytes ?? 0;
      this.entries.delete(oldest.value);
    }
    this.entries.set(key, next);
  }
}
