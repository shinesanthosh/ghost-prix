"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

/**
 * The replay clock. Time is seconds since the start of the lap.
 * Canvases subscribe to every animation frame; React UI reads the
 * play/pause/rate state, or a throttled copy of the time.
 */
export class PlaybackClock {
  t = 0;
  rate = 1;
  playing = false;
  duration = 0;
  onEnd: (() => void) | null = null;

  private raf = 0;
  private last = 0;
  private version = 0;
  private frameSubs = new Set<(t: number) => void>();
  private stateSubs = new Set<() => void>();

  subscribeFrame = (fn: (t: number) => void) => {
    this.frameSubs.add(fn);
    return () => void this.frameSubs.delete(fn);
  };

  subscribeState = (fn: () => void) => {
    this.stateSubs.add(fn);
    return () => void this.stateSubs.delete(fn);
  };

  getVersion = () => this.version;

  setOnEnd(fn: (() => void) | null) {
    this.onEnd = fn;
  }

  play() {
    if (this.duration <= 0) return;
    if (this.t >= this.duration - 1e-3) this.t = 0;
    if (this.playing) return;
    this.playing = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
    this.emitState();
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.emitState();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(t: number) {
    this.t = Math.min(Math.max(t, 0), this.duration);
    this.emitFrame();
  }

  setRate(rate: number) {
    this.rate = rate;
    this.emitState();
  }

  setDuration(d: number) {
    this.duration = d;
    if (this.t > d) this.t = d;
    this.emitState();
    this.emitFrame();
  }

  /** Redraw subscribers without changing time (e.g. after new data arrives). */
  refresh() {
    this.emitFrame();
  }

  private tick = (now: number) => {
    const dt = Math.min((now - this.last) / 1000, 0.25);
    this.last = now;
    this.t += dt * this.rate;
    if (this.t >= this.duration) {
      this.t = this.duration;
      this.playing = false;
      this.emitFrame();
      this.emitState();
      this.onEnd?.();
      return;
    }
    this.emitFrame();
    this.raf = requestAnimationFrame(this.tick);
  };

  private emitFrame() {
    for (const fn of this.frameSubs) fn(this.t);
  }

  private emitState() {
    this.version++;
    for (const fn of this.stateSubs) fn();
  }
}

/** Re-render when play/pause, rate or duration change. */
export function useClockState(clock: PlaybackClock) {
  useSyncExternalStore(clock.subscribeState, clock.getVersion, clock.getVersion);
  return { playing: clock.playing, rate: clock.rate, duration: clock.duration };
}

/** Call `fn` on every frame (and on seeks), without re-rendering. */
export function useFrame(clock: PlaybackClock, fn: (t: number) => void) {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => clock.subscribeFrame((t) => ref.current(t)), [clock]);
}

/**
 * The clock's time for React UI, updated at most `hz` times a second.
 * Built on useSyncExternalStore so a component that mounts while the clock is
 * moving (e.g. a lazily loaded view) still starts from the current time.
 */
export function useThrottledTime(clock: PlaybackClock, hz = 20) {
  const store = useMemo(() => timeStore(clock, hz), [clock, hz]);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** An external store over the clock's time that notifies at most `hz` times a second. */
function timeStore(clock: PlaybackClock, hz: number) {
  let value = clock.t;
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    subscribe(onChange: () => void) {
      value = clock.t;
      const unsub = clock.subscribeFrame((now) => {
        const wall = performance.now();
        if (wall - last >= 1000 / hz) {
          last = wall;
          value = now;
          onChange();
        } else if (!timer) {
          // make sure the final value of a burst (seek, pause) is shown
          timer = setTimeout(() => {
            timer = null;
            last = performance.now();
            value = clock.t;
            onChange();
          }, 1000 / hz);
        }
      });
      return () => {
        unsub();
        if (timer) clearTimeout(timer);
        timer = null;
      };
    },
    get: () => value,
  };
}
