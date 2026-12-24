import "server-only";

/** Race data service: OpenF1 rows -> the shapes the app needs. */

import { badRequest, notFound } from "./errors";
import { median, npRound, percentile, roundAll } from "./numeric";
import { multiviewer, openf1, type Row } from "./openf1";
import { type CarSeries, DT, NoCarData, type LapChannels, TrackLine, distanceAtTime, lapChannels } from "./physics";
import { TRACKS, type TrackConfig } from "./tracks";

// ------------------------------------------------------------------ helpers

const num = (r: Row, key: string): number | null => (typeof r[key] === "number" ? (r[key] as number) : null);
const str = (r: Row, key: string): string | null => (typeof r[key] === "string" && r[key] ? (r[key] as string) : null);

/** ISO timestamp -> unix seconds, keeping OpenF1's microseconds. */
function ts(iso: string | null): number | null {
  if (!iso) return null;
  const m = /^(.*T\d\d:\d\d:\d\d)(\.\d+)?(.*)$/.exec(iso);
  if (!m) return Date.parse(iso) / 1000;
  return Date.parse(m[1] + (m[3] || "Z")) / 1000 + (m[2] ? Number(`0${m[2]}`) : 0);
}

/** Unix seconds -> OpenF1 query time (UTC, whole seconds). */
const utc = (t: number) => new Date(Math.floor(t) * 1000).toISOString().slice(0, 19);

type LapWindow = { lap: number; start: number; end: number; row: Row };

export type SessionKind = "race" | "qualifying";
export const SESSION_KINDS: SessionKind[] = ["race", "qualifying"];
const SESSION_NAME: Record<SessionKind, string> = { race: "Race", qualifying: "Qualifying" };

/** The `session` query parameter: race when absent. */
export function sessionKind(value: string | null): SessionKind {
  if (value == null || value === "") return "race";
  if ((SESSION_KINDS as string[]).includes(value)) return value as SessionKind;
  throw badRequest(`session must be one of: ${SESSION_KINDS.join(", ")}`);
}

export type Layout = { line: TrackLine; payload: Record<string, unknown> };

/** Quickest timed lap of the session across all drivers (lap 1 and out-laps excluded). */
function fastestLap(laps: Row[], kind: SessionKind) {
  let timed = laps.filter((r) => num(r, "lap_duration") && (num(r, "lap_number") ?? 0) > 1 && !r.is_pit_out_lap);
  if (!timed.length) return null;
  // Guard against a broken timing row producing an impossibly short lap. A
  // race is mostly racing laps, so its median is a typical lap; qualifying is
  // mostly slow in- and out-laps, so a typical flying lap sits lower down.
  const times = timed.map((r) => num(r, "lap_duration")!);
  const typical = kind === "race" ? median(times) : percentile(times, 10);
  timed = timed.filter((r) => num(r, "lap_duration")! > 0.9 * typical);
  const best = timed.reduce((a, b) => (num(b, "lap_duration")! < num(a, "lap_duration")! ? b : a));
  return { number: best.driver_number, lap: best.lap_number, time: best.lap_duration };
}

/**
 * Running position at each sample of a lap (DT apart from `start`), from the
 * times it changed. Before the first change, the first known position.
 */
function positionSeries(changes: { t: number; position: number }[], start: number, n: number): number[] | null {
  if (!changes.length) return null;
  const out: number[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const t = start + k * DT;
    while (j + 1 < changes.length && changes[j + 1].t <= t) j++;
    out.push(changes[j].position);
  }
  return out;
}

/** "Pole", or the last part of qualifying reached and the gap to its quickest time. */
function qualifyingStatus(r: Row): string {
  if (r.dsq) return "DSQ";
  if (r.dns) return "DNS";
  if (num(r, "position") === 1) return "Pole";
  const times = Array.isArray(r.duration) ? (r.duration as (number | null)[]) : [];
  const gaps = Array.isArray(r.gap_to_leader) ? (r.gap_to_leader as (number | string | null)[]) : [];
  const last = times.findLastIndex((t) => typeof t === "number");
  if (last < 0) return "No time";
  const gap = gaps[last];
  return `Q${last + 1} ${typeof gap === "number" ? `+${gap.toFixed(3)}s` : (gap ?? "")}`.trim();
}

// ------------------------------------------------------------------ service

class RaceService {
  // results are memoised for the life of the server process; failures are not
  private memo = new Map<string, Promise<unknown>>();

  private once<T>(key: string, make: () => Promise<T>): Promise<T> {
    let p = this.memo.get(key) as Promise<T> | undefined;
    if (!p) {
      p = make();
      this.memo.set(key, p);
      p.catch(() => this.memo.delete(key));
    }
    return p;
  }

  tracks() {
    return Object.values(TRACKS);
  }

  track(track: string, year: number): TrackConfig {
    const info = TRACKS[track];
    if (!info || !info.seasons.includes(year)) throw notFound(`no data configured for ${track} ${year}`);
    return info;
  }

  session(year: number, track: string, kind: SessionKind = "race"): Promise<Row> {
    const info = this.track(track, year);
    return this.once(`session|${year}|${track}|${kind}`, async () => {
      const query =
        `year=${year}&circuit_short_name=${encodeURIComponent(info.circuit_short_name)}` +
        `&session_name=${SESSION_NAME[kind]}`;
      const rows = (await openf1("sessions", query)).filter((r) => !r.is_cancelled);
      if (!rows.length) throw notFound(`no ${kind} session for ${track} ${year}`);
      return rows[0];
    });
  }

  private async rows(endpoint: string, year: number, track: string, kind: SessionKind = "race"): Promise<Row[]> {
    const sk = (await this.session(year, track, kind)).session_key;
    return this.once(`${endpoint}|${year}|${track}|${kind}`, () => openf1(endpoint, `session_key=${sk}`));
  }

  // ---------------------------------------------------------------- race
  async race(year: number, track: string, kind: SessionKind = "race") {
    const info = this.track(track, year);
    const session = await this.session(year, track, kind);
    const [drivers, results, stints, lapRows] = await Promise.all([
      this.rows("drivers", year, track, kind),
      this.rows("session_result", year, track, kind),
      this.rows("stints", year, track, kind),
      this.rows("laps", year, track, kind),
    ]);
    const byNum = new Map(drivers.map((d) => [d.driver_number, d]));
    const leaderLaps = Math.max(0, ...results.map((r) => num(r, "number_of_laps") ?? 0));

    const sorted = [...results].sort((a, b) => {
      const pa = num(a, "position");
      const pb = num(b, "position");
      return Number(pa === null) - Number(pb === null) || (pa || 99) - (pb || 99);
    });
    const out = sorted.map((r) => {
      const d = byNum.get(r.driver_number) ?? {};
      const laps = num(r, "number_of_laps") ?? 0;
      let status: string;
      if (kind === "qualifying") status = qualifyingStatus(r);
      else if (r.dsq) status = "DSQ";
      else if (r.dns) status = "DNS";
      else if (r.dnf) status = "DNF";
      else if (laps < leaderLaps) {
        const n = leaderLaps - laps;
        status = `+${n} lap${n > 1 ? "s" : ""}`;
      } else if (num(r, "position") === 1) status = "Winner";
      else {
        const gap = r.gap_to_leader;
        status = typeof gap === "number" ? `+${gap.toFixed(3)}s` : gap ? String(gap) : "";
      }
      return {
        number: r.driver_number,
        code: str(d, "name_acronym") ?? String(r.driver_number),
        name: str(d, "full_name") ?? "",
        team: str(d, "team_name") ?? "",
        color: "#" + (str(d, "team_colour") ?? "888888"),
        headshot: str(d, "headshot_url"),
        position: num(r, "position"),
        laps,
        status,
        points: num(r, "points") || 0,
      };
    });
    return {
      year,
      track: info,
      session: kind,
      session_key: session.session_key,
      date: session.date_start,
      total_laps: leaderLaps,
      drivers: out,
      has_stints: stints.length > 0,
      fastest_lap: fastestLap(lapRows, kind),
    };
  }

  private async windows(year: number, track: string, number: number, kind: SessionKind = "race"): Promise<LapWindow[]> {
    const rows = (await this.rows("laps", year, track, kind))
      .filter((r) => r.driver_number === number)
      // In qualifying, out-laps include the time spent in the garage (often
      // several minutes), so only flying laps and in-laps are kept.
      .filter((r) => kind === "race" || (num(r, "lap_duration") && !r.is_pit_out_lap))
      .sort((a, b) => num(a, "lap_number")! - num(b, "lap_number")!);
    const wins: LapWindow[] = [];
    rows.forEach((r, i) => {
      let start = ts(str(r, "date_start"));
      if (start === null && wins.length) start = wins[wins.length - 1].end;
      if (start === null) return;
      const dur = num(r, "lap_duration");
      const next = i + 1 < rows.length ? ts(str(rows[i + 1], "date_start")) : null;
      const end = dur ? start + dur : next;
      if (end === null || end <= start) return;
      wins.push({ lap: num(r, "lap_number")!, start, end, row: r });
    });
    return wins;
  }

  private async pitLaps(year: number, track: string, number: number, kind: SessionKind = "race"): Promise<Set<number>> {
    const pits = await this.rows("pit", year, track, kind);
    return new Set(pits.filter((p) => p.driver_number === number).map((p) => num(p, "lap_number")!));
  }

  async laps(year: number, track: string, number: number, kind: SessionKind = "race") {
    const wins = await this.windows(year, track, number, kind);
    if (!wins.length) throw notFound(`no laps for driver ${number}`);
    const stints = (await this.rows("stints", year, track, kind)).filter((s) => s.driver_number === number);
    const pits = await this.pitLaps(year, track, number, kind);
    const layout = await this.layout(year, track);

    const stintFor = (lap: number): [unknown, number | null] => {
      for (const s of stints) {
        const lapStart = num(s, "lap_start");
        if ((lapStart || 0) <= lap && lap <= (num(s, "lap_end") || 999)) {
          return [s.compound ?? null, (num(s, "tyre_age_at_start") || 0) + lap - (lapStart || lap)];
        }
      }
      return [null, null];
    };

    const out = wins.map((w) => {
      const [compound, age] = stintFor(w.lap);
      const r = w.row;
      return {
        lap: w.lap,
        time: npRound(w.end - w.start, 3),
        timed: Boolean(num(r, "lap_duration")),
        sectors: [r.duration_sector_1 ?? null, r.duration_sector_2 ?? null, r.duration_sector_3 ?? null],
        speed_trap: r.st_speed ?? null,
        compound,
        tyre_age: age,
        pit_in: pits.has(w.lap),
        pit_out: Boolean(r.is_pit_out_lap),
      };
    });
    const clean = out.filter((l) => l.timed && !l.pit_in && !l.pit_out && l.lap > 1);
    const best = clean.length ? clean.reduce((a, b) => (b.time < a.time ? b : a)).lap : null;
    return { number, best_lap: best, laps: out, track_length: layout.payload.length };
  }

  // ------------------------------------------------------------- telemetry
  car(year: number, track: string, number: number, kind: SessionKind = "race"): Promise<CarSeries> {
    return this.once(`car|${year}|${track}|${number}|${kind}`, async () => {
      const sk = (await this.session(year, track, kind)).session_key;
      const rows = await openf1("car_data", `session_key=${sk}&driver_number=${number}`);
      if (!rows.length) throw notFound(`no car data for driver ${number}`);
      rows.sort((a, b) => (String(a.date) < String(b.date) ? -1 : String(a.date) > String(b.date) ? 1 : 0));
      const col = (f: (r: Row) => number) => Float64Array.from(rows, f);
      const hasDrs = rows.some((r) => r.drs != null);
      return {
        t: col((r) => ts(str(r, "date"))!),
        speed: col((r) => num(r, "speed") || 0),
        throttle: col((r) => num(r, "throttle") || 0),
        brake: col((r) => ((num(r, "brake") || 0) > 0 ? 1 : 0)),
        gear: col((r) => num(r, "n_gear") || 0),
        rpm: col((r) => num(r, "rpm") || 0),
        drs: hasDrs ? col((r) => ((num(r, "drs") || 0) >= 10 ? 1 : 0)) : null,
      };
    });
  }

  lap(
    year: number,
    track: string,
    number: number,
    lap: number,
    kind: SessionKind = "race",
  ): Promise<{ number: number; lap: number; position: number[] | null } & LapChannels> {
    return this.once(`lap|${year}|${track}|${number}|${lap}|${kind}`, async () => {
      const w = (await this.windows(year, track, number, kind)).find((x) => x.lap === lap);
      if (!w) throw notFound(`driver ${number} has no lap ${lap}`);
      // the layout is per track and season: always built from the race
      const [layout, car, positions] = await Promise.all([
        this.layout(year, track),
        this.car(year, track, number, kind),
        this.positions(year, track, number, kind),
      ]);
      try {
        const ch = lapChannels(car, w.start, w.end, layout.line);
        const n = ch.distance.length;
        // Race: the live running position. Qualifying: where this lap ranked once
        // set (timing updates at the line), held for the whole lap, because the
        // provisional order changes under a driver as others finish their laps.
        const ranked = kind === "race" ? null : positionSeries(positions, w.end + 2, 1);
        const position = kind === "race" ? positionSeries(positions, w.start, n) : ranked && Array(n).fill(ranked[0]);
        return { number, lap, ...ch, position };
      } catch (err) {
        if (err instanceof NoCarData) throw notFound(err.message);
        throw err;
      }
    });
  }

  /** The driver's running position over the session: when it changed, and to what. */
  private async positions(year: number, track: string, number: number, kind: SessionKind) {
    return (await this.rows("position", year, track, kind))
      .filter((r) => r.driver_number === number && num(r, "position"))
      .map((r) => ({ t: ts(str(r, "date"))!, position: num(r, "position")! }))
      .sort((a, b) => a.t - b.t);
  }

  // ---------------------------------------------------------------- layout
  layout(year: number, track: string): Promise<Layout> {
    return this.once(`layout|${year}|${track}`, async () => {
      const info = this.track(track, year);
      const session = await this.session(year, track);
      const circuit = (await multiviewer(`circuits/${info.circuit_key}/${year}`)) as {
        x: number[];
        y: number[];
        rotation?: number;
        corners?: { number: number; letter?: string; angle?: number; trackPosition: { x: number; y: number } }[];
      };
      const race = await this.race(year, track);
      const winner = race.drivers[0].number as number;

      // reference lap: the winner's fastest clean lap
      const pits = await this.pitLaps(year, track, winner);
      const clean = (await this.windows(year, track, winner)).filter(
        (w) => w.lap > 1 && num(w.row, "lap_duration") && !w.row.is_pit_out_lap && !pits.has(w.lap),
      );
      if (!clean.length) throw notFound("no clean lap to build the track layout from");
      const ref = clean.reduce((a, b) => (b.end - b.start < a.end - a.start ? b : a));

      // the reference lap's positions: where the timing line is, which way
      // the cars go, and the track's elevation
      const loc = (
        await openf1(
          "location",
          `session_key=${session.session_key}&driver_number=${winner}` +
            `&date>=${utc(ref.start - 2)}&date<=${utc(ref.end + 2)}`,
        )
      )
        .map((r) => ({ t: ts(str(r, "date"))!, x: num(r, "x")!, y: num(r, "y")!, z: num(r, "z")! }))
        .sort((a, b) => a.t - b.t);
      if (loc.length < 4) throw notFound("no position data to locate the timing line");
      const lt = loc.map((p) => p.t);
      const lx = loc.map((p) => p.x);
      const ly = loc.map((p) => p.y);
      const at = (t: number, v: number[]) => {
        // np.interp on the position samples
        if (t <= lt[0]) return v[0];
        if (t >= lt[lt.length - 1]) return v[v.length - 1];
        let j = 0;
        while (lt[j + 1] <= t) j++;
        return v[j] + ((t - lt[j]) * (v[j + 1] - v[j])) / (lt[j + 1] - lt[j]);
      };
      const start: [number, number] = [at(ref.start, lx), at(ref.start, ly)];
      const ahead: [number, number] = [at(ref.start + 3, lx), at(ref.start + 3, ly)];
      const line = new TrackLine(circuit.x, circuit.y, start, ahead, circuit.rotation ?? 0);
      const inLap = loc.filter((p) => p.t >= ref.start && p.t <= ref.end);
      const elevation = line.elevation(
        inLap.map((p) => p.x / 10),
        inLap.map((p) => p.y / 10),
        inLap.map((p) => p.z / 10),
      );
      const width = info.width;

      const car = await this.car(year, track, winner);
      const s1 = num(ref.row, "duration_sector_1");
      const s2 = num(ref.row, "duration_sector_2");
      const sectors =
        s1 && s2 ? distanceAtTime(car, ref.start, ref.end, line, [s1, s1 + s2]).map((d) => npRound(d, 1)) : [];

      const rx: number[] = [];
      const ry: number[] = [];
      line.x.forEach((x, i) => {
        const [a, b] = line.rotate(x, line.y[i]);
        rx.push(a);
        ry.push(b);
      });
      const corners = (circuit.corners ?? []).map((c) => {
        const px = c.trackPosition.x / 10;
        const py = c.trackPosition.y / 10;
        const [cx, cy] = line.rotate(px, py);
        return {
          number: c.number,
          name: info.corner_names[c.number] ?? "",
          letter: c.letter || "",
          distance: npRound(line.distanceOf(px, py), 1),
          x: npRound(cx, 1),
          y: npRound(cy, 1),
          angle: (c.angle || 0) + line.rotation,
        };
      });
      const payload = {
        length: npRound(line.length, 1),
        step: npRound(line.length / line.x.length, 4),
        x: roundAll(rx, 1),
        y: roundAll(ry, 1),
        z: roundAll(elevation, 2),
        width,
        centre: roundAll(line.centreOffsets(width), 2),
        corners,
        sectors,
        reference: { driver: winner, lap: ref.lap },
      };
      return { line, payload };
    });
  }
}

// One service per server process, shared by every route so the memo is too.
const g = globalThis as typeof globalThis & { __ghostPrixRaces?: RaceService };
export const races: RaceService =
  process.env.NODE_ENV === "production" ? (g.__ghostPrixRaces ??= new RaceService()) : new RaceService();
