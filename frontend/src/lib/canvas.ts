"use client";

import { useEffect, useState, type RefObject } from "react";

/** Track an element's CSS size. */
export function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ w: Math.round(width), h: Math.round(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Size a canvas for the device pixel ratio and return a context in CSS pixels. */
export function prepCanvas(canvas: HTMLCanvasElement, w: number, h: number) {
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

const families: Record<string, string> = {};

/** A canvas font string. Canvas can't read CSS variables, so resolve them here. */
export function font(size: number, weight = 400) {
  const key = "--font-roboto";
  if (!families[key]) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(key).trim();
    if (v) families[key] = v;
  }
  const fallback = "Roboto, system-ui, sans-serif";
  return `${weight} ${size}px ${families[key] ? `${families[key]}, ` : ""}${fallback}`;
}
