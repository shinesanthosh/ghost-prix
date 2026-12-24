"use client";

import { useCallback, useEffect, useRef } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import type { Driver, LapTelemetry, Layout } from "@/lib/api";
import { font, prepCanvas, useSize } from "@/lib/canvas";
import { useFrame, type PlaybackClock } from "@/lib/clock";
import { COLORS, PHASES, fmtClock, fmtGap, pointAt, sampleAt, timeAtDistance } from "@/lib/telemetry";

export type Car = { driver: Driver; tel: LapTelemetry };

type Props = {
  layout: Layout;
  clock: PlaybackClock;
  primary: Car | null;
  compare: Car | null;
};

const PAD = 36;
const HUD_W = 190; // left column kept free for the lap clock and gap
const LEGEND_H = 34;
const RECENT = 5; // seconds of trail drawn at full strength

export default function TrackMap({ layout, clock, primary, compare }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const staticRef = useRef<HTMLCanvasElement | null>(null);
  const hudTime = useRef<HTMLSpanElement>(null);
  const hudGap = useRef<HTMLSpanElement>(null);
  const { w, h } = useSize(wrapRef);

  // map metres (y up) -> canvas pixels (y down)
  const view = useRef({ scale: 1, ox: 0, oy: 0, minx: 0, maxy: 0 });
  const toPx = useCallback((x: number, y: number): [number, number] => {
    const v = view.current;
    return [v.ox + (x - v.minx) * v.scale, v.oy + (v.maxy - y) * v.scale];
  }, []);

  // static layer: tarmac, start line, sectors, corner numbers
  useEffect(() => {
    if (!w || !h) return;
    const minx = Math.min(...layout.x);
    const maxx = Math.max(...layout.x);
    const miny = Math.min(...layout.y);
    const maxy = Math.max(...layout.y);
    const left = w > 760 ? HUD_W : PAD;
    const availW = w - left - PAD;
    const availH = h - 2 * PAD - LEGEND_H;
    const scale = Math.min(availW / (maxx - minx), availH / (maxy - miny));
    view.current = {
      scale,
      minx,
      maxy,
      ox: left + (availW - (maxx - minx) * scale) / 2,
      oy: PAD + (availH - (maxy - miny) * scale) / 2,
    };

    const off = staticRef.current ?? document.createElement("canvas");
    staticRef.current = off;
    const ctx = prepCanvas(off, w, h);
    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const path = new Path2D();
    layout.x.forEach((x, i) => {
      const [px, py] = toPx(x, layout.y[i]);
      if (i === 0) path.moveTo(px, py);
      else path.lineTo(px, py);
    });
    path.closePath();
    ctx.strokeStyle = "#161616";
    ctx.lineWidth = 16;
    ctx.stroke(path);
    ctx.strokeStyle = COLORS.track;
    ctx.lineWidth = 10;
    ctx.stroke(path);

    const tick = (d: number, len: number, color: string, width: number) => {
      const [ax, ay] = toPx(...pointAt(layout, d - 4));
      const [bx, by] = toPx(...pointAt(layout, d + 4));
      const nx = -(by - ay);
      const ny = bx - ax;
      const n = Math.hypot(nx, ny) || 1;
      const [cx, cy] = toPx(...pointAt(layout, d));
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(cx - (nx / n) * len, cy - (ny / n) * len);
      ctx.lineTo(cx + (nx / n) * len, cy + (ny / n) * len);
      ctx.stroke();
      return [cx + (nx / n) * (len + 10), cy + (ny / n) * (len + 10)] as const;
    };
    tick(0, 11, COLORS.text, 2.5);
    ctx.font = font(10, 500);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    layout.sectors.forEach((d, i) => {
      const [lx, ly] = tick(d, 9, "#4a4a4a", 1.5);
      ctx.fillStyle = COLORS.text3;
      ctx.fillText(`S${i + 2}`, lx, ly);
    });

    ctx.font = font(11);
    for (const c of layout.corners) {
      const [px, py] = toPx(c.x, c.y);
      const a = (c.angle * Math.PI) / 180;
      const lx = px + Math.cos(a) * 20;
      const ly = py - Math.sin(a) * 20;
      ctx.fillStyle = COLORS.text2;
      ctx.fillText(String(c.number), lx, ly);
    }
  }, [layout, w, h, toPx]);

  const draw = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !w || !h) return;
      const ctx = prepCanvas(canvas, w, h);
      ctx.clearRect(0, 0, w, h);
      if (staticRef.current) ctx.drawImage(staticRef.current, 0, 0, w, h);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      if (primary) {
        const tel = primary.tel;
        const upto = Math.min(Math.floor(t / tel.dt), tel.distance.length - 1);
        const recentFrom = Math.max(0, upto - Math.round(RECENT / tel.dt));
        const pts = tel.distance.slice(0, upto + 1).map((d) => toPx(...pointAt(layout, d)));
        // the lap so far, by phase; braking drawn thicker so it doesn't rely on colour
        for (let pass = 0; pass < 2; pass++) {
          const from = pass === 0 ? 1 : recentFrom + 1;
          const to = pass === 0 ? recentFrom : upto;
          ctx.globalAlpha = pass === 0 ? 0.45 : 1;
          let i = from;
          while (i <= to) {
            const ph = tel.phase[i];
            ctx.beginPath();
            ctx.moveTo(...pts[i - 1]);
            while (i <= to && tel.phase[i] === ph) {
              ctx.lineTo(...pts[i]);
              i++;
            }
            ctx.strokeStyle = PHASES[ph].color;
            ctx.lineWidth = ph === 1 || ph === 2 ? 6 : 3.5;
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      }

      const drawCar = (car: Car, main: boolean) => {
        const s = sampleAt(car.tel, t);
        const [px, py] = toPx(...pointAt(layout, s.distance));
        ctx.beginPath();
        ctx.arc(px, py, main ? 8 : 7, 0, Math.PI * 2);
        ctx.fillStyle = main ? car.driver.color : COLORS.surface;
        ctx.fill();
        ctx.lineWidth = main ? 2 : 3;
        ctx.strokeStyle = main ? COLORS.surface : car.driver.color;
        ctx.stroke();
        if (main) {
          ctx.beginPath();
          ctx.arc(px, py, 10, 0, Math.PI * 2);
          ctx.strokeStyle = COLORS.text;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.font = font(11, main ? 600 : 500);
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const label = car.driver.code;
        const tw = ctx.measureText(label).width;
        // main car labelled on the right, the compared car on the left, so both stay readable when close
        const bx = main ? px + 13 : px - 13 - tw - 8;
        ctx.fillStyle = "rgba(0,0,0,0.75)";
        ctx.fillRect(bx, py - 9, tw + 8, 18);
        ctx.fillStyle = main ? COLORS.text : COLORS.text2;
        ctx.fillText(label, bx + 4, py);
      };
      if (compare) drawCar(compare, false);
      if (primary) drawCar(primary, true);

      if (hudTime.current) hudTime.current.textContent = fmtClock(t);
      if (hudGap.current) {
        if (primary && compare) {
          const d = sampleAt(primary.tel, t).distance;
          const reached = t <= compare.tel.duration;
          const gap = reached ? t - timeAtDistance(compare.tel, d) : null;
          hudGap.current.textContent = gap == null ? "—" : `${fmtGap(gap)} s`;
        } else hudGap.current.textContent = "";
      }
    },
    [layout, primary, compare, w, h, toPx],
  );

  useFrame(clock, draw);
  useEffect(() => draw(clock.t), [draw, clock]);

  return (
    <Box ref={wrapRef} sx={{ position: "relative", width: "100%", height: "100%", minHeight: 360 }}>
      <canvas ref={canvasRef} />
      <Box sx={{ position: "absolute", top: 12, left: 14, pointerEvents: "none" }}>
        <Typography variant="overline" component="div">
          {primary ? `${primary.driver.code} · Lap ${primary.tel.lap}` : "Lap"}
        </Typography>
        <Typography variant="h4" className="num">
          <span ref={hudTime}>0:00.0</span>
        </Typography>
        {compare && (
          <Box sx={{ mt: 1 }}>
            <Typography variant="overline" component="div">
              Gap to {compare.driver.code} (lap {compare.tel.lap})
            </Typography>
            <Typography variant="h6" className="num">
              <span ref={hudGap} />
            </Typography>
          </Box>
        )}
      </Box>
      <Box
        sx={{
          position: "absolute",
          bottom: 10,
          left: 14,
          display: "flex",
          gap: 1.75,
          flexWrap: "wrap",
          pointerEvents: "none",
        }}
      >
        {PHASES.map((p) => (
          <Box key={p.id} sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
            <Box
              sx={{
                width: 14,
                height: p.id === 1 || p.id === 2 ? 6 : 3.5,
                borderRadius: 2,
                bgcolor: p.color,
              }}
            />
            <Typography variant="caption" color="text.secondary">
              {p.label}
            </Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
