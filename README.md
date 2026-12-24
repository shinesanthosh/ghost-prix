# Ghost Prix

Replay F1 race laps from the winner's and the losers' side: the car moving round the track, the driver's inputs, and the g-forces, lap by lap and driver against driver.

**Live: [ghost-prix.shinesanthosh.in](https://ghost-prix.shinesanthosh.in)**

Currently: Monza, the Red Bull Ring and Yas Marina, 2023 to 2026, race and qualifying. OpenF1's data starts with the 2023 season.

## Why

I race in the sim a few hours a week. I'm not a pro, and the thing I find hardest to judge is how hard I can really push: how late to brake, how much speed a corner will take, and how early to get back on the throttle. Ghost Prix lets me ride along with real F1 drivers and see those answers in the data: where they brake, how much g they carry through each corner, and where the winner's lap pulls away from the rest of the field. Then I take that back to the sim.

## Run it

You need Node 20+.

```bash
cp .env.example .env.local     # then fill it in
npm install
npm run dev                    # http://localhost:3000
```

In VS Code, the Run and Debug panel has **Next.js: debug full stack** (`.vscode/launch.json`). It starts the dev server with the debugger attached and opens the app in Edge, so breakpoints work in both the API routes and the browser code. Change `debugWithEdge` to `debugWithChrome` to use Chrome.

### Configuration

Settings live in `.env.local`, which git ignores. `.env.example` lists them all. They are used only on the server and never reach the browser.

| Setting | What it is |
|---|---|
| `OPENF1_URL` | OpenF1 API base URL, including the version path |
| `MULTIVIEWER_URL` | MultiViewer circuit API base URL, including the version path |
| `CACHE_DIR` | optional; where fetched responses are cached (default `.cache/http`, or the temp directory on Vercel) |

The app is a single Next.js app. The browser calls its `/api/...` routes, and those route handlers fetch from OpenF1, work out the physics on the server and return JSON.

The first time a race or driver is opened, the server downloads it from OpenF1, which takes a few seconds. Responses are cached on disk, and the processed results are kept in memory, so later loads are instant.

The **Fastest lap** button in the top bar opens the quickest lap of the session, whoever set it. Turn **Compare** off to watch one driver alone; it remembers who you were comparing with.

**3D POV**: switch the map card from *Eagle eye* to *3D POV* to ride along in cockpit, T-cam or chase view. The compared driver appears as a see-through car (faded out when it's right next to you), and *Racing line* paints the driven line on the road in the phase colours, so braking zones show up ahead. The view leans and dips slightly with the g-forces. The HUD has a mini map of the circuit with both cars on it, and the driver's position: in a race it updates live as they gain or lose places during the lap; in qualifying it's where that lap ranked once it was set.

**Qualifying**: switch **Session** to *Qualifying*. Out-laps are left out because they include the time spent in the garage, so the list shows flying laps and in-laps. The driver list shows how far each driver got (Q1, Q2 or Q3) and their gap in that part. Compare starts on *Their fastest lap*, because lap numbers don't line up between drivers in qualifying.

Links can open a view directly: `/?driver=VER&vs=NOR&lap=30&t=10` (`vs=none` for no comparison; add `view=3d`, `cam=cockpit|tcam|chase` and `line=1` for the 3D view).

Keys: space play/pause · ← → skip 2 s · `,` `.` previous/next lap.

## Where the data comes from

- **OpenF1**: results, laps, tyre stints, pit stops, and car data (speed, throttle, brake, gear, RPM, DRS) at about 4 Hz. No account needed for past races.
- **MultiViewer circuit API**: official track outline, corner numbers and map rotation.

FastF1 was the first choice, but from version 3.10 it needs an F1TV subscription for lap timing and telemetry.

### What is measured and what is derived

| | |
|---|---|
| Measured | speed, throttle %, gear, RPM, DRS, brake **on/off** |
| Derived | braking/acceleration g (from the change in speed), cornering g (speed² × track curvature), the phase labels, the brake bar's strength (deceleration while the brake is on) |
| Not available | brake pressure, steering, wheel speeds, ride height |

The car is drawn on the track centre line at the distance it has covered (speed integrated over time), which gives smooth motion that 4 Hz positions can't. Every driver therefore follows the same line on the map.

For the 3D view, elevation comes from the position data (about 12 m of height change at Monza, 63 m at the Red Bull Ring). At Monza the official outline is the line cars actually drive, within about a metre, not the middle of the road, so the **track edges in 3D are estimated**: the road is placed so the line runs wide on entry, clips the apex and runs wide on exit. Kerbs, barriers and floodlights are generic scenery, not a model of the real circuit. With only 4 Hz speed data, braking peaks read low (about −4 g against a real −5 g).

**Where cornering g reads high.** Cornering g comes from the curvature of the official outline, so it's only as good as the outline's match to the line the cars drive. At Monza they stay within about a metre of it. At the Red Bull Ring they mostly do too, but run up to 4 m wide through T9 and T10. At Yas Marina they're up to 9 m away at T1, T2, T7 and T16. Where the outline is tighter than the driven line, cornering g reads high, sometimes up to the 6.5 g limit the app caps it at. Some outlines also have small jogs in the drawing; points where the outline turns more than 40° at once are dropped before fitting (Monza has none).

Phases: **full throttle** (≥ 95%), **braking**, **trail braking** (braking while cornering above 1.2 g), **part throttle** (20–95%), **coasting** (off both pedals).

## Layout

```
src/
  app/api/     route handlers, one folder per endpoint
  server/      server-only code used by the routes:
    race.ts      race, layout, laps, lap telemetry
    physics.ts   track centre line, elevation, estimated edges, distance, g-forces, phases
    numeric.ts   the numpy/scipy pieces the physics needs (periodic spline, Savitzky-Golay, ...)
    openf1.ts    HTTP client with disk cache and rate limiting
    tracks.ts    track config (TRACKS)
    config.ts    settings from .env.local
  components/  ReplayApp (state), TrackMap (2D), Pov3D (three.js, lazy-loaded),
               ViewControls, InputsPanel, ForcesPanel, TraceCharts, LapTable,
               CornerTable, PlaybackBar, TopBar
  lib/         api client, playback clock, telemetry maths, Material theme
```

API: `GET /api/tracks`, `/api/races/{year}/{track}`, `.../layout`, `.../drivers/{number}/laps`, `.../drivers/{number}/laps/{lap}`.

### Adding a track

Add an entry to `TRACKS` in `src/server/tracks.ts`: OpenF1's `circuit_short_name`, the `circuit_key` (from OpenF1 `/sessions`), the seasons, and optional corner names. Then check the cornering g looks sensible: the app drops jogs in the outline, but it can't correct an outline that's far from where the cars drive.

## License

Code: © 2026 Shine Santhosh, licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You're free to use, study, change and share it for personal, hobby, educational and research purposes. For commercial use, please get in touch first. The license covers this project's code only, not the race data, which is fetched from OpenF1 when the app runs and is never stored in this repository.

Ghost Prix is an unofficial project and is not associated in any way with the Formula 1 companies. F1, FORMULA ONE, FORMULA 1, FIA FORMULA ONE WORLD CHAMPIONSHIP, GRAND PRIX and related marks are trademarks of Formula One Licensing B.V.
