# @prokizzle/playa-data

An unofficial, typed client for the Burning Man Project's public API at `api.burningman.org`: events, art installations, theme camps and mutant vehicles, by year or by uid.

> **Not affiliated with, endorsed by, or sponsored by the Burning Man Project.** This is an independent community library. You need your own API key from the Burning Man Project, and you are responsible for following its API terms of use, including its rules on attribution and naming.

```sh
npm install @prokizzle/playa-data
```

```ts
import { PlayaClient } from "@prokizzle/playa-data";

const playa = new PlayaClient({ apiKey: process.env.PLAYA_API_KEY! });

const events = await playa.list("event", 2025);
const camp = await playa.get("camp", "a1XVI000001abcDEF2"); // null when it does not exist
```

Resources: `event` (from 2009), `art` and `camp` (from 2015), `mv` for mutant vehicles (from 2026).

## What it checks

- **Input before any request.** Years outside a resource's range and malformed uids are rejected with code `invalid_input`, so caller input never shapes the URL.
- **Response size.** A response over `maxResponseBytes` (default 10 MiB) is cancelled mid-stream, even when `Content-Length` is missing.
- **Shape and intent.** Responses are validated with [zod](https://zod.dev). A year list must contain only that year, and a detail must be the uid you asked for, or it fails with `invalid_payload`. Duplicate uids are removed.
- **Safe errors.** Every failure is a `PlayaApiError` with a `code` (`invalid_input`, `unavailable`, `too_large`, `invalid_payload`, `network`, `timeout`, `busy`). Messages never include the API key, the request URL or the upstream body, so you can return them from a public endpoint.

Options: `baseUrl`, `timeoutMs` (default 10 s), `maxResponseBytes`, and `fetch`. Redirects are refused, so the key is never sent to another host.

## Caching

The upstream API is slow and rate-limited, and data for a year changes rarely. `PlayaCache` is an in-memory cache for servers that answer many requests from it:

```ts
import { PlayaCache, PlayaClient } from "@prokizzle/playa-data";

const cache = new PlayaCache(new PlayaClient({ apiKey }));

const { items, fetchedAt, stale } = await cache.list("art", 2025);
```

- Results are served from memory for `freshMs` (default 1 hour).
- Concurrent requests for the same key share one fetch. At most `maxEntries` fetches run at once; beyond that, calls fail with `busy`.
- When a refetch fails, the previous result is served with `stale: true` for up to `maxAgeMs` (default 24 hours), and the next attempt waits `retryAfterErrorMs` (default 30 s).
- Entries are evicted oldest first to stay within `maxEntries` (default 6) and `maxBytes` (default 32 MiB).
- Results are deep copies, so one caller cannot change what the next one sees.

The schemas (`playaEventSchema`, `playaArtSchema`, `playaCampSchema`, `playaMutantVehicleSchema`) are exported for validating data you store yourself.

## License

MIT
