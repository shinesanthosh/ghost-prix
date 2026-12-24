"use client";

import { createTheme } from "@mui/material/styles";
import { COLORS } from "./telemetry";

/**
 * Material Design, dark theme on true black.
 * - Roboto and the Material type scale
 * - surfaces show elevation through Material's dark-theme overlays (lighter = higher),
 *   not borders
 * - neutral primary: colour is reserved for the data
 */
export const theme = createTheme({
  palette: {
    mode: "dark",
    background: { default: "#000000", paper: "#000000" },
    primary: { main: "#e0e0e0" },
    secondary: { main: "#9e9e9e" },
    text: { primary: COLORS.text, secondary: COLORS.text2, disabled: COLORS.text3 },
  },
  typography: {
    fontFamily: "var(--font-roboto), Roboto, system-ui, sans-serif",
  },
  components: {
    MuiTableCell: {
      styleOverrides: { root: { fontVariantNumeric: "tabular-nums" } },
    },
  },
});
