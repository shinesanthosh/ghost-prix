# Ghost Prix

Replay F1 race laps from the winner's and the losers' side: the car moving round the track, the driver's inputs, and the g-forces, lap by lap and driver against driver.

Currently: Monza, 2025 and 2026 seasons, race only.

## Run it

You need Python 3.11+ and Node 20+.

```bash
# backend (port 8000)
cd backend
cp .env.example .env                                # then fill it in
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt      # macOS/Linux: .venv/bin/pip
.venv/Scripts/python -m uvicorn app.main:app --port 8000   # restart after editing backend code

# frontend (port 3000)
cd frontend
cp .env.example .env.local                          # then fill it in
npm install
npm run dev
```

### Configuration

All URLs and the API key live in env files, which git ignores. The `.env.example` files list every setting.

| File | Setting | What it is |
|---|---|---|
| `backend/.env` | `OPENF1_URL` | OpenF1 API base URL, including the version path |
| | `MULTIVIEWER_URL` | MultiViewer circuit API base URL, including the version path |
| | `API_KEY` | secret every request must send in the `X-API-Key` header |
| | `CORS_ORIGINS` | optional; browser origins allowed to call the backend directly |
| `frontend/.env.local` | `BACKEND_URL` | where the backend runs |
| | `BACKEND_API_KEY` | same value as the backend's `API_KEY` |

The browser never sees the key or the backend's address. It calls the frontend's own `/api/...` routes, and the Next.js server forwards them to the backend with the key (`frontend/src/app/api/[...path]/route.ts`). Requests to the backend without the right key get a 401.

The first time a race or driver is opened, the backend downloads it from OpenF1 (a few seconds). Responses are cached in `backend/.cache/`, so later loads are instant.

The **Fastest lap** button in the top bar opens the quickest lap of the race, whoever set it. Turn **Compare** off to watch one driver alone; it remembers who you were comparing with.

**3D POV**: switch the map card from *Eagle eye* to *3D POV* to ride along in cockpit, T-cam or chase view. The compared driver appears as a see-through car (faded out when it's right next to you), and *Racing line* paints the driven line on the road in the phase colours, so braking zones show up ahead. The view leans and dips slightly with the g-forces.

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

For the 3D view, elevation comes from the position data (about 12 m of height change at Monza). The official outline is the line cars actually drive, within about half a metre, not the middle of the road, so the **track edges in 3D are estimated**: the road is placed so the line runs wide on entry, clips the apex and runs wide on exit. Kerbs, barriers and floodlights are generic scenery, not a model of the real circuit. With only 4 Hz speed data, braking peaks read low (about −4 g against a real −5 g).

Phases: **full throttle** (≥ 95%), **braking**, **trail braking** (braking while cornering above 1.2 g), **part throttle** (20–95%), **coasting** (off both pedals).

## Layout

```
backend/app/
  main.py      FastAPI routes
  race.py      race, layout, laps, lap telemetry; track config (TRACKS)
  physics.py   track centre line, elevation, estimated edges, distance, g-forces, phases
  config.py    settings from backend/.env
  openf1.py    HTTP client with disk cache and rate limiting
frontend/src/
  app/api/     server-side proxy to the backend (adds the API key)
  components/  ReplayApp (state), TrackMap (2D), Pov3D (three.js, lazy-loaded),
               ViewControls, InputsPanel, ForcesPanel, TraceCharts, LapTable,
               CornerTable, PlaybackBar, TopBar
  lib/         api client, playback clock, telemetry maths, Material theme
```

API: `GET /api/tracks`, `/api/races/{year}/{track}`, `.../layout`, `.../drivers/{number}/laps`, `.../drivers/{number}/laps/{lap}`.

### Adding a track

Add an entry to `TRACKS` in `backend/app/race.py`: OpenF1's `circuit_short_name`, the `circuit_key` (from OpenF1 `/sessions`), the seasons, and optional corner names.

## License

Code: © 2026 Shine Santhosh, licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You're free to use, study, change and share it for personal, hobby, educational and research purposes. For commercial use, please get in touch first. The license covers this project's code only, not the race data, which is fetched from OpenF1 when the app runs and is never stored in this repository.

Ghost Prix is an unofficial project and is not associated in any way with the Formula 1 companies. F1, FORMULA ONE, FORMULA 1, FIA FORMULA ONE WORLD CHAMPIONSHIP, GRAND PRIX and related marks are trademarks of Formula One Licensing B.V.
