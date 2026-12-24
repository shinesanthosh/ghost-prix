import type { Corner, LapTelemetry, Layout } from "./api";

export type Sample = {
  t: number;
  distance: number;
  speed: number;
  throttle: number;
  brake: number;
  gear: number;
  rpm: number;
  drs: number | null;
  ax: number;
  ay: number;
  phase: number;
};

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

/** Interpolated car state `t` seconds into the lap. */
export function sampleAt(lap: LapTelemetry, t: number): Sample {
  const n = lap.distance.length;
  const f = Math.min(Math.max(t / lap.dt, 0), n - 1);
  const i = Math.floor(f);
  const j = Math.min(i + 1, n - 1);
  const a = f - i;
  const k = a < 0.5 ? i : j;
  return {
    t,
    distance: lerp(lap.distance[i], lap.distance[j], a),
    speed: lerp(lap.speed[i], lap.speed[j], a),
    throttle: lerp(lap.throttle[i], lap.throttle[j], a),
    brake: lap.brake[k],
    gear: lap.gear[k],
    rpm: lerp(lap.rpm[i], lap.rpm[j], a),
    drs: lap.drs ? lap.drs[k] : null,
    ax: lerp(lap.ax[i], lap.ax[j], a),
    ay: lerp(lap.ay[i], lap.ay[j], a),
    phase: lap.phase[k],
  };
}

/** Seconds into the lap at which the car reached `d` metres. */
export function timeAtDistance(lap: LapTelemetry, d: number): number {
  const dist = lap.distance;
  if (d <= dist[0]) return 0;
  if (d >= dist[dist.length - 1]) return (dist.length - 1) * lap.dt;
  let lo = 0;
  let hi = dist.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (dist[mid] < d) lo = mid;
    else hi = mid;
  }
  const span = dist[hi] - dist[lo];
  const f = span > 0 ? (d - dist[lo]) / span : 0;
  return (lo + f) * lap.dt;
}

/** Running position (P1, P2, ...) at time `t` of the lap, or null if unknown. */
export function positionAt(lap: LapTelemetry, t: number): number | null {
  if (!lap.position?.length) return null;
  const i = Math.min(Math.max(Math.floor(t / lap.dt), 0), lap.position.length - 1);
  return lap.position[i];
}

/** Map position (metres, y up) of a point `d` metres from the timing line. */
export function pointAt(layout: Layout, d: number): [number, number] {
  const n = layout.x.length;
  let f = (d / layout.step) % n;
  if (f < 0) f += n;
  const i = Math.floor(f);
  const j = (i + 1) % n;
  const a = f - i;
  return [lerp(layout.x[i], layout.x[j], a), lerp(layout.y[i], layout.y[j], a)];
}

/** Time gap of `lap` against `ref` at every sample of `lap` (+ = lap is slower). */
export function gapSeries(lap: LapTelemetry, ref: LapTelemetry): number[] {
  return lap.distance.map((d, i) => i * lap.dt - timeAtDistance(ref, d));
}

export const PHASES = [
  { id: 0, label: "Full throttle", color: "#338ced" },
  { id: 1, label: "Braking", color: "#eb6263" },
  { id: 2, label: "Trail braking", color: "#9887ef" },
  { id: 3, label: "Coasting", color: "#d28e05" },
  { id: 4, label: "Part throttle", color: "#00a888" },
] as const;

export const COLORS = {
  surface: "#0a0a0a",
  panel: "#0d0d0d",
  text: "#efefef",
  text2: "#9c9c9c",
  text3: "#5f5f5f",
  grid: "#1d1d1d",
  axis: "#2e2e2e",
  track: "#262626",
  throttle: "#338ced",
  brake: "#eb6263",
  compare: "#9c9c9c",
};

export function fmtLap(s: number | null | undefined): string {
  if (s == null || !isFinite(s)) return "—";
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(3).padStart(6, "0")}`;
}

export function fmtClock(s: number): string {
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(1).padStart(4, "0")}`;
}

export function fmtGap(s: number | null | undefined, digits = 3): string {
  if (s == null || !isFinite(s)) return "—";
  const sign = s > 0 ? "+" : s < 0 ? "−" : "±";
  return `${sign}${Math.abs(s).toFixed(digits)}`;
}

// ----------------------------------------------------------------- corners

export type CornerGroup = {
  label: string;
  name: string;
  start: number; // distance of the first apex
  end: number; // distance of the last apex
  corners: Corner[];
};

/** Merge apexes closer than `gap` metres (chicanes) into one section. */
export function groupCorners(corners: Corner[], gap = 150): CornerGroup[] {
  const sorted = [...corners].sort((a, b) => a.distance - b.distance);
  const groups: CornerGroup[] = [];
  for (const c of sorted) {
    const g = groups[groups.length - 1];
    if (g && c.distance - g.end < gap) {
      g.corners.push(c);
      g.end = c.distance;
    } else {
      groups.push({ label: "", name: "", start: c.distance, end: c.distance, corners: [c] });
    }
  }
  for (const g of groups) {
    const first = g.corners[0];
    const last = g.corners[g.corners.length - 1];
    g.label = g.corners.length > 1 ? `T${first.number}–${last.number}` : `T${first.number}`;
    g.name = g.corners.find((c) => c.name)?.name ?? "";
  }
  return groups;
}

export type CornerStats = {
  minSpeed: number;
  gearAtMin: number;
  brakeBefore: number | null; // metres before the first apex the driver braked
  peakBrakeG: number;
  peakLatG: number;
  exitSpeed: number;
  sectionTime: number;
};

export function cornerStats(lap: LapTelemetry, g: CornerGroup, length: number): CornerStats {
  const d = lap.distance;
  const inRange = (lo: number, hi: number) => {
    const idx: number[] = [];
    for (let i = 0; i < d.length; i++) if (d[i] >= lo && d[i] <= hi) idx.push(i);
    return idx;
  };
  const apex = inRange(g.start - 100, g.end + 80);
  let iMin = apex[0] ?? 0;
  for (const i of apex) if (lap.speed[i] < lap.speed[iMin]) iMin = i;

  const approach = inRange(g.start - 450, g.start + 20);
  const firstBrake = approach.find((i) => lap.brake[i] > 0);
  const zone = inRange(g.start - 450, g.end + 80);
  let peakBrake = 0;
  let peakLat = 0;
  for (const i of zone) {
    peakBrake = Math.min(peakBrake, lap.ax[i]);
    if (Math.abs(lap.ay[i]) > Math.abs(peakLat)) peakLat = lap.ay[i];
  }
  const exitD = Math.min(g.end + 150, length - 1);
  const exitT = timeAtDistance(lap, exitD);
  const entryT = timeAtDistance(lap, Math.max(g.start - 300, 0));
  return {
    minSpeed: lap.speed[iMin],
    gearAtMin: lap.gear[iMin],
    brakeBefore: firstBrake != null ? g.start - d[firstBrake] : null,
    peakBrakeG: peakBrake,
    peakLatG: peakLat,
    exitSpeed: sampleAt(lap, exitT).speed,
    sectionTime: exitT - entryT,
  };
}
