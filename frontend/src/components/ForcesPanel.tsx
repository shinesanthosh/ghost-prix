"use client";

import { useCallback, useEffect, useRef } from "react";
import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { font, prepCanvas, useSize } from "@/lib/canvas";
import { useFrame, useThrottledTime, type PlaybackClock } from "@/lib/clock";
import { COLORS, PHASES, sampleAt, type Sample } from "@/lib/telemetry";
import type { Car } from "./TrackMap";

const MAX_G = 5;
const TRAIL = 1.5; // seconds

export default function ForcesPanel({
  clock,
  primary,
  compare,
}: {
  clock: PlaybackClock;
  primary: Car | null;
  compare: Car | null;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cloudRef = useRef<HTMLCanvasElement | null>(null);
  const { w } = useSize(wrapRef);
  const size = Math.max(0, Math.min(w, 300));

  const geom = useCallback(() => {
    const c = size / 2;
    const r = c - 26;
    return { c, r, gx: (g: number) => c + (g / MAX_G) * r, gy: (g: number) => c - (g / MAX_G) * r };
  }, [size]);

  // background: rings, axes, and every sample of the lap (its grip envelope)
  useEffect(() => {
    if (!size) return;
    const off = cloudRef.current ?? document.createElement("canvas");
    cloudRef.current = off;
    const ctx = prepCanvas(off, size, size);
    const { c, r, gx, gy } = geom();
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    for (let g = 1; g <= MAX_G; g++) {
      ctx.beginPath();
      ctx.arc(c, c, (g / MAX_G) * r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = COLORS.axis;
    ctx.beginPath();
    ctx.moveTo(c - r, c);
    ctx.lineTo(c + r, c);
    ctx.moveTo(c, c - r);
    ctx.lineTo(c, c + r);
    ctx.stroke();
    ctx.fillStyle = COLORS.text3;
    ctx.font = font(9);
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    for (let g = 1; g <= MAX_G; g++) ctx.fillText(`${g}g`, c + 3, c - (g / MAX_G) * r - 1);
    ctx.fillStyle = COLORS.text2;
    ctx.font = font(10, 500);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ACCEL", c, 10);
    ctx.fillText("BRAKE", c, size - 10);
    ctx.save();
    ctx.translate(10, c);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("LEFT", 0, 0);
    ctx.restore();
    ctx.save();
    ctx.translate(size - 10, c);
    ctx.rotate(Math.PI / 2);
    ctx.fillText("RIGHT", 0, 0);
    ctx.restore();

    if (primary) {
      ctx.fillStyle = "rgba(239,239,239,0.16)";
      const { ax, ay } = primary.tel;
      for (let i = 0; i < ax.length; i++) {
        ctx.beginPath();
        ctx.arc(gx(ay[i]), gy(ax[i]), 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [size, geom, primary]);

  const draw = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !size) return;
      const ctx = prepCanvas(canvas, size, size);
      ctx.clearRect(0, 0, size, size);
      if (cloudRef.current) ctx.drawImage(cloudRef.current, 0, 0, size, size);
      const { gx, gy } = geom();

      if (compare) {
        const s = sampleAt(compare.tel, t);
        ctx.beginPath();
        ctx.arc(gx(s.ay), gy(s.ax), 6, 0, Math.PI * 2);
        ctx.strokeStyle = COLORS.compare;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (primary) {
        const tel = primary.tel;
        const steps = Math.round(TRAIL / tel.dt);
        for (let k = steps; k >= 1; k--) {
          const tt = t - k * tel.dt;
          if (tt < 0) continue;
          const s = sampleAt(tel, tt);
          ctx.globalAlpha = 0.15 + 0.6 * (1 - k / steps);
          ctx.fillStyle = PHASES[s.phase].color;
          ctx.beginPath();
          ctx.arc(gx(s.ay), gy(s.ax), 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        const s = sampleAt(tel, t);
        ctx.beginPath();
        ctx.arc(gx(s.ay), gy(s.ax), 7, 0, Math.PI * 2);
        ctx.fillStyle = PHASES[s.phase].color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = COLORS.surface;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(gx(s.ay), gy(s.ax), 9, 0, Math.PI * 2);
        ctx.strokeStyle = COLORS.text;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    },
    [size, geom, primary, compare],
  );

  useFrame(clock, draw);
  useEffect(() => draw(clock.t), [draw, clock]);

  const t = useThrottledTime(clock, 15);
  const p = primary ? sampleAt(primary.tel, t) : null;
  const c = compare ? sampleAt(compare.tel, t) : null;

  return (
    <Box>
      <Stack direction="row" sx={{ alignItems: "baseline", justifyContent: "space-between", mb: 1 }}>
        <Tooltip
          title="Derived: braking/acceleration from the change in speed, cornering from speed and the curvature of the track. The faint cloud is every moment of this lap: its edge is the grip the driver used."
          placement="top-start"
        >
          <Typography variant="overline" sx={{ cursor: "help" }}>
            G-forces (derived)
          </Typography>
        </Tooltip>
        {p && <PhaseLabel sample={p} />}
      </Stack>
      <Box ref={wrapRef} sx={{ display: "flex", justifyContent: "center" }}>
        <canvas ref={canvasRef} />
      </Box>
      <Box sx={{ display: "grid", gridTemplateColumns: "auto 1fr 1fr", columnGap: 2, rowGap: 0.5, mt: 1.5 }}>
        <span />
        <Typography variant="caption" color="text.secondary" sx={{ textAlign: "right" }}>
          {primary?.driver.code}
        </Typography>
        <Typography variant="caption" color="text.disabled" sx={{ textAlign: "right" }}>
          {compare?.driver.code ?? ""}
        </Typography>
        <GRow label="Braking / accel" p={p?.ax} c={c?.ax} fmt={longG} />
        <GRow label="Cornering" p={p?.ay} c={c?.ay} fmt={latG} />
        <GRow
          label="Combined"
          p={p ? Math.hypot(p.ax, p.ay) : undefined}
          c={c ? Math.hypot(c.ax, c.ay) : undefined}
          fmt={(g) => `${g.toFixed(1)} g`}
        />
      </Box>
    </Box>
  );
}

const longG = (g: number) => `${g < -0.05 ? "Brake" : g > 0.05 ? "Accel" : ""} ${Math.abs(g).toFixed(1)} g`;
const latG = (g: number) => `${g > 0.05 ? "Right" : g < -0.05 ? "Left" : ""} ${Math.abs(g).toFixed(1)} g`;

function GRow({ label, p, c, fmt }: { label: string; p?: number; c?: number; fmt: (g: number) => string }) {
  return (
    <>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" className="num" sx={{ textAlign: "right" }}>
        {p == null ? "—" : fmt(p)}
      </Typography>
      <Typography variant="body2" className="num" color="text.disabled" sx={{ textAlign: "right" }}>
        {c == null ? "" : fmt(c)}
      </Typography>
    </>
  );
}

function PhaseLabel({ sample }: { sample: Sample }) {
  const ph = PHASES[sample.phase];
  return (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
      <Box sx={{ width: 9, height: 9, borderRadius: "50%", bgcolor: ph.color }} />
      <Typography variant="body2">{ph.label}</Typography>
    </Stack>
  );
}
