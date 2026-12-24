"use client";

import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useThrottledTime, type PlaybackClock } from "@/lib/clock";
import { COLORS, sampleAt, type Sample } from "@/lib/telemetry";
import type { Car } from "./TrackMap";

const MAX_RPM = 13000;

export default function InputsPanel({
  clock,
  primary,
  compare,
}: {
  clock: PlaybackClock;
  primary: Car | null;
  compare: Car | null;
}) {
  const t = useThrottledTime(clock, 20);
  const p = primary ? sampleAt(primary.tel, t) : null;
  const c = compare ? sampleAt(compare.tel, t) : null;
  const hasDrs = primary?.tel.drs != null;

  return (
    <Box>
      <Typography variant="overline" component="div" sx={{ mb: 0.5 }}>
        Driver inputs
      </Typography>
      <Stack direction="row" spacing={3} sx={{ alignItems: "flex-end", mb: 1.5 }}>
        <Box>
          <Typography variant="h3" className="num">
            {p ? Math.round(p.speed) : "—"}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            km/h
          </Typography>
        </Box>
        <Box>
          <Typography variant="h3" className="num">
            {p ? p.gear || "N" : "—"}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            gear
          </Typography>
        </Box>
        {c && (
          <Box sx={{ pb: 0.25 }}>
            <Typography variant="h6" className="num" color="text.disabled">
              {Math.round(c.speed)} · {c.gear || "N"}
            </Typography>
            <Typography variant="caption" color="text.disabled">
              {compare?.driver.code}
            </Typography>
          </Box>
        )}
      </Stack>
      <Bar label="Throttle" color={COLORS.throttle} p={p?.throttle} c={c?.throttle} unit="%" />
      <Bar
        label="Brake"
        hint="The timing feed only reports brake on/off, not pressure. While the brake is on, the bar shows how hard the car is slowing (deceleration in g, full bar = 5 g), which also includes drag and engine braking."
        color={COLORS.brake}
        p={p ? brakeFill(p) : undefined}
        c={c ? brakeFill(c) : undefined}
        text={p ? (p.brake ? `${Math.max(0, -p.ax).toFixed(1)} g` : "off") : "—"}
      />
      <Bar
        label="RPM"
        color={COLORS.text2}
        p={p ? (p.rpm / MAX_RPM) * 100 : undefined}
        c={c ? (c.rpm / MAX_RPM) * 100 : undefined}
        text={p ? `${Math.round(p.rpm)}` : ""}
      />
      {hasDrs && p && <Drs sample={p} />}
    </Box>
  );
}

/** Brake bar fill: deceleration while the brake is on (the feed has no pressure). */
const brakeFill = (s: Sample) => (s.brake ? Math.max(8, (Math.max(0, -s.ax) / 5) * 100) : 0);

function Bar({
  label,
  color,
  p,
  c,
  unit = "",
  hint,
  text,
}: {
  label: string;
  color: string;
  p?: number;
  c?: number;
  unit?: string;
  hint?: string;
  text?: string;
}) {
  const value = text ?? (p == null ? "—" : `${Math.round(p)}${unit}`);
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: "64px 1fr 52px", alignItems: "center", columnGap: 1.25, mb: 0.9 }}>
      {hint ? (
        <Tooltip title={hint} placement="left">
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ cursor: "help", textDecoration: "underline dotted", textUnderlineOffset: 3 }}
          >
            {label}
          </Typography>
        </Tooltip>
      ) : (
        <Typography variant="body2" color="text.secondary">
          {label}
        </Typography>
      )}
      <Box sx={{ position: "relative", height: 14 }}>
        <Box sx={{ position: "absolute", inset: "0 0 5px 0", bgcolor: "#161616", borderRadius: 1 }}>
          <Box
            sx={{
              width: `${Math.min(Math.max(p ?? 0, 0), 100)}%`,
              height: "100%",
              bgcolor: color,
              borderRadius: 1,
            }}
          />
        </Box>
        {c != null && (
          <Box
            sx={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 3, bgcolor: "#161616", borderRadius: 1 }}
          >
            <Box
              sx={{
                width: `${Math.min(Math.max(c, 0), 100)}%`,
                height: "100%",
                bgcolor: COLORS.compare,
                borderRadius: 1,
              }}
            />
          </Box>
        )}
      </Box>
      <Typography variant="body2" className="num" sx={{ textAlign: "right" }}>
        {value}
      </Typography>
    </Box>
  );
}

function Drs({ sample }: { sample: Sample }) {
  const open = sample.drs === 1;
  return (
    <Box
      sx={{
        display: "inline-block",
        mt: 0.5,
        px: 1,
        py: 0.25,
        borderRadius: 1,
        border: "1px solid",
        borderColor: open ? COLORS.text : "#2a2a2a",
        color: open ? COLORS.text : COLORS.text3,
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: "0.08em",
      }}
    >
      DRS {open ? "OPEN" : "CLOSED"}
    </Box>
  );
}
