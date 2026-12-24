"use client";

import Fab from "@mui/material/Fab";
import IconButton from "@mui/material/IconButton";
import Slider from "@mui/material/Slider";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import FormControlLabel from "@mui/material/FormControlLabel";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import PauseRounded from "@mui/icons-material/PauseRounded";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import SkipNextRounded from "@mui/icons-material/SkipNextRounded";
import SkipPreviousRounded from "@mui/icons-material/SkipPreviousRounded";
import ReplayRounded from "@mui/icons-material/ReplayRounded";
import { useClockState, useThrottledTime, type PlaybackClock } from "@/lib/clock";
import { fmtClock } from "@/lib/telemetry";

const RATES = [0.25, 0.5, 1, 2, 4];

export default function PlaybackBar({
  clock,
  disabled,
  continuous,
  onContinuous,
  onPrevLap,
  onNextLap,
}: {
  clock: PlaybackClock;
  disabled: boolean;
  continuous: boolean;
  onContinuous: (v: boolean) => void;
  onPrevLap: () => void;
  onNextLap: () => void;
}) {
  const { playing, rate, duration } = useClockState(clock);
  const t = useThrottledTime(clock, 30);

  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", px: 2, py: 1 }}>
      <Tooltip title="Previous lap  ( , )">
        <span>
          <IconButton size="small" onClick={onPrevLap} disabled={disabled}>
            <SkipPreviousRounded />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title={playing ? "Pause  (space)" : "Play  (space)"}>
        <span>
          <Fab size="small" color="primary" onClick={() => clock.toggle()} disabled={disabled}>
            {playing ? <PauseRounded /> : <PlayArrowRounded />}
          </Fab>
        </span>
      </Tooltip>
      <Tooltip title="Next lap  ( . )">
        <span>
          <IconButton size="small" onClick={onNextLap} disabled={disabled}>
            <SkipNextRounded />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title="Restart lap">
        <span>
          <IconButton size="small" onClick={() => clock.seek(0)} disabled={disabled}>
            <ReplayRounded fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      <Typography className="num" variant="body2" sx={{ minWidth: 96, textAlign: "right" }}>
        {fmtClock(t)} / {fmtClock(duration)}
      </Typography>
      <Slider
        size="small"
        value={Math.min(t, duration)}
        min={0}
        max={duration || 1}
        step={0.05}
        disabled={disabled}
        onChange={(_, v) => clock.seek(v as number)}
        sx={{
          flex: 1,
          mx: 1,
          "& .MuiSlider-thumb": { transition: "none" },
          "& .MuiSlider-track": { transition: "none" },
        }}
      />
      <ToggleButtonGroup
        size="small"
        exclusive
        value={rate}
        onChange={(_, v) => v != null && clock.setRate(v)}
        disabled={disabled}
      >
        {RATES.map((r) => (
          <ToggleButton key={r} value={r} className="num">
            {r}×
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <FormControlLabel
        control={<Switch size="small" checked={continuous} onChange={(e) => onContinuous(e.target.checked)} />}
        label={<Typography variant="body2">Next lap automatically</Typography>}
        sx={{ ml: 1, mr: 0 }}
      />
    </Stack>
  );
}
