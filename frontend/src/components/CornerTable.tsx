"use client";

import { useMemo } from "react";
import Box from "@mui/material/Box";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import type { Layout } from "@/lib/api";
import type { PlaybackClock } from "@/lib/clock";
import { cornerStats, fmtGap, groupCorners, timeAtDistance, type CornerStats } from "@/lib/telemetry";
import type { Car } from "./TrackMap";

type Col = { label: string; get: (s: CornerStats) => string; hint?: string };

const COLS: Col[] = [
  {
    label: "Brakes at",
    get: (s) => (s.brakeBefore == null ? "flat" : `${Math.round(s.brakeBefore)} m`),
    hint: "before the first apex",
  },
  { label: "Peak brake", get: (s) => `${Math.abs(s.peakBrakeG).toFixed(1)} g` },
  { label: "Min speed", get: (s) => `${Math.round(s.minSpeed)}` },
  { label: "Gear", get: (s) => `${s.gearAtMin}` },
  { label: "Peak corner", get: (s) => `${Math.abs(s.peakLatG).toFixed(1)} g` },
  { label: "Exit speed", get: (s) => `${Math.round(s.exitSpeed)}`, hint: "150 m after the last apex" },
  { label: "Section", get: (s) => s.sectionTime.toFixed(3), hint: "from 300 m before to 150 m after" },
];

export default function CornerTable({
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
  const groups = useMemo(() => groupCorners(layout.corners), [layout]);
  const rows = useMemo(
    () =>
      groups.map((g) => ({
        g,
        p: primary ? cornerStats(primary.tel, g, layout.length) : null,
        c: compare ? cornerStats(compare.tel, g, layout.length) : null,
      })),
    [groups, primary, compare, layout.length],
  );
  if (!primary) return null;

  return (
    <Box>
      <Typography variant="overline" component="div" sx={{ mb: 0.5 }}>
        Corner by corner · {primary.driver.code}
        {compare ? ` vs ${compare.driver.code}` : ""}
      </Typography>
      <Box sx={{ overflowX: "auto" }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Corner</TableCell>
              {COLS.map((c) => (
                <TableCell key={c.label} align="right" title={c.hint}>
                  {c.label}
                </TableCell>
              ))}
              {compare && <TableCell align="right">Time won/lost</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map(({ g, p, c }) => {
              const delta = p && c ? p.sectionTime - c.sectionTime : null;
              return (
                <TableRow
                  key={g.label}
                  hover
                  sx={{ cursor: "pointer" }}
                  onClick={() => clock.seek(Math.max(0, timeAtDistance(primary.tel, g.start - 300)))}
                >
                  <TableCell>
                    <Typography variant="body2" component="span" sx={{ fontWeight: 600 }}>
                      {g.label}
                    </Typography>{" "}
                    <Typography variant="body2" component="span" color="text.secondary">
                      {g.name}
                    </Typography>
                  </TableCell>
                  {COLS.map((col) => (
                    <TableCell key={col.label} align="right" className="num">
                      {p ? col.get(p) : "—"}
                      {c && (
                        <Box component="span" sx={{ color: "text.disabled", ml: 1 }}>
                          {col.get(c)}
                        </Box>
                      )}
                    </TableCell>
                  ))}
                  {compare && (
                    <TableCell align="right" className="num" sx={{ fontWeight: 600 }}>
                      {delta == null ? "—" : `${fmtGap(delta)} s`}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Box>
      <Typography variant="caption" color="text.disabled" component="div" sx={{ mt: 0.75 }}>
        {compare
          ? `Grey values are ${compare.driver.code}. Time won/lost is ${primary.driver.code}'s section time minus ${compare.driver.code}'s: negative means ${primary.driver.code} was quicker. `
          : ""}
        Click a corner to replay it. Speeds in km/h; g-forces are derived.
      </Typography>
    </Box>
  );
}
