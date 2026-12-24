import logging
import secrets
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.security import APIKeyHeader
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from .config import API_KEY, CORS_ORIGINS
from .openf1 import HttpCache, UpstreamError
from .race import TRACKS, NotFound, RaceService

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    http = HttpCache()
    app.state.races = RaceService(http)
    yield
    await http.close()


_api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


async def require_api_key(key: str | None = Depends(_api_key_header)) -> None:
    if not key or not secrets.compare_digest(key, API_KEY):
        raise HTTPException(401, "missing or invalid API key")


app = FastAPI(title="F1 Telemetry Replay", lifespan=lifespan, dependencies=[Depends(require_api_key)])
app.add_middleware(GZipMiddleware, minimum_size=1000)
if CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=CORS_ORIGINS,
        allow_methods=["GET"],
        allow_headers=["X-API-Key"],
    )


@app.exception_handler(NotFound)
async def not_found(_: Request, exc: NotFound):
    return JSONResponse({"detail": str(exc)}, status_code=404)


@app.exception_handler(UpstreamError)
async def upstream(_: Request, exc: UpstreamError):
    return JSONResponse({"detail": f"OpenF1 unavailable: {exc}"}, status_code=502)


def svc(request: Request) -> RaceService:
    return request.app.state.races


@app.get("/api/tracks")
async def tracks():
    return list(TRACKS.values())


@app.get("/api/races/{year}/{track}")
async def race(year: int, track: str, request: Request):
    return await svc(request).race(year, track)


@app.get("/api/races/{year}/{track}/layout")
async def layout(year: int, track: str, request: Request):
    return (await svc(request).layout(year, track)).payload


@app.get("/api/races/{year}/{track}/drivers/{number}/laps")
async def laps(year: int, track: str, number: int, request: Request):
    return await svc(request).laps(year, track, number)


@app.get("/api/races/{year}/{track}/drivers/{number}/laps/{lap}")
async def lap(year: int, track: str, number: int, lap: int, request: Request):
    if lap < 1:
        raise HTTPException(400, "lap must be >= 1")
    return await svc(request).lap(year, track, number, lap)
