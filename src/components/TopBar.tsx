"use client";

import AppBar from "@mui/material/AppBar";
import Button from "@mui/material/Button";
import Box from "@mui/material/Box";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import InputLabel from "@mui/material/InputLabel";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Toolbar from "@mui/material/Toolbar";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import TimerOutlined from "@mui/icons-material/TimerOutlined";
import type { Driver, Race, Session, Track } from "@/lib/api";
import { fmtLap } from "@/lib/telemetry";

export type CompareMode = "same" | "best";

type Props = {
  tracks: Track[];
  trackId: string;
  year: number;
  session: Session;
  race: Race | null;
  primaryNum: number | null;
  compareNum: number | null;
  compareMode: CompareMode;
  compareOn: boolean;
  onCompareOn: (on: boolean) => void;
  fastest: { code: string; lap: number; time: number } | null;
  fastestActive: boolean;
  onFastest: () => void;
  onTrack: (id: string) => void;
  onYear: (y: number) => void;
  onSession: (s: Session) => void;
  onPrimary: (n: number) => void;
  onCompare: (n: number | null) => void;
  onCompareMode: (m: CompareMode) => void;
};

export default function TopBar(props: Props) {
  const { tracks, trackId, year, race } = props;
  const track = tracks.find((t) => t.id === trackId);
  const drivers = race?.drivers ?? [];

  return (
    <AppBar position="sticky" color="default" elevation={4}>
      <Toolbar sx={{ gap: 2, flexWrap: "wrap", py: 1.5 }}>
        <Box sx={{ mr: 2, minWidth: 180 }}>
          <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2 }}>
            Ghost Prix
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {race
              ? `${race.track.event} ${race.year} · ${race.session === "race" ? `${race.total_laps} laps` : "Qualifying"}`
              : "Loading…"}
          </Typography>
        </Box>

        <FormControl size="small" sx={{ minWidth: 120 }}>
          <InputLabel>Track</InputLabel>
          <Select label="Track" value={tracks.length ? trackId : ""} onChange={(e) => props.onTrack(e.target.value)}>
            {tracks.map((t) => (
              <MenuItem key={t.id} value={t.id}>
                {t.name}
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        <FormControl size="small" sx={{ minWidth: 100 }}>
          <InputLabel>Season</InputLabel>
          <Select label="Season" value={track ? year : ""} onChange={(e) => props.onYear(Number(e.target.value))}>
            {(track?.seasons ?? []).map((y) => (
              <MenuItem key={y} value={y}>
                {y}
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        <FormControl size="small" sx={{ minWidth: 130 }}>
          <InputLabel>Session</InputLabel>
          <Select label="Session" value={props.session} onChange={(e) => props.onSession(e.target.value as Session)}>
            <MenuItem value="race">Race</MenuItem>
            <MenuItem value="qualifying">Qualifying</MenuItem>
          </Select>
        </FormControl>

        <DriverSelect
          label="Driver"
          drivers={drivers}
          value={props.primaryNum}
          onChange={(n) => n != null && props.onPrimary(n)}
        />
        <FormControlLabel
          control={<Switch checked={props.compareOn} onChange={(e) => props.onCompareOn(e.target.checked)} />}
          label="Compare"
          sx={{ mr: 0 }}
        />
        <DriverSelect
          label="Compare with"
          drivers={drivers}
          value={props.compareNum}
          exclude={props.primaryNum}
          allowNone
          onChange={props.onCompare}
        />
        <ToggleButtonGroup
          size="small"
          exclusive
          value={props.compareMode}
          disabled={!props.compareOn}
          onChange={(_, v) => v && props.onCompareMode(v)}
        >
          <ToggleButton value="same">Same lap</ToggleButton>
          <ToggleButton value="best">Their fastest lap</ToggleButton>
        </ToggleButtonGroup>
        {props.fastest && (
          <Tooltip title="Quickest lap of the whole session, by any driver. Opens that driver and lap.">
            <Button
              variant={props.fastestActive ? "contained" : "outlined"}
              startIcon={<TimerOutlined />}
              onClick={props.onFastest}
              sx={{ ml: { md: "auto" }, whiteSpace: "nowrap" }}
            >
              Fastest lap · {props.fastest.code} · L{props.fastest.lap} · {fmtLap(props.fastest.time)}
            </Button>
          </Tooltip>
        )}
      </Toolbar>
    </AppBar>
  );
}

function DriverSelect({
  label,
  drivers,
  value,
  exclude,
  allowNone,
  onChange,
}: {
  label: string;
  drivers: Driver[];
  value: number | null;
  exclude?: number | null;
  allowNone?: boolean;
  onChange: (n: number | null) => void;
}) {
  const known = value != null && drivers.some((d) => d.number === value);
  return (
    <FormControl size="small" sx={{ minWidth: 230 }}>
      <InputLabel>{label}</InputLabel>
      <Select
        label={label}
        value={known ? String(value) : allowNone && drivers.length ? "none" : ""}
        onChange={(e) => onChange(e.target.value === "none" ? null : Number(e.target.value))}
        renderValue={(v) => {
          const d = drivers.find((x) => String(x.number) === v);
          return d ? <DriverLine d={d} compact /> : "None";
        }}
        MenuProps={{ slotProps: { paper: { sx: { maxHeight: 480 } } } }}
      >
        {allowNone && (
          <MenuItem value="none">
            <Typography variant="body2" color="text.secondary">
              None (no comparison)
            </Typography>
          </MenuItem>
        )}
        {drivers.map((d) => (
          <MenuItem key={d.number} value={String(d.number)} disabled={d.number === exclude}>
            <DriverLine d={d} />
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}

function DriverLine({ d, compact = false }: { d: Driver; compact?: boolean }) {
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: "center", width: "100%" }}>
      <Typography className="num" variant="body2" color="text.secondary" sx={{ width: 26 }}>
        {d.position ? `P${d.position}` : "–"}
      </Typography>
      <Box sx={{ width: 4, height: 16, borderRadius: 1, bgcolor: d.color, flexShrink: 0 }} />
      <Typography variant="body2" sx={{ fontWeight: 600, width: 34 }}>
        {d.code}
      </Typography>
      {!compact && (
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 140 }}>
          {d.name}
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary" className="num" sx={{ ml: "auto" }}>
        {d.status}
      </Typography>
    </Stack>
  );
}
