import { z } from "zod";

import { PlayaApiError } from "./errors.js";
import { MIN_YEARS, type PlayaResource, type PlayaResources, resourceSchemas } from "./schemas.js";

export interface PlayaClientOptions {
  apiKey: string;
  /** Default `https://api.burningman.org`. */
  baseUrl?: string;
  /** Default 10000. */
  timeoutMs?: number;
  /** A response larger than this is cancelled mid-stream. Default 10 MiB. */
  maxResponseBytes?: number;
  /** Defaults to the global `fetch`, read per call. */
  fetch?: typeof fetch;
}

/** A validated result and the byte size of the response it came from. */
export interface Fetched<T> {
  items: T[];
  bytes: number;
}

const MAX_YEAR = 2100;
const UID = /^[A-Za-z0-9_-]{1,200}$/;

/**
 * Unofficial client for the public API at api.burningman.org. Bring your own API key.
 *
 * Every response is size-bounded, validated with zod, checked against what was asked for (a year
 * list holds only that year; a detail is the requested uid), and de-duplicated by uid.
 */
export class PlayaClient {
  private readonly options: Required<Omit<PlayaClientOptions, "fetch">> & Pick<PlayaClientOptions, "fetch">;

  constructor(options: PlayaClientOptions) {
    if (!options.apiKey) throw new PlayaApiError("API key is not configured", "invalid_input");
    this.options = {
      baseUrl: "https://api.burningman.org",
      timeoutMs: 10_000,
      maxResponseBytes: 10 * 1024 * 1024,
      ...options,
    };
  }

  /** Every record of `resource` for `year`. */
  async list<R extends PlayaResource>(resource: R, year: number): Promise<PlayaResources[R][]> {
    return (await this.fetchList(resource, year)).items;
  }

  /** One record by uid, or `null` when the API has no such record. */
  async get<R extends PlayaResource>(resource: R, uid: string): Promise<PlayaResources[R] | null> {
    return (await this.fetchRecord(resource, uid)).items[0] ?? null;
  }

  /** `list` plus the response size, for caches that budget by bytes. */
  fetchList<R extends PlayaResource>(resource: R, year: number): Promise<Fetched<PlayaResources[R]>> {
    assertYear(resource, year);
    return this.download(resource, year);
  }

  /** `get` plus the response size. A missing record is an empty `items`. */
  fetchRecord<R extends PlayaResource>(resource: R, uid: string): Promise<Fetched<PlayaResources[R]>> {
    assertUid(resource, uid);
    return this.download(resource, uid);
  }

  private async download<R extends PlayaResource>(
    resource: R,
    lookup: number | string,
  ): Promise<Fetched<PlayaResources[R]>> {
    const detail = typeof lookup === "string";
    const path = detail ? `/api/${resource}/${encodeURIComponent(lookup)}` : `/api/${resource}?year=${lookup}`;
    let response: Response;
    // A plain timer rather than AbortSignal.timeout(), so fake timers in callers' tests control it.
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.options.timeoutMs);
    try {
      const doFetch = this.options.fetch ?? globalThis.fetch;
      response = await doFetch(`${this.options.baseUrl}${path}`, {
        headers: { "X-API-Key": this.options.apiKey, Accept: "application/json" },
        signal: controller.signal,
        redirect: "error",
        cache: "no-store",
      });
    } catch {
      throw new PlayaApiError(
        timedOut ? "API request timed out" : "API request failed",
        timedOut ? "timeout" : "network",
      );
    } finally {
      clearTimeout(timer);
    }

    if (detail && response.status === 404) {
      await response.body?.cancel();
      return { items: [], bytes: 0 };
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new PlayaApiError(`API unavailable (${response.status})`, "unavailable", response.status);
    }

    const { text, bytes } = await this.readBounded(response);
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new PlayaApiError("API returned invalid JSON", "invalid_payload");
    }
    const schema = z.array(resourceSchemas[resource]);
    const parsed = schema.safeParse(detail ? [payload] : payload);
    const matches = (item: { uid: string; year: number }) =>
      detail ? item.uid === lookup && isYearInRange(resource, item.year) : item.year === lookup;
    if (!parsed.success || !parsed.data.every(matches)) {
      throw new PlayaApiError("API returned a payload that does not match the request", "invalid_payload");
    }
    const unique = [...new Map(parsed.data.map((item) => [item.uid, item])).values()];
    return { items: unique as PlayaResources[R][], bytes };
  }

  private async readBounded(response: Response): Promise<{ text: string; bytes: number }> {
    const limit = this.options.maxResponseBytes;
    const tooLarge = () => new PlayaApiError("API response exceeds the size limit", "too_large");
    if (Number(response.headers.get("content-length")) > limit) {
      await response.body?.cancel();
      throw tooLarge();
    }
    const reader = response.body?.getReader();
    if (!reader) throw new PlayaApiError("API returned no body", "invalid_payload");
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
    const buffer = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
      buffer.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { text: new TextDecoder().decode(buffer), bytes };
  }
}

function isYearInRange(resource: PlayaResource, year: number): boolean {
  return Number.isInteger(year) && year >= MIN_YEARS[resource] && year <= MAX_YEAR;
}

function assertYear(resource: PlayaResource, year: number): void {
  if (!(resource in resourceSchemas) || !isYearInRange(resource, year)) {
    throw new PlayaApiError(`Invalid year ${year} for ${resource}`, "invalid_input");
  }
}

/** Event uids vary in length; art, camp and vehicle uids are 18 characters. */
function assertUid(resource: PlayaResource, uid: string): void {
  if (!(resource in resourceSchemas) || !UID.test(uid) || (resource !== "event" && uid.length !== 18)) {
    throw new PlayaApiError(`Invalid ${resource} uid`, "invalid_input");
  }
}
