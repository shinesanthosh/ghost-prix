"""Track geometry and derived car physics.

OpenF1 gives speed/throttle/brake/gear/RPM/DRS and X/Y position at ~4 Hz.
Everything else here is derived:

* The track centre line is the official circuit outline, fitted with a
  periodic spline and started at the timing line.
* Distance along the lap is the integral of speed, scaled to the track length.
  The car is drawn on the centre line at that distance, which gives smooth
  motion that raw 4 Hz positions can't.
* Longitudinal g = dv/dt. Lateral g = v^2 * curvature of the centre line.
* Phases label what the driver is doing from brake, throttle and lateral g:
  full throttle, braking, trail braking (braking while cornering), part throttle
  (20-95%, e.g. feeding in power on exit) and coasting (off both pedals).
"""

from dataclasses import dataclass

import numpy as np
from scipy.integrate import cumulative_trapezoid
from scipy.interpolate import CubicSpline
from scipy.signal import savgol_filter

G = 9.80665
DT = 0.1  # output sample period, seconds
CORNER_G = 1.2  # |lateral g| above this counts as cornering

# phase codes (the frontend has the matching labels and colours)
FULL_THROTTLE, BRAKING, TRAIL_BRAKING, COAST, PART_THROTTLE = range(5)


class TrackLine:
    """Closed centre line, sampled every `step` metres from the timing line."""

    def __init__(self, x_dm, y_dm, start_dm, ahead_dm, rotation_deg: float, step: float = 2.0):
        x = np.asarray(x_dm, float) / 10.0  # F1 positions are in decimetres
        y = np.asarray(y_dm, float) / 10.0
        if np.hypot(x[0] - x[-1], y[0] - y[-1]) < 1.0:
            x, y = x[:-1], y[:-1]
        sx, sy = start_dm[0] / 10.0, start_dm[1] / 10.0
        ax_, ay_ = ahead_dm[0] / 10.0, ahead_dm[1] / 10.0

        # start the outline at the point nearest the timing line
        i0 = int(np.argmin(np.hypot(x - sx, y - sy)))
        x, y = np.roll(x, -i0), np.roll(y, -i0)
        # make the outline run in the driving direction
        j = int(np.argmin(np.hypot(x - ax_, y - ay_)))
        if j > len(x) / 2:
            x = np.concatenate([x[:1], x[1:][::-1]])
            y = np.concatenate([y[:1], y[1:][::-1]])

        xc, yc = np.append(x, x[0]), np.append(y, y[0])
        s = np.concatenate([[0.0], np.cumsum(np.hypot(np.diff(xc), np.diff(yc)))])
        fx = CubicSpline(s, xc, bc_type="periodic")
        fy = CubicSpline(s, yc, bc_type="periodic")
        n = int(s[-1] // step)
        ss = np.linspace(0.0, s[-1], n, endpoint=False)
        px, py = fx(ss), fy(ss)
        # true arc length of the fitted curve
        seg = np.hypot(np.diff(np.append(px, px[0])), np.diff(np.append(py, py[0])))
        self.d = np.concatenate([[0.0], np.cumsum(seg)[:-1]])
        self.length = float(seg.sum())
        self.x, self.y = px, py

        dx, dy = fx(ss, 1), fy(ss, 1)
        ddx, ddy = fx(ss, 2), fy(ss, 2)
        k = (dx * ddy - dy * ddx) / np.power(dx * dx + dy * dy, 1.5)
        # smooth over ~50 m, wrapping round the lap: cars take a wider line
        # through chicanes than the drawn outline, so raw curvature overstates g
        w = max(5, int(50 / step) | 1)
        pad = w
        kp = np.concatenate([k[-pad:], k, k[:pad]])
        self.curvature = savgol_filter(kp, w, 2)[pad:-pad]  # +ve = left turn

        r = np.deg2rad(rotation_deg)
        self.rotation = rotation_deg
        self._cos, self._sin = np.cos(r), np.sin(r)

    def rotate(self, x, y):
        """Rotate into the conventional map orientation (y up)."""
        return x * self._cos - y * self._sin, x * self._sin + y * self._cos

    def distance_of(self, x_m: float, y_m: float) -> float:
        i = int(np.argmin(np.hypot(self.x - x_m, self.y - y_m)))
        return float(self.d[i])

    def _smooth(self, values: np.ndarray, metres: float) -> np.ndarray:
        """Periodic moving average over `metres` of track."""
        n = max(1, int(metres / (self.length / len(values))))
        pad = np.concatenate([values[-n:], values, values[:n]])
        return np.convolve(pad, np.ones(n) / n, mode="same")[n:-n]

    def elevation(self, xs_m, ys_m, zs_m) -> np.ndarray:
        """Height of every centre-line point (m, lowest = 0) from position samples."""
        d = np.array([self.distance_of(x, y) for x, y in zip(xs_m, ys_m)])
        order = np.argsort(d)
        z = np.interp(self.d, d[order], np.asarray(zs_m)[order], period=self.length)
        z = self._smooth(z, 80)
        return z - z.min()

    def centre_offsets(self, width: float) -> np.ndarray:
        """Estimated offset of the track's middle from the driven line (m, +ve = left).

        The circuit outline is the line the cars drive, not the middle of the
        road. Real cars run wide on entry, clip the apex and run wide on exit,
        so the road's middle sits towards the inside before a corner and
        towards the outside at the apex: approximated from short-range minus
        long-range curvature.
        """
        diff = self._smooth(self.curvature, 40) - self._smooth(self.curvature, 300)
        scale = float(np.percentile(np.abs(diff), 90)) or 1e-6
        centre = -(width / 2 - 1.0) * np.tanh(diff / scale)
        return self._smooth(centre, 30)

    def curvature_at(self, dist):
        return np.interp(np.mod(dist, self.length), self.d, self.curvature, period=self.length)


@dataclass
class CarSeries:
    """One driver's car data for the whole race, as numpy arrays."""

    t: np.ndarray  # unix seconds
    speed: np.ndarray  # km/h
    throttle: np.ndarray  # %
    brake: np.ndarray  # 0/1
    gear: np.ndarray
    rpm: np.ndarray
    drs: np.ndarray | None  # 0/1 open, None when the feed has no DRS (2026)


def _step(t, values, grid):
    idx = np.clip(np.searchsorted(t, grid, side="right") - 1, 0, len(t) - 1)
    return values[idx]


def lap_channels(car: CarSeries, t_start: float, t_end: float, line: TrackLine) -> dict:
    duration = t_end - t_start
    m = (car.t >= t_start - 2.0) & (car.t <= t_end + 2.0)
    if m.sum() < 20:
        raise ValueError("no car data for this lap")
    t = car.t[m] - t_start
    grid = np.arange(int(np.floor(duration / DT)) + 1) * DT

    speed = np.interp(grid, t, car.speed[m])
    throttle = np.clip(np.interp(grid, t, car.throttle[m]), 0, 100)
    rpm = np.interp(grid, t, car.rpm[m])
    brake = _step(t, car.brake[m], grid)
    gear = _step(t, car.gear[m], grid)
    drs = _step(t, car.drs[m], grid) if car.drs is not None else None

    v = speed / 3.6
    d_raw = cumulative_trapezoid(v, grid, initial=0.0)
    total = d_raw[-1] + v[-1] * (duration - grid[-1])
    dist = np.clip(d_raw * (line.length / total if total > 0 else 1.0), 0, line.length)

    win = min(7, len(v) - (1 - len(v) % 2))
    ax = savgol_filter(v, win, 2, deriv=1, delta=DT) / G
    ay = -(v**2) * line.curvature_at(dist) / G  # +ve = right-hand turn
    ay = savgol_filter(ay, win, 2)
    ax = np.clip(ax, -6.5, 3.5)
    ay = np.clip(ay, -6.5, 6.5)

    cornering = np.abs(ay) >= CORNER_G
    on_brake = brake > 0
    phase = np.full(len(grid), COAST, dtype=int)
    phase[~on_brake & (throttle >= 95)] = FULL_THROTTLE
    phase[~on_brake & (throttle >= 20) & (throttle < 95)] = PART_THROTTLE
    phase[on_brake & ~cornering] = BRAKING
    phase[on_brake & cornering] = TRAIL_BRAKING

    return {
        "duration": round(duration, 3),
        "dt": DT,
        "distance": np.round(dist, 1).tolist(),
        "speed": np.round(speed, 1).tolist(),
        "throttle": np.round(throttle).astype(int).tolist(),
        "brake": brake.astype(int).tolist(),
        "gear": gear.astype(int).tolist(),
        "rpm": np.round(rpm).astype(int).tolist(),
        "drs": drs.astype(int).tolist() if drs is not None else None,
        "ax": np.round(ax, 2).tolist(),
        "ay": np.round(ay, 2).tolist(),
        "phase": phase.tolist(),
    }


def distance_at_time(car: CarSeries, t_start: float, t_end: float, line: TrackLine, at: list[float]) -> list[float]:
    ch = lap_channels(car, t_start, t_end, line)
    grid = np.arange(len(ch["distance"])) * DT
    return [float(np.interp(a, grid, ch["distance"])) for a in at]
