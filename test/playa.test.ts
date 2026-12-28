import { describe, expect, it, vi } from "vitest";

import { PlayaApiError, PlayaCache, PlayaClient } from "../src/index.js";

const ART_UID = "a1XVI000001abcDEF2";
const art = (uid: string, year = 2025) => ({ uid, name: `Art ${uid}`, year });

type Reply = { status?: number; body?: unknown; raw?: string; headers?: Record<string, string> } | Error;

function fakeFetch(replies: Reply[]) {
  const calls: { url: string; key?: string }[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(url), key: headers["X-API-Key"] });
    const reply = replies.shift();
    if (!reply) throw new Error("unexpected request");
    if (reply instanceof Error) throw reply;
    const text = reply.raw ?? JSON.stringify(reply.body);
    return new Response(text, { status: reply.status ?? 200, headers: reply.headers });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const make = (replies: Reply[], extra: object = {}) => {
  const f = fakeFetch(replies);
  return { client: new PlayaClient({ apiKey: "k", fetch: f.fetch, ...extra }), calls: f.calls };
};

describe("PlayaClient", () => {
  it("lists a year with the API key header and de-duplicates by uid", async () => {
    const { client, calls } = make([{ body: [art("x".repeat(18)), art("x".repeat(18)), art("y".repeat(18))] }]);
    expect(await client.list("art", 2025)).toHaveLength(2);
    expect(calls[0]).toEqual({ url: "https://api.burningman.org/api/art?year=2025", key: "k" });
  });

  it("rejects a list containing another year", async () => {
    const { client } = make([{ body: [art("x".repeat(18), 2024)] }]);
    await expect(client.list("art", 2025)).rejects.toMatchObject({ code: "invalid_payload" });
  });

  it("gets one record, and returns null on 404", async () => {
    const { client } = make([{ body: art(ART_UID) }, { status: 404, raw: "" }]);
    expect(await client.get("art", ART_UID)).toMatchObject({ uid: ART_UID });
    expect(await client.get("art", ART_UID)).toBeNull();
  });

  it("rejects a detail whose uid is not the one requested", async () => {
    const { client } = make([{ body: art("z".repeat(18)) }]);
    await expect(client.get("art", ART_UID)).rejects.toMatchObject({ code: "invalid_payload" });
  });

  it("validates input before any request", async () => {
    const { client, calls } = make([]);
    await expect(client.list("art", 2014)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.get("camp", "short")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.get("event", "../etc")).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls).toHaveLength(0);
  });

  it("stops reading a response over the size limit", async () => {
    const big = make([{ body: [art("x".repeat(18))] }], { maxResponseBytes: 10 });
    await expect(big.client.list("art", 2025)).rejects.toMatchObject({ code: "too_large" });
    const declared = make([{ body: [], headers: { "content-length": "99999" } }], { maxResponseBytes: 10 });
    await expect(declared.client.list("art", 2025)).rejects.toMatchObject({ code: "too_large" });
  });

  it("keeps the key and upstream body out of error messages", async () => {
    const { client } = make([{ status: 503, raw: "secret upstream detail" }, new TypeError("connect ECONNREFUSED k")]);
    const unavailable = await client.list("art", 2025).catch((e: PlayaApiError) => e);
    expect(unavailable).toMatchObject({ code: "unavailable", status: 503, message: "API unavailable (503)" });
    const network = await client.list("art", 2025).catch((e: PlayaApiError) => e);
    expect(network).toMatchObject({ code: "network", message: "API request failed" });
  });

  it("times out under fake timers and reports code timeout", async () => {
    vi.useFakeTimers();
    try {
      const hang = vi.fn(
        (_url: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      );
      const client = new PlayaClient({ apiKey: "k", fetch: hang as unknown as typeof fetch, timeoutMs: 1000 });
      const outcome = expect(client.list("art", 2025)).rejects.toMatchObject({ code: "timeout" });
      await vi.advanceTimersByTimeAsync(1000);
      await outcome;
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses an empty API key", () => {
    expect(() => new PlayaClient({ apiKey: "" })).toThrow(PlayaApiError);
  });
});

describe("PlayaCache", () => {
  const setup = (replies: Reply[], opts: object = {}) => {
    let t = 0;
    const { client, calls } = make(replies);
    const cache = new PlayaCache(client, { now: () => t, ...opts });
    return { cache, calls, advance: (ms: number) => (t += ms) };
  };
  const HOUR = 60 * 60 * 1000;

  it("shares one fetch between concurrent callers and serves fresh hits from memory", async () => {
    const { cache, calls } = setup([{ body: [art("x".repeat(18))] }]);
    const [a, b] = await Promise.all([cache.list("art", 2025), cache.list("art", 2025)]);
    expect(a.items).toEqual(b.items);
    await cache.list("art", 2025);
    expect(calls).toHaveLength(1);
  });

  it("returns copies, so a caller cannot change the cached data", async () => {
    const { cache } = setup([{ body: [art("x".repeat(18))] }]);
    const first = await cache.list("art", 2025);
    (first.items[0] as { name: string }).name = "changed";
    expect((await cache.list("art", 2025)).items[0]?.name).toBe(`Art ${"x".repeat(18)}`);
  });

  it("serves stale data when a refetch fails, backs off, then gives up after maxAge", async () => {
    const { cache, calls, advance } = setup([
      { body: [art("x".repeat(18))] },
      { status: 500, raw: "" },
      { status: 500, raw: "" },
    ]);
    await cache.list("art", 2025);
    advance(2 * HOUR);
    expect(await cache.list("art", 2025)).toMatchObject({ stale: true });
    expect(await cache.list("art", 2025)).toMatchObject({ stale: true });
    expect(calls).toHaveLength(2);
    advance(23 * HOUR);
    await expect(cache.list("art", 2025)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("evicts the oldest entry past maxEntries", async () => {
    const { cache, calls } = setup(
      [{ body: [art("a".repeat(18))] }, { body: [art("b".repeat(18), 2024)] }, { body: [art("a".repeat(18))] }],
      { maxEntries: 1 },
    );
    await cache.list("art", 2025);
    await cache.list("art", 2024);
    await cache.list("art", 2025);
    expect(calls).toHaveLength(3);
  });

  it("caches a missing record as null", async () => {
    const { cache, calls } = setup([{ status: 404, raw: "" }]);
    expect(await cache.get("art", ART_UID)).toMatchObject({ item: null, stale: false });
    await cache.get("art", ART_UID);
    expect(calls).toHaveLength(1);
  });
});
