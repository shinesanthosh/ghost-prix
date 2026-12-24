// Small numeric toolkit for the physics: the parts of numpy/scipy it needs.
// Each function follows the numpy/scipy function named in its comment, so the
// results match what the original Python backend produced.

export type Vec = Float64Array;

export const vec = (n: number) => new Float64Array(n);
export const from = (a: ArrayLike<number>) => Float64Array.from(a);

export function argmin(a: ArrayLike<number>): number {
  let best = 0;
  for (let i = 1; i < a.length; i++) if (a[i] < a[best]) best = i;
  return best;
}

/** Index of the nearest point to (x, y). */
export function nearest(xs: Vec, ys: Vec, x: number, y: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < xs.length; i++) {
    const d = Math.hypot(xs[i] - x, ys[i] - y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Number of elements of the sorted array `a` that are <= v (np.searchsorted side="right"). */
export function upperBound(a: ArrayLike<number>, v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** np.interp for one point; `xp` increasing. */
export function interp(x: number, xp: ArrayLike<number>, fp: ArrayLike<number>): number {
  const n = xp.length;
  if (x <= xp[0]) return fp[0];
  if (x >= xp[n - 1]) return fp[n - 1];
  const j = upperBound(xp, x) - 1;
  return fp[j] + ((x - xp[j]) * (fp[j + 1] - fp[j])) / (xp[j + 1] - xp[j]);
}

const mod = (a: number, p: number) => ((a % p) + p) % p;

/** np.interp(x, xp, fp, period=period), prepared once for many lookups. */
export function periodicInterp(xp: ArrayLike<number>, fp: ArrayLike<number>, period: number) {
  const order = Array.from({ length: xp.length }, (_, i) => i);
  const xm = Array.from(xp, (v) => mod(v, period));
  order.sort((a, b) => xm[a] - xm[b]);
  const n = order.length;
  const xs = vec(n + 2);
  const fs = vec(n + 2);
  for (let i = 0; i < n; i++) {
    xs[i + 1] = xm[order[i]];
    fs[i + 1] = fp[order[i]];
  }
  xs[0] = xs[n] - period;
  fs[0] = fs[n];
  xs[n + 1] = xs[1] + period;
  fs[n + 1] = fs[1];
  return (x: number) => interp(mod(x, period), xs, fs);
}

/** scipy.integrate.cumulative_trapezoid(y, x, initial=0). */
export function cumulativeTrapezoid(y: Vec, x: Vec): Vec {
  const out = vec(y.length);
  for (let i = 1; i < y.length; i++) out[i] = out[i - 1] + ((y[i] + y[i - 1]) / 2) * (x[i] - x[i - 1]);
  return out;
}

/** np.percentile with linear interpolation. */
export function percentile(a: ArrayLike<number>, q: number): number {
  const s = Float64Array.from(a).sort();
  if (s.length === 0) return NaN;
  const idx = (q / 100) * (s.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

export const median = (a: ArrayLike<number>) => percentile(a, 50);

/** Moving average over a closed loop: np.convolve(wrapped, ones(n)/n, "same"). */
export function periodicMovingAverage(values: Vec, n: number): Vec {
  const L = values.length;
  const pad = vec(L + 2 * n);
  for (let i = 0; i < L + 2 * n; i++) pad[i] = values[mod(i - n, L)];
  // prefix sums for O(1) windows
  const pre = vec(pad.length + 1);
  for (let i = 0; i < pad.length; i++) pre[i + 1] = pre[i] + pad[i];
  const before = Math.floor(n / 2);
  const after = Math.floor((n - 1) / 2);
  const out = vec(L);
  for (let k = 0; k < L; k++) {
    const c = k + n;
    out[k] = (pre[c + after + 1] - pre[c - before]) / n;
  }
  return out;
}

/** np.round: round half to even at `decimals` places. */
export function npRound(x: number, decimals = 0): number {
  const f = 10 ** decimals;
  const y = x * f;
  let r = Math.round(y);
  if (Math.abs(y % 1) === 0.5) r = 2 * Math.round(y / 2);
  return r / f;
}

export const roundAll = (a: ArrayLike<number>, decimals = 0) => Array.from(a, (v) => npRound(v, decimals));

// ------------------------------------------------------------------ linear algebra

/** Solve a small dense system A x = b by Gaussian elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/** Thomas algorithm: a = sub-diagonal (a[0] unused), b = diagonal, c = super-diagonal. */
function tridiagonal(a: Vec, b: Vec, c: Vec, r: Vec): Vec {
  const n = b.length;
  const u = vec(n);
  const gam = vec(n);
  let bet = b[0];
  u[0] = r[0] / bet;
  for (let j = 1; j < n; j++) {
    gam[j] = c[j - 1] / bet;
    bet = b[j] - a[j] * gam[j];
    u[j] = (r[j] - a[j] * u[j - 1]) / bet;
  }
  for (let j = n - 2; j >= 0; j--) u[j] -= gam[j + 1] * u[j + 1];
  return u;
}

/**
 * Cyclic tridiagonal system (Sherman-Morrison): the tridiagonal system plus
 * `alpha` in the bottom-left corner and `beta` in the top-right.
 */
function cyclicTridiagonal(a: Vec, b: Vec, c: Vec, alpha: number, beta: number, r: Vec): Vec {
  const n = b.length;
  const gamma = -b[0];
  const bb = Float64Array.from(b);
  bb[0] = b[0] - gamma;
  bb[n - 1] = b[n - 1] - (alpha * beta) / gamma;
  const x = tridiagonal(a, bb, c, r);
  const u = vec(n);
  u[0] = gamma;
  u[n - 1] = alpha;
  const z = tridiagonal(a, bb, c, u);
  const fact = (x[0] + (beta * x[n - 1]) / gamma) / (1 + z[0] + (beta * z[n - 1]) / gamma);
  for (let i = 0; i < n; i++) x[i] -= fact * z[i];
  return x;
}

// ------------------------------------------------------------------ spline

/**
 * scipy.interpolate.CubicSpline(s, y, bc_type="periodic"): the unique
 * periodic C2 cubic through the knots. y[last] must equal y[0].
 */
export class PeriodicSpline {
  private M: Vec; // second derivative at each knot

  constructor(
    private s: Vec,
    private y: Vec,
  ) {
    const n = s.length - 1; // number of intervals
    const h = (i: number) => s[((i % n) + n) % n + 1] - s[((i % n) + n) % n];
    const yy = (i: number) => y[((i % n) + n) % n];
    const a = vec(n);
    const b = vec(n);
    const c = vec(n);
    const r = vec(n);
    for (let i = 0; i < n; i++) {
      const hp = h(i - 1);
      const hi = h(i);
      a[i] = hp;
      b[i] = 2 * (hp + hi);
      c[i] = hi;
      r[i] = 6 * ((yy(i + 1) - yy(i)) / hi - (yy(i) - yy(i - 1)) / hp);
    }
    const m = cyclicTridiagonal(a, b, c, c[n - 1], a[0], r);
    this.M = vec(n + 1);
    this.M.set(m);
    this.M[n] = m[0];
  }

  /** Value (deriv 0), first or second derivative at `t` in [s0, s_last). */
  at(t: number, deriv: 0 | 1 | 2 = 0): number {
    const { s, y, M } = this;
    const i = Math.min(Math.max(upperBound(s, t) - 1, 0), s.length - 2);
    const h = s[i + 1] - s[i];
    const dt = t - s[i];
    const slope = (y[i + 1] - y[i]) / h - (h * (2 * M[i] + M[i + 1])) / 6;
    const k3 = (M[i + 1] - M[i]) / (6 * h);
    if (deriv === 0) return y[i] + slope * dt + (M[i] / 2) * dt * dt + k3 * dt * dt * dt;
    if (deriv === 1) return slope + M[i] * dt + 3 * k3 * dt * dt;
    return M[i] + 6 * k3 * dt;
  }
}

// ------------------------------------------------------------------ Savitzky-Golay

/**
 * Weights w such that sum(w_j * y_j), j over a window of `win` samples, is the
 * `deriv`-th derivative at window position `pos` of the least-squares
 * polynomial of degree `order` through the window.
 */
function polyWeights(win: number, order: number, deriv: number, pos: number, delta: number): number[] {
  const p = order + 1;
  const G: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const t = Array.from({ length: win }, (_, j) => j - pos);
  for (const tj of t) for (let r = 0; r < p; r++) for (let c = 0; c < p; c++) G[r][c] += tj ** (r + c);
  const e = new Array<number>(p).fill(0);
  e[deriv] = 1;
  const z = solve(G, e);
  let fact = 1;
  for (let k = 2; k <= deriv; k++) fact *= k;
  return t.map((tj) => {
    let s = 0;
    for (let k = 0; k < p; k++) s += z[k] * tj ** k;
    return (fact * s) / delta ** deriv;
  });
}

/** scipy.signal.savgol_filter(x, win, order, deriv, delta) with the default mode="interp". */
export function savgol(x: Vec, win: number, order: number, deriv = 0, delta = 1): Vec {
  const n = x.length;
  if (win % 2 === 0 || win > n || order >= win) throw new Error(`bad savgol window ${win} for ${n} samples`);
  const half = (win - 1) / 2;
  const out = vec(n);
  const centre = polyWeights(win, order, deriv, half, delta);
  for (let i = half; i < n - half; i++) {
    let s = 0;
    for (let j = 0; j < win; j++) s += centre[j] * x[i - half + j];
    out[i] = s;
  }
  // edges: evaluate the polynomial fitted to the first / last full window
  for (let i = 0; i < half; i++) {
    const w0 = polyWeights(win, order, deriv, i, delta);
    const w1 = polyWeights(win, order, deriv, win - half + i, delta);
    let s0 = 0;
    let s1 = 0;
    for (let j = 0; j < win; j++) {
      s0 += w0[j] * x[j];
      s1 += w1[j] * x[n - win + j];
    }
    out[i] = s0;
    out[n - half + i] = s1;
  }
  return out;
}
