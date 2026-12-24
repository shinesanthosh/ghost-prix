"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import type { LapTelemetry, Layout } from "@/lib/api";
import { font, prepCanvas, useSize } from "@/lib/canvas";
import { useFrame, type PlaybackClock } from "@/lib/clock";
import { COLORS, fmtGap, gapSeries, sampleAt, timeAtDistance } from "@/lib/telemetry";
import type { Car } from "./TrackMap";

type Strip = {
  key: "gap" | "speed" | "throttle" | "brake" | "ax" | "ay";
  label: string;
  h: number;
  min: number;
  max: number;
  color: string;
  zero?: boolean;
  ticks?: number[];
};

const LEFT = 58;
const RIGHT = 14;
const TOP = 6;
const GAP = 16;
const AXIS = 22;

const BASE_STRIPS: Strip[] = [
  { key: "speed", label: "Speed km/h", h: 120, min: 0, max: 360, color: COLORS.text, ticks: [100, 200, 300] },
  { key: "throttle", label: "Throttle %", h: 56, min: 0, max: 100, color: COLORS.throttle, ticks: [50, 100] },
  { key: "brake", label: "Brake", h: 26, min: 0, max: 1, color: COLORS.brake },
  { key: "ax", label: "Brake/accel g", h: 76, min: -5, max: 2, color: COLORS.text, zero: true, ticks: [-4, -2, 2] },
  { key: "ay", label: "Cornering g", h: 76, min: -6, max: 6, color: COLORS.text, zero: true, ticks: [-4, 4] },
];

export default function TraceCharts({
  layout,
  clock,
  primary,
  compare,
}: {
  layout: Layout;
  clock: PlaybackClock;
  primary: Car | null;
  compare: Car | null;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const overRef = useRef<HTMLCanvasElement>(null);
  const { w } = useSize(wrapRef);
  const [hover, setHover] = useState<{ x: number; d: number } | null>(null);

  const gap = useMemo(() => (primary && compare ? gapSeries(primary.tel, compare.tel) : null), [primary, compare]);
  const strips = useMemo(() => {
    const out = [...BASE_STRIPS];
    if (gap) {
      const ext = Math.max(0.2, ...gap.map((g) => Math.abs(g)));
      const lim = Math.ceil(ext * 10) / 10;
      out.unshift({
        key: "gap",
        label: `Gap to ${compare!.driver.code} s`,
        h: 70,
        min: -lim,
        max: lim,
        color: COLORS.text,
        zero: true,
        ticks: [-lim, lim],
      });
    }
    let y = TOP;
    return out.map((s) => {
      const top = y;
      y += s.h + GAP;
      return { ...s, top };
    });
  }, [gap, compare]);
  const height = strips.reduce((a, s) => a + s.h + GAP, TOP) + AXIS;

  const xOf = useCallback((d: number) => LEFT + (d / layout.length) * (w - LEFT - RIGHT), [layout.length, w]);
  const dOf = useCallback((x: number) => ((x - LEFT) / (w - LEFT - RIGHT)) * layout.length, [layout.length, w]);

  // static traces
  useEffect(() => {
    const canvas = baseRef.current;
    if (!canvas || !w) return;
    const ctx = prepCanvas(canvas, w, height);
    ctx.clearRect(0, 0, w, height);

    // sectors and corner apexes run through every strip
    ctx.strokeStyle = "#151515";
    ctx.lineWidth = 1;
    for (const c of layout.corners) {
      ctx.beginPath();
      ctx.moveTo(xOf(c.distance), TOP);
      ctx.lineTo(xOf(c.distance), height - AXIS);
      ctx.stroke();
    }
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = "#2c2c2c";
    for (const d of layout.sectors) {
      ctx.beginPath();
      ctx.moveTo(xOf(d), TOP);
      ctx.lineTo(xOf(d), height - AXIS);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    for (const s of strips) {
      const yOf = (v: number) => s.top + s.h - ((v - s.min) / (s.max - s.min)) * s.h;
      ctx.strokeStyle = COLORS.grid;
      ctx.strokeRect(LEFT + 0.5, s.top + 0.5, w - LEFT - RIGHT - 1, s.h - 1);
      ctx.font = font(9);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = COLORS.text3;
      for (const tv of s.ticks ?? []) {
        ctx.fillText(s.key === "gap" ? fmtGap(tv, 1) : String(tv), LEFT - 6, yOf(tv));
        ctx.strokeStyle = COLORS.grid;
        ctx.beginPath();
        ctx.moveTo(LEFT, yOf(tv));
        ctx.lineTo(w - RIGHT, yOf(tv));
        ctx.stroke();
      }
      if (s.zero) {
        ctx.strokeStyle = COLORS.axis;
        ctx.beginPath();
        ctx.moveTo(LEFT, yOf(0));
        ctx.lineTo(w - RIGHT, yOf(0));
        ctx.stroke();
        ctx.fillText("0", LEFT - 6, yOf(0));
      }

      if (s.key === "brake") {
        // primary in the top half, compare in the bottom half
        const blocks = (tel: LapTelemetry, y: number, hh: number, color: string) => {
          ctx.fillStyle = color;
          for (let i = 1; i < tel.brake.length; i++) {
            if (!tel.brake[i]) continue;
            const x0 = xOf(tel.distance[i - 1]);
            ctx.fillRect(x0, y, Math.max(1, xOf(tel.distance[i]) - x0), hh);
          }
        };
        if (primary) blocks(primary.tel, s.top + 3, compare ? s.h / 2 - 4 : s.h - 6, COLORS.brake);
        if (compare) blocks(compare.tel, s.top + s.h / 2 + 1, s.h / 2 - 4, COLORS.compare);
        continue;
      }

      const line = (xs: number[], ys: number[], color: string, dashed: boolean, width: number) => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(LEFT, s.top, w - LEFT - RIGHT, s.h);
        ctx.clip();
        ctx.beginPath();
        xs.forEach((d, i) => {
          const x = xOf(d);
          const y = yOf(Math.min(Math.max(ys[i], s.min), s.max));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dashed ? [4, 3] : []);
        ctx.stroke();
        ctx.restore();
      };

      if (s.key === "gap") {
        if (primary && gap) line(primary.tel.distance, gap, COLORS.text, false, 1.75);
        ctx.fillStyle = COLORS.text3;
        ctx.font = font(9.5);
        ctx.textAlign = "right";
        ctx.textBaseline = "top";
        ctx.fillText(`above 0: ${primary?.driver.code} slower`, w - RIGHT - 6, s.top + 4);
        continue;
      }
      if (compare) line(compare.tel.distance, compare.tel[s.key], COLORS.compare, true, 1.25);
      if (primary) line(primary.tel.distance, primary.tel[s.key], s.color, false, 1.75);
    }

    ctx.font = font(10, 500);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const s of strips) {
      const tw = ctx.measureText(s.label).width;
      ctx.fillStyle = "rgba(13,13,13,0.88)";
      ctx.fillRect(LEFT + 1, s.top + 1, tw + 12, 16);
      ctx.fillStyle = COLORS.text2;
      ctx.fillText(s.label, LEFT + 7, s.top + 9);
    }

    // distance axis with corner numbers
    const axisY = height - AXIS + 4;
    ctx.font = font(10);
    ctx.textBaseline = "top";
    ctx.textAlign = "center";
    ctx.fillStyle = COLORS.text2;
    let lastX = -100;
    for (const c of [...layout.corners].sort((a, b) => a.distance - b.distance)) {
      const x = xOf(c.distance);
      if (x - lastX < 18) continue;
      ctx.fillText(`T${c.number}`, x, axisY);
      lastX = x;
    }
    ctx.fillStyle = COLORS.text3;
    ctx.textAlign = "left";
    ctx.fillText("0 m", LEFT, axisY);
    ctx.textAlign = "right";
    ctx.fillText(`${Math.round(layout.length)} m`, w - RIGHT, axisY);
  }, [w, height, strips, layout, primary, compare, gap, xOf]);

  // playhead
  const draw = useCallback(
    (t: number) => {
      const canvas = overRef.current;
      if (!canvas || !w) return;
      const ctx = prepCanvas(canvas, w, height);
      ctx.clearRect(0, 0, w, height);
      if (compare) {
        const x = xOf(sampleAt(compare.tel, t).distance);
        ctx.fillStyle = COLORS.compare;
        ctx.beginPath();
        ctx.moveTo(x - 4, 0);
        ctx.lineTo(x + 4, 0);
        ctx.lineTo(x, 6);
        ctx.fill();
      }
      if (primary) {
        const x = xOf(sampleAt(primary.tel, t).distance);
        ctx.strokeStyle = COLORS.text;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, TOP);
        ctx.lineTo(x, height - AXIS);
        ctx.stroke();
      }
      if (hover) {
        ctx.strokeStyle = "rgba(239,239,239,0.35)";
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(hover.x, TOP);
        ctx.lineTo(hover.x, height - AXIS);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    },
    [w, height, primary, compare, hover, xOf],
  );
  useFrame(clock, draw);
  useEffect(() => draw(clock.t), [draw, clock]);

  const onMove = (e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x < LEFT || x > w - RIGHT) return setHover(null);
    setHover({ x, d: dOf(x) });
  };
  const onClick = () => {
    if (hover && primary) clock.seek(timeAtDistance(primary.tel, hover.d));
  };

  const tip = hover && primary ? tooltipRows(hover.d, primary, compare, layout) : null;

  return (
    <Box>
      <Stack direction="row" spacing={2.5} sx={{ alignItems: "center", mb: 1, pl: `${LEFT}px` }}>
        {primary && <Legend label={`${primary.driver.code} · lap ${primary.tel.lap}`} />}
        {compare && <Legend label={`${compare.driver.code} · lap ${compare.tel.lap}`} dashed />}
        <Typography variant="caption" color="text.disabled" sx={{ ml: "auto !important" }}>
          Click a point to jump there
        </Typography>
      </Stack>
      <Box
        ref={wrapRef}
        sx={{ position: "relative", width: "100%", height, cursor: "crosshair" }}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        onClick={onClick}
      >
        <canvas ref={baseRef} style={{ position: "absolute", inset: 0 }} />
        <canvas ref={overRef} style={{ position: "absolute", inset: 0 }} />
        {tip && hover && (
          <Box
            sx={{
              position: "absolute",
              top: 8,
              left: hover.x > w / 2 ? hover.x - 212 : hover.x + 12,
              width: 200,
              p: 1,
              bgcolor: "rgba(10,10,10,0.94)",
              border: "1px solid #262626",
              borderRadius: 1,
              pointerEvents: "none",
            }}
          >
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
              {tip.title}
            </Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: "1fr auto auto", columnGap: 1.5 }}>
              {tip.rows.map((r) => (
                <Row key={r[0]} cells={r} />
              ))}
            </Box>
          </Box>
        )}
      </Box>
    </Box>
  );
}

function Row({ cells }: { cells: string[] }) {
  return (
    <>
      <Typography variant="caption" color="text.secondary">
        {cells[0]}
      </Typography>
      <Typography variant="caption" className="num" sx={{ textAlign: "right" }}>
        {cells[1]}
      </Typography>
      <Typography variant="caption" className="num" color="text.disabled" sx={{ textAlign: "right" }}>
        {cells[2]}
      </Typography>
    </>
  );
}

function Legend({ label, dashed = false }: { label: string; dashed?: boolean }) {
  return (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
      <Box
        sx={{ width: 18, borderTop: `2px ${dashed ? "dashed" : "solid"} ${dashed ? COLORS.compare : COLORS.text}` }}
      />
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Stack>
  );
}

function tooltipRows(d: number, primary: Car, compare: Car | null, layout: Layout) {
  const p = sampleAt(primary.tel, timeAtDistance(primary.tel, d));
  const c = compare ? sampleAt(compare.tel, timeAtDistance(compare.tel, d)) : null;
  const near = layout.corners.reduce((best, k) => (Math.abs(k.distance - d) < Math.abs(best.distance - d) ? k : best));
  const where = Math.abs(near.distance - d) < 120 ? ` · T${near.number}${near.name ? ` ${near.name}` : ""}` : "";
  const rows: string[][] = [
    ["", primary.driver.code, compare?.driver.code ?? ""],
    ["Speed", `${Math.round(p.speed)}`, c ? `${Math.round(c.speed)}` : ""],
    ["Throttle", `${Math.round(p.throttle)}%`, c ? `${Math.round(c.throttle)}%` : ""],
    ["Brake", p.brake ? "on" : "off", c ? (c.brake ? "on" : "off") : ""],
    ["Gear", `${p.gear}`, c ? `${c.gear}` : ""],
    ["Long g", p.ax.toFixed(1), c ? c.ax.toFixed(1) : ""],
    ["Lat g", p.ay.toFixed(1), c ? c.ay.toFixed(1) : ""],
  ];
  if (c) rows.push(["Gap", `${fmtGap(p.t - c.t)} s`, ""]);
  return { title: `${Math.round(d)} m${where}`, rows };
}
