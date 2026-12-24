import "server-only";

/**
 * Small client for OpenF1 (and the MultiViewer circuit API) with a disk cache.
 *
 * Historical race data never changes once published, so every successful,
 * non-empty response is cached on disk forever. OpenF1's free tier is rate
 * limited, so requests are spaced out and 429s are retried with backoff.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

import { config } from "./config";
import { upstream } from "./errors";

const MIN_INTERVAL = 400; // ms between request starts (free tier: ~3 req/s)
const MAX_RETRIES = 5;
const TIMEOUT = 180_000;

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Shared by every route in the server process, so the pacing holds across them.
type Shared = { last: number; queue: Promise<void>; inflight: Map<string, Promise<unknown>> };
const g = globalThis as typeof globalThis & { __ghostPrixHttp?: Shared };
const shared: Shared = (g.__ghostPrixHttp ??= { last: 0, queue: Promise.resolve(), inflight: new Map() });

/** Wait for this request's turn: request starts are at least MIN_INTERVAL apart. */
function pace(): Promise<void> {
  const turn = shared.queue.then(async () => {
    const wait = shared.last + MIN_INTERVAL - Date.now();
    if (wait > 0) await sleep(wait);
    shared.last = Date.now();
  });
  shared.queue = turn.catch(() => {});
  return turn;
}

const isEmpty = (data: unknown) =>
  data == null || (Array.isArray(data) ? data.length === 0 : typeof data === "object" && Object.keys(data).length === 0);

/** Path and query only: error messages shouldn't carry the configured host. */
const shortUrl = (url: string) => {
  const u = new URL(url);
  return u.pathname + u.search;
};

async function fetchJson(url: string, emptyOk: boolean): Promise<unknown> {
  let delay = 2000;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    await pace();
    const t0 = Date.now();
    let resp: Response;
    try {
      resp = await fetch(url, {
        headers: { "User-Agent": "ghost-prix/0.1" },
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (err) {
      console.warn(`[openf1] request failed (${(err as Error).name}): ${shortUrl(url)}`);
      await sleep(delay);
      delay *= 2;
      continue;
    }
    console.info(`[openf1] ${resp.status} ${shortUrl(url)} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    if (resp.status === 429 || resp.status >= 500) {
      const retryAfter = Number(resp.headers.get("Retry-After"));
      await sleep(retryAfter > 0 ? retryAfter * 1000 : delay);
      delay *= 2;
      continue;
    }
    if (resp.status === 404 && emptyOk) return []; // OpenF1 answers 404 {"detail": "No results found."}
    if (resp.status !== 200) throw upstream(`${resp.status} from ${shortUrl(url)}`);
    return await resp.json();
  }
  throw upstream(`gave up after ${MAX_RETRIES} attempts: ${shortUrl(url)}`);
}

async function cached(url: string, emptyOk: boolean): Promise<unknown> {
  const file = path.join(config.cacheDir, `${createHash("sha256").update(url).digest("hex")}.json.gz`);
  try {
    return JSON.parse((await gunzipAsync(await readFile(file))).toString("utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`[openf1] unreadable cache file ${file}`, err);
  }
  const data = await fetchJson(url, emptyOk);
  if (!isEmpty(data)) {
    // never cache empty results: the data may not be published yet
    try {
      await mkdir(config.cacheDir, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmp, await gzipAsync(JSON.stringify(data)));
      await rename(tmp, file);
    } catch (err) {
      console.warn(`[openf1] could not write cache file ${file}`, err);
    }
  }
  return data;
}

/** GET a URL as JSON through the disk cache; concurrent calls for one URL share a request. */
export function getJson(url: string, emptyOk = false): Promise<unknown> {
  let p = shared.inflight.get(url);
  if (!p) {
    p = cached(url, emptyOk).finally(() => shared.inflight.delete(url));
    shared.inflight.set(url, p);
  }
  return p;
}

export type Row = Record<string, unknown>;

/**
 * GET an OpenF1 endpoint. `query` is a raw query string, so OpenF1's operator
 * syntax (e.g. `date>=...`) passes through unchanged.
 */
export async function openf1(endpoint: string, query: string): Promise<Row[]> {
  const data = await getJson(`${config.openf1Url}/${endpoint}?${query}`, true);
  return Array.isArray(data) ? (data as Row[]) : [];
}

export const multiviewer = (pathname: string) => getJson(`${config.multiviewerUrl}/${pathname}`);
