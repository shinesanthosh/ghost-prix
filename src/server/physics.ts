import "server-only";

/**
 * Track geometry and derived car physics.
 *
 * OpenF1 gives speed/throttle/brake/gear/RPM/DRS and X/Y position at ~4 Hz.
 * Everything else here is derived:
 *
 * - The track centre line is the official circuit outline, fitted with a
 *   periodic spline and started at the timing line.
 * - Distance along the lap is the integral of speed, scaled to the track length.
 *   The car is drawn on the centre line at that distance, which gives smooth
 *   motion that raw 4 Hz positions can't.
 * - Longitudinal g = dv/dt. Lateral g = v^2 * curvature of the centre line.
 * - Phases label what the driver is doing from brake, throttle and lateral g:
 *   full throttle, braking, trail braking (braking while cornering), part throttle
 *   (20-95%, e.g. feeding in power on exit) and coasting (off both pedals).
 */

import {
  PeriodicSpline,
  type Vec,
  argmin,
  cumulativeTrapezoid,
  from,
  interp,
  nearest,
  npRound,
  percentile,
  periodicInterp,
  periodicMovingAverage,
  roundAll,
  savgol,
  upperBound,
  vec,
} from "./numeric";

const G = 9.80665;
export const DT = 0.1; // output sample period, seconds
const CORNER_G = 1.2; // |lateral g| above this counts as cornering

// phase codes (src/lib/telemetry.ts has the matching labels and colours)
const FULL_THROTTLE = 0;
const BRAKING = 1;
const TRAIL_BRAKING = 2;
const COAST = 3;
const PART_THROTTLE = 4;

const clip = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Closed centre line, sampled every `step` metres from the timing line. */
export class TrackLine {
  readonly x: Vec;
  readonly y: Vec;
  readonly d: Vec; // distance of each point from the timing line
  readonly length: number;
  readonly curvature: Vec; // 1/m, +ve = left turn
  readonly rotation: number;
  /** outline points dropped as drawing noise (see the constructor) */
  readonly removedPoints: number;
  private cos: number;
  private sin: number;
  private curvatureLookup: (d: number) => number;

  /** Outline and positions in decimetres, as F1 positions come. */
  constructor(
    xDm: number[],
    yDm: number[],
    startDm: [number, number],
    aheadDm: [number, number],
    rotationDeg: number,
    step = 2.0,
  ) {
    let x: number[] = [];
    let y: number[] = [];
    xDm.forEach((v, i) => {
      const [px, py] = [v / 10, yDm[i] / 10];
      // some outlines repeat a point, which would give the spline a zero-length segment
      if (x.length && Math.hypot(px - x[x.length - 1], py - y[y.length - 1]) < 0.05) return;
      x.push(px);
      y.push(py);
    });
    if (Math.hypot(x[0] - x[x.length - 1], y[0] - y[y.length - 1]) < 1.0) {
      x = x.slice(0, -1);
      y = y.slice(0, -1);
    }
    // Remove jogs in the drawing: points where the outline turns more than 40°
    // at once. With points ~6 m apart even a hairpin turns less than that per
    // point (Monza's tightest is 34°), so such a point is noise, and the spline
    // would turn it into a curvature spike.
    this.removedPoints = 0;
    for (;;) {
      const n = x.length;
      let worst = -1;
      let worstTurn = (40 * Math.PI) / 180;
      for (let i = 0; i < n; i++) {
        const p = (i - 1 + n) % n;
        const q = (i + 1) % n;
        const a1 = Math.atan2(y[i] - y[p], x[i] - x[p]);
        const a2 = Math.atan2(y[q] - y[i], x[q] - x[i]);
        const turn = Math.abs(((a2 - a1 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        if (turn > worstTurn) [worst, worstTurn] = [i, turn];
      }
      if (worst < 0 || n < 10) break;
      x.splice(worst, 1);
      y.splice(worst, 1);
      this.removedPoints++;
    }

    const [sx, sy] = [startDm[0] / 10, startDm[1] / 10];
    const [ax, ay] = [aheadDm[0] / 10, aheadDm[1] / 10];

    // start the outline at the point nearest the timing line
    const i0 = nearest(from(x), from(y), sx, sy);
    x = [...x.slice(i0), ...x.slice(0, i0)];
    y = [...y.slice(i0), ...y.slice(0, i0)];
    // make the outline run in the driving direction
    const j = nearest(from(x), from(y), ax, ay);
    if (j > x.length / 2) {
      x = [x[0], ...x.slice(1).reverse()];
      y = [y[0], ...y.slice(1).reverse()];
    }

    const xc = from([...x, x[0]]);
    const yc = from([...y, y[0]]);
    const s = vec(xc.length);
    for (let i = 1; i < xc.length; i++) s[i] = s[i - 1] + Math.hypot(xc[i] - xc[i - 1], yc[i] - yc[i - 1]);
    const fx = new PeriodicSpline(s, xc);
    const fy = new PeriodicSpline(s, yc);
    const total = s[s.length - 1];
    const n = Math.floor(total / step);
    const ss = Float64Array.from({ length: n }, (_, k) => (k * total) / n);
    const px = ss.map((t) => fx.at(t));
    const py = ss.map((t) => fy.at(t));

    // true arc length of the fitted curve
    const d = vec(n);
    let length = 0;
    for (let k = 0; k < n; k++) {
      d[k] = length;
      const k1 = (k + 1) % n;
      length += Math.hypot(px[k1] - px[k], py[k1] - py[k]);
    }
    this.x = px;
    this.y = py;
    this.d = d;
    this.length = length;

    const k = vec(n);
    for (let i = 0; i < n; i++) {
      const dx = fx.at(ss[i], 1);
      const dy = fy.at(ss[i], 1);
      const ddx = fx.at(ss[i], 2);
      const ddy = fy.at(ss[i], 2);
      k[i] = (dx * ddy - dy * ddx) / (dx * dx + dy * dy) ** 1.5;
    }
    // smooth over ~50 m, wrapping round the lap: cars take a wider line
    // through chicanes than the drawn outline, so raw curvature overstates g
    const w = Math.max(5, Math.floor(50 / step) | 1);
    const kp = from([...k.slice(n - w), ...k, ...k.slice(0, w)]);
    this.curvature = savgol(kp, w, 2).slice(w, w + n);
    this.curvatureLookup = periodicInterp(this.d, this.curvature, this.length);

    const r = (rotationDeg * Math.PI) / 180;
    this.rotation = rotationDeg;
    this.cos = Math.cos(r);
    this.sin = Math.sin(r);
  }

  /** Rotate into the conventional map orientation (y up). */
  rotate(x: number, y: number): [number, number] {
    return [x * this.cos - y * this.sin, x * this.sin + y * this.cos];
  }

  distanceOf(xM: number, yM: number): number {
    return this.d[nearest(this.x, this.y, xM, yM)];
  }

  curvatureAt(dist: number): number {
    return this.curvatureLookup(dist);
  }

  /** Periodic moving average over `metres` of track. */
  private smooth(values: Vec, metres: number): Vec {
    const n = Math.max(1, Math.floor(metres / (this.length / values.length)));
    return periodicMovingAverage(values, n);
  }

  /** Height of every centre-line point (m, lowest = 0) from position samples. */
  elevation(xs: number[], ys: number[], zs: number[]): Vec {
    const d = xs.map((x, i) => this.distanceOf(x, ys[i]));
    const lookup = periodicInterp(d, zs, this.length);
    const z = this.smooth(
      this.d.map((v) => lookup(v)),
      80,
    );
    const lo = z[argmin(z)];
    return z.map((v) => v - lo);
  }

  /**
   * Estimated offset of the track's middle from the driven line (m, +ve = left).
   *
   * The circuit outline is the line the cars drive, not the middle of the
   * road. Real cars run wide on entry, clip the apex and run wide on exit,
   * so the road's middle sits towards the inside before a corner and
   * towards the outside at the apex: approximated from short-range minus
   * long-range curvature.
   */
  centreOffsets(width: number): Vec {
    const short = this.smooth(this.curvature, 40);
    const long = this.smooth(this.curvature, 300);
    const diff = short.map((v, i) => v - long[i]);
    const scale = percentile(diff.map(Math.abs), 90) || 1e-6;
    const centre = diff.map((v) => -(width / 2 - 1.0) * Math.tanh(v / scale));
    return this.smooth(centre, 30);
  }
}

/** One driver's car data for the whole race. */
export type CarSeries = {
  t: Vec; // unix seconds, increasing
  speed: Vec; // km/h
  throttle: Vec; // %
  brake: Vec; // 0/1
  gear: Vec;
  rpm: Vec;
  drs: Vec | null; // 0/1 open, null when the feed has no DRS (2026)
};

export type LapChannels = {
  duration: number;
  dt: number;
  distance: number[];
  speed: number[];
  throttle: number[];
  brake: number[];
  gear: number[];
  rpm: number[];
  drs: number[] | null;
  ax: number[];
  ay: number[];
  phase: number[];
};

export class NoCarData extends Error {}

/** Sample-and-hold of `values` at each grid time. */
function step(t: Vec, values: Vec, grid: Vec): Vec {
  return grid.map((g) => values[clip(upperBound(t, g) - 1, 0, t.length - 1)]);
}

export function lapChannels(car: CarSeries, tStart: number, tEnd: number, line: TrackLine): LapChannels {
  const duration = tEnd - tStart;
  const idx: number[] = [];
  for (let i = 0; i < car.t.length; i++) if (car.t[i] >= tStart - 2.0 && car.t[i] <= tEnd + 2.0) idx.push(i);
  if (idx.length < 20) throw new NoCarData("no car data for this lap");
  const pick = (a: Vec) => from(idx.map((i) => a[i]));
  const t = from(idx.map((i) => car.t[i] - tStart));
  const grid = Float64Array.from({ length: Math.floor(duration / DT) + 1 }, (_, k) => k * DT);

  const speedRaw = pick(car.speed);
  const throttleRaw = pick(car.throttle);
  const rpmRaw = pick(car.rpm);
  const speed = grid.map((g) => interp(g, t, speedRaw));
  const throttle = grid.map((g) => clip(interp(g, t, throttleRaw), 0, 100));
  const rpm = grid.map((g) => interp(g, t, rpmRaw));
  const brake = step(t, pick(car.brake), grid);
  const gear = step(t, pick(car.gear), grid);
  const drs = car.drs ? step(t, pick(car.drs), grid) : null;

  const v = speed.map((s) => s / 3.6);
  const dRaw = cumulativeTrapezoid(v, grid);
  const last = grid.length - 1;
  const total = dRaw[last] + v[last] * (duration - grid[last]);
  const scale = total > 0 ? line.length / total : 1.0;
  const dist = dRaw.map((d) => clip(d * scale, 0, line.length));

  const win = Math.min(7, v.length - (1 - (v.length % 2)));
  const ax = savgol(v, win, 2, 1, DT).map((a) => clip(a / G, -6.5, 3.5));
  const ayRaw = v.map((s, i) => (-(s * s) * line.curvatureAt(dist[i])) / G); // +ve = right-hand turn
  const ay = savgol(ayRaw, win, 2).map((a) => clip(a, -6.5, 6.5));

  const phase = grid.map((_, i) => {
    const onBrake = brake[i] > 0;
    if (onBrake) return Math.abs(ay[i]) >= CORNER_G ? TRAIL_BRAKING : BRAKING;
    if (throttle[i] >= 95) return FULL_THROTTLE;
    if (throttle[i] >= 20) return PART_THROTTLE;
    return COAST;
  });

  return {
    duration: npRound(duration, 3),
    dt: DT,
    distance: roundAll(dist, 1),
    speed: roundAll(speed, 1),
    throttle: roundAll(throttle),
    brake: Array.from(brake),
    gear: Array.from(gear),
    rpm: roundAll(rpm),
    drs: drs ? Array.from(drs) : null,
    ax: roundAll(ax, 2),
    ay: roundAll(ay, 2),
    phase: Array.from(phase),
  };
}

export function distanceAtTime(car: CarSeries, tStart: number, tEnd: number, line: TrackLine, at: number[]): number[] {
  const ch = lapChannels(car, tStart, tEnd, line);
  const grid = ch.distance.map((_, k) => k * DT);
  return at.map((a) => interp(a, grid, ch.distance));
}
