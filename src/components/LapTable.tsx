"use client";

import { useEffect, useRef } from "react";
import Box from "@mui/material/Box";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import TimerOutlined from "@mui/icons-material/TimerOutlined";
import type { Driver, LapInfo, LapList } from "@/lib/api";
import { fmtGap, fmtLap } from "@/lib/telemetry";

export default function LapTable({
  primary,
  primaryLaps,
  compare,
  compareLaps,
  lap,
  raceFastestLap,
  onSelect,
}: {
  primary: Driver | null;
  primaryLaps: LapList | null;
  compare: Driver | null;
  compareLaps: LapList | null;
  lap: number | null;
  raceFastestLap: number | null;
  onSelect: (lap: number) => void;
}) {
  const selectedRef = useRef<HTMLTableRowElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // scroll only the lap list, never the page
    const list = listRef.current;
    const row = selectedRef.current;
    if (!list || !row) return;
    const top = row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2;
    list.scrollTo({ top: Math.max(0, top) });
  }, [lap, primaryLaps]);

  if (!primaryLaps) return null;
  const best = primaryLaps.laps.find((l) => l.lap === primaryLaps.best_lap);
  const cmp = new Map(compareLaps?.laps.map((l) => [l.lap, l]) ?? []);

  return (
    <Box>
      <Typography variant="overline" component="div" sx={{ mb: 0.5 }}>
        Laps · {primary?.code}
        {compare ? ` vs ${compare.code}` : ""}
      </Typography>
      <Box ref={listRef} sx={{ maxHeight: 520, overflowY: "auto", position: "relative" }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ bgcolor: "#0d0d0d" }}>Lap</TableCell>
              <TableCell sx={{ bgcolor: "#0d0d0d" }} align="right">
                {primary?.code}
              </TableCell>
              {compare && (
                <TableCell sx={{ bgcolor: "#0d0d0d" }} align="right">
                  Δ {compare.code}
                </TableCell>
              )}
              <TableCell sx={{ bgcolor: "#0d0d0d" }}>Tyre</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {primaryLaps.laps.map((l) => {
              const c = cmp.get(l.lap);
              const selected = l.lap === lap;
              const isBest = l.lap === primaryLaps.best_lap;
              return (
                <TableRow
                  key={l.lap}
                  hover
                  selected={selected}
                  ref={selected ? selectedRef : undefined}
                  onClick={() => onSelect(l.lap)}
                  sx={{ cursor: "pointer" }}
                >
                  <TableCell className="num">{l.lap}</TableCell>
                  <TableCell align="right" className="num" sx={{ fontWeight: isBest ? 700 : 400 }}>
                    <Tooltip
                      title={
                        l.lap === raceFastestLap
                          ? "Fastest lap of the whole race"
                          : isBest
                            ? `${primary?.code}'s fastest clean lap`
                            : best
                              ? `${fmtGap(l.time - best.time)} s to ${primary?.code}'s fastest`
                              : ""
                      }
                      placement="left"
                    >
                      <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                        {l.lap === raceFastestLap ? (
                          <TimerOutlined sx={{ fontSize: 15 }} />
                        ) : isBest ? (
                          <Box component="span" sx={{ fontSize: 12 }}>
                            ★
                          </Box>
                        ) : null}
                        {fmtLap(l.time)}
                      </Box>
                    </Tooltip>
                  </TableCell>
                  {compare && (
                    <TableCell align="right" className="num" sx={{ color: "text.secondary" }}>
                      {c ? fmtGap(c.time - l.time) : "—"}
                    </TableCell>
                  )}
                  <TableCell sx={{ color: "text.secondary", whiteSpace: "nowrap" }}>
                    <TyreCell lap={l} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Box>
      {compare && (
        <Typography variant="caption" color="text.disabled" component="div" sx={{ mt: 0.75 }}>
          Δ = {compare.code} lap time minus {primary?.code}; + means {primary?.code} was quicker
        </Typography>
      )}
    </Box>
  );
}

function TyreCell({ lap }: { lap: LapInfo }) {
  const letter = lap.compound ? lap.compound[0] : "–";
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.75 }}>
      <Tooltip title={lap.compound ? `${lap.compound.toLowerCase()}, ${lap.tyre_age ?? "?"} laps old` : "unknown"}>
        <Box
          component="span"
          sx={{
            width: 18,
            height: 18,
            borderRadius: "50%",
            border: "1.5px solid #4a4a4a",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 10,
            fontWeight: 700,
            color: "text.primary",
          }}
        >
          {letter}
        </Box>
      </Tooltip>
      {lap.pit_in && <span>In</span>}
      {lap.pit_out && <span>Out</span>}
    </Box>
  );
}
