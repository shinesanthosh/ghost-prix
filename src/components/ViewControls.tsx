"use client";

import FormControlLabel from "@mui/material/FormControlLabel";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import type { CamMode } from "./Pov3D";

export type View = "map" | "3d";

export default function ViewControls({
  view,
  onView,
  cam,
  onCam,
  showLine,
  onShowLine,
}: {
  view: View;
  onView: (v: View) => void;
  cam: CamMode;
  onCam: (c: CamMode) => void;
  showLine: boolean;
  onShowLine: (v: boolean) => void;
}) {
  return (
    <Paper
      elevation={6}
      sx={{ position: "absolute", top: 12, right: 12, zIndex: 2, px: 1, py: 0.75, bgcolor: "rgba(18,18,18,0.92)" }}
    >
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && onView(v)}>
          <ToggleButton value="map">Eagle eye</ToggleButton>
          <ToggleButton value="3d">3D POV</ToggleButton>
        </ToggleButtonGroup>
        {view === "3d" && (
          <>
            <ToggleButtonGroup size="small" exclusive value={cam} onChange={(_, v) => v && onCam(v)}>
              <ToggleButton value="cockpit">Cockpit</ToggleButton>
              <ToggleButton value="tcam">T-cam</ToggleButton>
              <ToggleButton value="chase">Chase</ToggleButton>
            </ToggleButtonGroup>
            <Tooltip title="Paint the driven line on the track in the phase colours, so you can see the braking zones coming">
              <FormControlLabel
                control={<Switch size="small" checked={showLine} onChange={(e) => onShowLine(e.target.checked)} />}
                label={<Typography variant="body2">Racing line</Typography>}
                sx={{ mr: 0.5 }}
              />
            </Tooltip>
          </>
        )}
      </Stack>
    </Paper>
  );
}
