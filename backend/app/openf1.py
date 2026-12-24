"""Small async client for OpenF1 (and the MultiViewer circuit API) with a disk cache.

Historical race data never changes once published, so every successful,
non-empty response is cached on disk forever. OpenF1's free tier is rate
limited, so requests are spaced out and 429s are retried with backoff.
"""

import asyncio
import gzip
import hashlib
import json
import logging
import time
from pathlib import Path
from typing import Any

import httpx

from .config import MULTIVIEWER_URL, OPENF1_URL

log = logging.getLogger("openf1")

OPENF1 = OPENF1_URL
MULTIVIEWER = MULTIVIEWER_URL
CACHE_DIR = Path(__file__).resolve().parent.parent / ".cache" / "http"

MIN_INTERVAL = 0.4  # seconds between request starts (free tier: ~3 req/s)
MAX_RETRIES = 5


class UpstreamError(RuntimeError):
    pass


class HttpCache:
    def __init__(self) -> None:
        self._client = httpx.AsyncClient(
            timeout=httpx.Timeout(180, connect=20),
            headers={"User-Agent": "f1-telemetry-replay/0.1"},
            follow_redirects=True,
        )
        self._key_locks: dict[str, asyncio.Lock] = {}
        self._pace = asyncio.Lock()
        self._last_start = 0.0
        CACHE_DIR.mkdir(parents=True, exist_ok=True)

    async def close(self) -> None:
        await self._client.aclose()

    async def openf1(self, endpoint: str, query: str) -> list[dict]:
        """GET an OpenF1 endpoint. `query` is a raw query string, so OpenF1's
        operator syntax (e.g. ``date>=...``) passes through unchanged."""
        data = await self.get_json(f"{OPENF1}/{endpoint}?{query}", empty_ok=True)
        return data if isinstance(data, list) else []

    async def get_json(self, url: str, empty_ok: bool = False) -> Any:
        key = hashlib.sha1(url.encode()).hexdigest()
        path = CACHE_DIR / f"{key}.json.gz"
        lock = self._key_locks.setdefault(key, asyncio.Lock())
        async with lock:
            if path.exists():
                with gzip.open(path, "rt", encoding="utf-8") as fh:
                    return json.load(fh)
            data = await self._fetch(url, empty_ok)
            if data:  # never cache empty results: the data may not be published yet
                tmp = path.with_suffix(".tmp")
                with gzip.open(tmp, "wt", encoding="utf-8") as fh:
                    json.dump(data, fh)
                tmp.replace(path)
            return data

    async def _fetch(self, url: str, empty_ok: bool) -> Any:
        delay = 2.0
        for attempt in range(MAX_RETRIES):
            async with self._pace:
                wait = self._last_start + MIN_INTERVAL - time.monotonic()
                if wait > 0:
                    await asyncio.sleep(wait)
                self._last_start = time.monotonic()
            t0 = time.monotonic()
            try:
                resp = await self._client.get(url)
            except httpx.HTTPError as exc:
                log.warning("request failed (%s): %s", exc.__class__.__name__, url)
                await asyncio.sleep(delay)
                delay *= 2
                continue
            log.info("%s %s (%.1fs)", resp.status_code, url, time.monotonic() - t0)
            if resp.status_code == 429 or resp.status_code >= 500:
                retry_after = resp.headers.get("Retry-After")
                await asyncio.sleep(float(retry_after) if retry_after else delay)
                delay *= 2
                continue
            if resp.status_code == 404 and empty_ok:
                return []  # OpenF1 answers 404 {"detail": "No results found."}
            if resp.status_code != 200:
                raise UpstreamError(f"{resp.status_code} from {url}")
            return resp.json()
        raise UpstreamError(f"gave up after {MAX_RETRIES} attempts: {url}")
