"""Race data service: OpenF1 rows -> the shapes the frontend needs."""

import asyncio
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

import numpy as np

from .openf1 import MULTIVIEWER, HttpCache
from .physics import CarSeries, TrackLine, distance_at_time, lap_channels

TRACKS: dict[str, dict[str, Any]] = {
    "monza": {
        "id": "monza",
        "name": "Monza",
        "event": "Italian Grand Prix",
        "country": "Italy",
        "circuit_short_name": "Monza",
        "circuit_key": 39,
        "seasons": [2025, 2026],
        "width": 12.0,  # metres, used for the 3D view
        "corner_names": {
            1: "Rettifilo", 2: "Rettifilo", 3: "Curva Grande", 4: "Roggia", 5: "Roggia",
            6: "Lesmo 1", 7: "Lesmo 2", 8: "Ascari", 9: "Ascari", 10: "Ascari", 11: "Parabolica",
        },
    },
}


class NotFound(LookupError):
    pass


def ts(iso: str | None) -> float | None:
    return datetime.fromisoformat(iso).timestamp() if iso else None


@dataclass
class LapWindow:
    lap: int
    start: float
    end: float
    row: dict


@dataclass
class Layout:
    line: TrackLine
    payload: dict


class RaceService:
    def __init__(self, http: HttpCache) -> None:
        self.http = http
        self._memo: dict[tuple, Any] = {}
        self._locks: dict[tuple, asyncio.Lock] = {}

    async def _once(self, key: tuple, make: Callable[[], Awaitable[Any]]) -> Any:
        if key in self._memo:
            return self._memo[key]
        lock = self._locks.setdefault(key, asyncio.Lock())
        async with lock:
            if key not in self._memo:
                self._memo[key] = await make()
            return self._memo[key]

    # ---------------------------------------------------------------- lookup
    def track(self, track: str, year: int) -> dict:
        info = TRACKS.get(track)
        if not info or year not in info["seasons"]:
            raise NotFound(f"no data configured for {track} {year}")
        return info

    async def session(self, year: int, track: str) -> dict:
        info = self.track(track, year)

        async def make():
            rows = await self.http.openf1(
                "sessions",
                f"year={year}&circuit_short_name={info['circuit_short_name']}&session_name=Race",
            )
            rows = [r for r in rows if not r.get("is_cancelled")]
            if not rows:
                raise NotFound(f"no race session for {track} {year}")
            return rows[0]

        return await self._once(("session", year, track), make)

    async def _rows(self, endpoint: str, year: int, track: str) -> list[dict]:
        sk = (await self.session(year, track))["session_key"]

        async def make():
            return await self.http.openf1(endpoint, f"session_key={sk}")

        return await self._once((endpoint, year, track), make)

    # ------------------------------------------------------------------ race
    async def race(self, year: int, track: str) -> dict:
        info = self.track(track, year)
        session = await self.session(year, track)
        drivers, results, stints, lap_rows = await asyncio.gather(
            self._rows("drivers", year, track),
            self._rows("session_result", year, track),
            self._rows("stints", year, track),
            self._rows("laps", year, track),
        )
        by_num = {d["driver_number"]: d for d in drivers}
        leader_laps = max((r.get("number_of_laps") or 0 for r in results), default=0)

        out = []
        for r in sorted(results, key=lambda r: (r.get("position") is None, r.get("position") or 99)):
            d = by_num.get(r["driver_number"], {})
            laps = r.get("number_of_laps") or 0
            if r.get("dsq"):
                status = "DSQ"
            elif r.get("dns"):
                status = "DNS"
            elif r.get("dnf"):
                status = "DNF"
            elif laps < leader_laps:
                n = leader_laps - laps
                status = f"+{n} lap{'s' if n > 1 else ''}"
            elif r.get("position") == 1:
                status = "Winner"
            else:
                gap = r.get("gap_to_leader")
                status = f"+{gap:.3f}s" if isinstance(gap, (int, float)) else str(gap or "")
            out.append({
                "number": r["driver_number"],
                "code": d.get("name_acronym") or str(r["driver_number"]),
                "name": d.get("full_name") or "",
                "team": d.get("team_name") or "",
                "color": "#" + (d.get("team_colour") or "888888"),
                "headshot": d.get("headshot_url"),
                "position": r.get("position"),
                "laps": laps,
                "status": status,
                "points": r.get("points") or 0,
            })
        return {
            "year": year,
            "track": info,
            "session_key": session["session_key"],
            "date": session["date_start"],
            "total_laps": leader_laps,
            "drivers": out,
            "has_stints": bool(stints),
            "fastest_lap": _fastest_lap(lap_rows),
        }

    async def _windows(self, year: int, track: str, number: int) -> list[LapWindow]:
        rows = [r for r in await self._rows("laps", year, track) if r["driver_number"] == number]
        rows.sort(key=lambda r: r["lap_number"])
        wins: list[LapWindow] = []
        for i, r in enumerate(rows):
            start = ts(r.get("date_start"))
            if start is None and wins:
                start = wins[-1].end
            if start is None:
                continue
            dur = r.get("lap_duration")
            nxt = ts(rows[i + 1].get("date_start")) if i + 1 < len(rows) else None
            end = start + dur if dur else nxt
            if end is None or end <= start:
                continue
            wins.append(LapWindow(r["lap_number"], start, end, r))
        return wins

    async def laps(self, year: int, track: str, number: int) -> dict:
        wins = await self._windows(year, track, number)
        if not wins:
            raise NotFound(f"no laps for driver {number}")
        stints = [s for s in await self._rows("stints", year, track) if s["driver_number"] == number]
        pits = {p["lap_number"] for p in await self._rows("pit", year, track) if p["driver_number"] == number}
        layout = await self.layout(year, track)

        def stint_for(lap):
            for s in stints:
                if (s.get("lap_start") or 0) <= lap <= (s.get("lap_end") or 999):
                    age = (s.get("tyre_age_at_start") or 0) + lap - (s.get("lap_start") or lap)
                    return s.get("compound"), age
            return None, None

        out = []
        for w in wins:
            compound, age = stint_for(w.lap)
            r = w.row
            out.append({
                "lap": w.lap,
                "time": round(w.end - w.start, 3),
                "timed": bool(r.get("lap_duration")),
                "sectors": [r.get("duration_sector_1"), r.get("duration_sector_2"), r.get("duration_sector_3")],
                "speed_trap": r.get("st_speed"),
                "compound": compound,
                "tyre_age": age,
                "pit_in": w.lap in pits,
                "pit_out": bool(r.get("is_pit_out_lap")),
            })
        clean = [l for l in out if l["timed"] and not l["pit_in"] and not l["pit_out"] and l["lap"] > 1]
        best = min(clean, key=lambda l: l["time"])["lap"] if clean else None
        return {"number": number, "best_lap": best, "laps": out, "track_length": layout.payload["length"]}

    # ------------------------------------------------------------- telemetry
    async def car(self, year: int, track: str, number: int) -> CarSeries:
        sk = (await self.session(year, track))["session_key"]

        async def make():
            rows = await self.http.openf1("car_data", f"session_key={sk}&driver_number={number}")
            if not rows:
                raise NotFound(f"no car data for driver {number}")
            rows.sort(key=lambda r: r["date"])
            has_drs = any(r.get("drs") is not None for r in rows)
            return CarSeries(
                t=np.array([ts(r["date"]) for r in rows]),
                speed=np.array([r.get("speed") or 0 for r in rows], float),
                throttle=np.array([r.get("throttle") or 0 for r in rows], float),
                brake=np.array([1 if (r.get("brake") or 0) > 0 else 0 for r in rows]),
                gear=np.array([r.get("n_gear") or 0 for r in rows]),
                rpm=np.array([r.get("rpm") or 0 for r in rows], float),
                drs=np.array([1 if (r.get("drs") or 0) >= 10 else 0 for r in rows]) if has_drs else None,
            )

        return await self._once(("car", year, track, number), make)

    async def lap(self, year: int, track: str, number: int, lap: int) -> dict:
        async def make():
            wins = {w.lap: w for w in await self._windows(year, track, number)}
            if lap not in wins:
                raise NotFound(f"driver {number} has no lap {lap}")
            layout, car = await asyncio.gather(self.layout(year, track), self.car(year, track, number))
            w = wins[lap]
            try:
                ch = lap_channels(car, w.start, w.end, layout.line)
            except ValueError as exc:
                raise NotFound(str(exc)) from exc
            return {"number": number, "lap": lap, **ch}

        return await self._once(("lap", year, track, number, lap), make)

    # ---------------------------------------------------------------- layout
    async def layout(self, year: int, track: str) -> Layout:
        async def make():
            info = self.track(track, year)
            session = await self.session(year, track)
            circuit = await self.http.get_json(f"{MULTIVIEWER}/circuits/{info['circuit_key']}/{year}")
            race = await self.race(year, track)
            winner = race["drivers"][0]["number"]

            # reference lap: the winner's fastest clean lap
            wins = await self._windows(year, track, winner)
            pits = {p["lap_number"] for p in await self._rows("pit", year, track) if p["driver_number"] == winner}
            clean = [w for w in wins if w.lap > 1 and w.row.get("lap_duration")
                     and not w.row.get("is_pit_out_lap") and w.lap not in pits]
            ref = min(clean, key=lambda w: w.end - w.start)

            # the reference lap's positions: where the timing line is, which way
            # the cars go, and the track's elevation
            loc = await self.http.openf1(
                "location",
                f"session_key={session['session_key']}&driver_number={winner}"
                f"&date>={_utc(ref.start - 2)}&date<={_utc(ref.end + 2)}",
            )
            if len(loc) < 4:
                raise NotFound("no position data to locate the timing line")
            lt = np.array([ts(r["date"]) for r in loc])
            lx = np.array([r["x"] for r in loc], float)
            ly = np.array([r["y"] for r in loc], float)
            start = (np.interp(ref.start, lt, lx), np.interp(ref.start, lt, ly))
            ahead = (np.interp(ref.start + 3, lt, lx), np.interp(ref.start + 3, lt, ly))
            line = TrackLine(circuit["x"], circuit["y"], start, ahead, circuit.get("rotation", 0))
            lz = np.array([r["z"] for r in loc], float)
            in_lap = (lt >= ref.start) & (lt <= ref.end)
            elevation = line.elevation(lx[in_lap] / 10, ly[in_lap] / 10, lz[in_lap] / 10)
            width = float(info.get("width", 12.0))

            car = await self.car(year, track, winner)
            s1, s2 = ref.row.get("duration_sector_1"), ref.row.get("duration_sector_2")
            sectors = []
            if s1 and s2:
                sectors = [round(d, 1) for d in distance_at_time(car, ref.start, ref.end, line, [s1, s1 + s2])]

            rx, ry = line.rotate(line.x, line.y)
            corners = []
            for c in circuit.get("corners", []):
                px, py = c["trackPosition"]["x"] / 10, c["trackPosition"]["y"] / 10
                cx, cy = line.rotate(px, py)
                corners.append({
                    "number": c["number"],
                    "name": info.get("corner_names", {}).get(c["number"], ""),
                    "letter": c.get("letter") or "",
                    "distance": round(line.distance_of(px, py), 1),
                    "x": round(float(cx), 1),
                    "y": round(float(cy), 1),
                    "angle": (c.get("angle") or 0) + line.rotation,
                })
            payload = {
                "length": round(line.length, 1),
                "step": round(line.length / len(line.x), 4),
                "x": np.round(rx, 1).tolist(),
                "y": np.round(ry, 1).tolist(),
                "z": np.round(elevation, 2).tolist(),
                "width": width,
                "centre": np.round(line.centre_offsets(width), 2).tolist(),
                "corners": corners,
                "sectors": sectors,
                "reference": {"driver": winner, "lap": ref.lap},
            }
            return Layout(line, payload)

        return await self._once(("layout", year, track), make)


def _utc(t: float) -> str:
    return datetime.fromtimestamp(t, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _fastest_lap(laps: list[dict]) -> dict | None:
    """Quickest timed lap of the race across all drivers (lap 1 and out-laps excluded)."""
    timed = [r for r in laps if r.get("lap_duration") and r["lap_number"] > 1 and not r.get("is_pit_out_lap")]
    if not timed:
        return None
    # guard against a broken timing row producing an impossibly short lap
    median = float(np.median([r["lap_duration"] for r in timed]))
    timed = [r for r in timed if r["lap_duration"] > 0.9 * median]
    best = min(timed, key=lambda r: r["lap_duration"])
    return {"number": best["driver_number"], "lap": best["lap_number"], "time": best["lap_duration"]}
