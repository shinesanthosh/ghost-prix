"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Layout } from "@/lib/api";
import { prepCanvas } from "@/lib/canvas";
import { useFrame, type PlaybackClock } from "@/lib/clock";
import { COLORS, pointAt, sampleAt } from "@/lib/telemetry";
import type { Car } from "./TrackMap";

const PAD = 12;

/**
 * A small circuit map for the 3D view's HUD: the outline, the start line and
 * where both cars are. Drawn on every frame without re-rendering React.
 */
export default function MiniMap({
  layout,
  clock,
  primary,
  compare,
  size = 168,
}: {
  layout: Layout;
  clock: PlaybackClock;
  primary: Car | null;
  compare: Car | null;
  size?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const staticRef = useRef<HTMLCanvasElement | null>(null);

  // map metres (y up) -> canvas pixels (y down), keeping the track's proportions
  const toPx = useMemo(() => {
    const minx = Math.min(...layout.x);
    const maxx = Math.max(...layout.x);
    const miny = Math.min(...layout.y);
    const maxy = Math.max(...layout.y);
    const avail = size - 2 * PAD;
    const scale = Math.min(avail / (maxx - minx), avail / (maxy - miny));
    const ox = PAD + (avail - (maxx - minx) * scale) / 2;
    const oy = PAD + (avail - (maxy - miny) * scale) / 2;
    return (x: number, y: number): [number, number] => [ox + (x - minx) * scale, oy + (maxy - y) * scale];
  }, [layout, size]);

  // static layer: outline and start line
  useEffect(() => {
    const off = staticRef.current ?? document.createElement("canvas");
    staticRef.current = off;
    const ctx = prepCanvas(off, size, size);
    ctx.clearRect(0, 0, size, size);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    layout.x.forEach((x, i) => {
      const [px, py] = toPx(x, layout.y[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.strokeStyle = COLORS.text3;
    ctx.lineWidth = 3;
    ctx.stroke();

    // start line: a short tick across the track
    const [ax, ay] = toPx(...pointAt(layout, -4));
    const [bx, by] = toPx(...pointAt(layout, 4));
    const [cx, cy] = toPx(...pointAt(layout, 0));
    const n = Math.hypot(by - ay, bx - ax) || 1;
    const [nx, ny] = [-(by - ay) / n, (bx - ax) / n];
    ctx.beginPath();
    ctx.moveTo(cx - nx * 6, cy - ny * 6);
    ctx.lineTo(cx + nx * 6, cy + ny * 6);
    ctx.strokeStyle = COLORS.text;
    ctx.lineWidth = 2;
    ctx.stroke();
  }, [layout, size, toPx]);

  const draw = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = prepCanvas(canvas, size, size);
      ctx.clearRect(0, 0, size, size);
      if (staticRef.current) ctx.drawImage(staticRef.current, 0, 0, size, size);

      const dot = (car: Car, main: boolean) => {
        if (!main && t > car.tel.duration) return;
        const [px, py] = toPx(...pointAt(layout, sampleAt(car.tel, t).distance));
        ctx.beginPath();
        ctx.arc(px, py, main ? 5 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = main ? car.driver.color : COLORS.surface;
        ctx.fill();
        ctx.lineWidth = main ? 1.5 : 2;
        ctx.strokeStyle = main ? COLORS.surface : car.driver.color;
        ctx.stroke();
        if (main) {
          ctx.beginPath();
          ctx.arc(px, py, 7, 0, Math.PI * 2);
          ctx.strokeStyle = COLORS.text;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      };
      // the compared car underneath, so yours stays visible when they overlap
      if (compare) dot(compare, false);
      if (primary) dot(primary, true);
    },
    [layout, primary, compare, size, toPx],
  );

  useFrame(clock, draw);
  useEffect(() => draw(clock.t), [draw, clock]);

  return <canvas ref={canvasRef} style={{ width: size, height: size, display: "block" }} aria-hidden />;
}
