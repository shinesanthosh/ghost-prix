"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { api, type LapList, type LapTelemetry, type Layout, type Race, type Session, type Track } from "@/lib/api";
import { PlaybackClock } from "@/lib/clock";
import CornerTable from "./CornerTable";
import ForcesPanel from "./ForcesPanel";
import InputsPanel from "./InputsPanel";
import LapTable from "./LapTable";
import PlaybackBar from "./PlaybackBar";
import TopBar, { type CompareMode } from "./TopBar";
import TraceCharts from "./TraceCharts";
import TrackMap, { type Car } from "./TrackMap";
import ViewControls, { type View } from "./ViewControls";
import type { CamMode } from "./Pov3D";

// three.js is only downloaded when the 3D view is opened
const Pov3D = dynamic(() => import("./Pov3D"), {
  ssr: false,
  loading: () => (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", p: 3 }}>
      <CircularProgress size={16} color="inherit" />
      <Typography variant="body2" color="text.secondary">
        Loading 3D view…
      </Typography>
    </Stack>
  ),
});

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function ReplayApp() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [trackId, setTrackId] = useState("monza");
  const [year, setYear] = useState(2025);
  const [session, setSession] = useState<Session>("race");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.tracks().then(setTracks, (e) => setError(`Can't reach the backend: ${errorText(e)}`));
  }, []);

  return (
    <RaceView
      key={`${trackId}-${year}-${session}`}
      tracks={tracks}
      trackId={trackId}
      year={year}
      session={session}
      onTrack={(id) => {
        setTrackId(id);
        const t = tracks.find((x) => x.id === id);
        if (t && !t.seasons.includes(year)) setYear(t.seasons[t.seasons.length - 1]);
      }}
      onYear={setYear}
      onSession={setSession}
      bootError={error}
    />
  );
}

function RaceView({
  tracks,
  trackId,
  year,
  session,
  onTrack,
  onYear,
  onSession,
  bootError,
}: {
  tracks: Track[];
  trackId: string;
  year: number;
  session: Session;
  onTrack: (id: string) => void;
  onYear: (y: number) => void;
  onSession: (s: Session) => void;
  bootError: string | null;
}) {
  const [clock] = useState(() => new PlaybackClock());
  const [race, setRace] = useState<Race | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [primaryNum, setPrimaryNum] = useState<number | null>(null);
  // the compared driver is remembered while comparison is switched off
  const [compareChoice, setCompareChoice] = useState<number | null>(null);
  const [compareOn, setCompareOn] = useState(true);
  const compareNum = compareOn ? compareChoice : null;
  // lap numbers only line up between drivers in a race
  const [compareMode, setCompareMode] = useState<CompareMode>(session === "race" ? "same" : "best");
  const [primaryLaps, setPrimaryLaps] = useState<LapList | null>(null);
  const [compareLaps, setCompareLaps] = useState<LapList | null>(null);
  const [lap, setLap] = useState<number | null>(null);
  const [primaryTel, setPrimaryTel] = useState<LapTelemetry | null>(null);
  const [compareTel, setCompareTel] = useState<LapTelemetry | null>(null);
  const [continuous, setContinuous] = useState(true);
  const [view, setView] = useState<View>("map");
  const [cam, setCam] = useState<CamMode>("cockpit");
  const [showLine, setShowLine] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoplay = useRef(false);
  const initialSeek = useRef(0);

  // race + track layout; default to the winner vs the last classified finisher
  useEffect(() => {
    let alive = true;
    Promise.all([api.race(year, trackId, session), api.layout(year, trackId)]).then(
      ([r, l]) => {
        if (!alive) return;
        setRace(r);
        setLayout(l);
        const classified = r.drivers.filter((d) => !["DNF", "DNS", "DSQ", "No time"].includes(d.status));
        // optional link parameters: ?driver=VER&vs=STR|none&lap=52&t=30
        const q = new URLSearchParams(window.location.search);
        const byCode = (c: string | null) => r.drivers.find((d) => d.code === c?.toUpperCase())?.number;
        setPrimaryNum(byCode(q.get("driver")) ?? r.drivers[0]?.number ?? null);
        const vs = q.get("vs");
        setCompareChoice(byCode(vs) ?? (classified.length > 1 ? classified[classified.length - 1].number : null));
        setCompareOn(vs !== "none");
        const qLap = Number(q.get("lap"));
        if (qLap > 0) setLap(qLap);
        const qT = Number(q.get("t"));
        if (qT > 0) initialSeek.current = qT;
        if (q.get("view") === "3d") setView("3d");
        const qCam = q.get("cam");
        if (qCam === "cockpit" || qCam === "tcam" || qCam === "chase") setCam(qCam);
        if (q.get("line") === "1") setShowLine(true);
      },
      (e) => alive && setError(errorText(e)),
    );
    return () => {
      alive = false;
      clock.pause();
    };
  }, [year, trackId, session, clock]);

  // lap lists
  useEffect(() => {
    if (primaryNum == null) return;
    let alive = true;
    api.laps(year, trackId, session, primaryNum).then(
      (l) => {
        if (!alive) return;
        setPrimaryLaps(l);
        setLap((cur) =>
          cur != null && l.laps.some((x) => x.lap === cur) ? cur : (l.best_lap ?? l.laps[0]?.lap ?? null),
        );
      },
      (e) => alive && setError(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [year, trackId, session, primaryNum]);

  useEffect(() => {
    if (compareNum == null) return;
    let alive = true;
    api.laps(year, trackId, session, compareNum).then(
      (l) => alive && setCompareLaps(l),
      (e) => alive && setError(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [year, trackId, session, compareNum]);

  const compareLap = useMemo(() => {
    if (compareNum == null || !compareLaps || compareLaps.number !== compareNum) return null;
    const want = compareMode === "best" ? compareLaps.best_lap : lap;
    return want != null && compareLaps.laps.some((l) => l.lap === want) ? want : null;
  }, [compareNum, compareLaps, compareMode, lap]);

  // telemetry for the selected laps
  useEffect(() => {
    if (primaryNum == null || lap == null) return;
    let alive = true;
    api.lap(year, trackId, session, primaryNum, lap).then(
      (t) => {
        if (!alive) return;
        setPrimaryTel(t);
        setError(null);
      },
      (e) => alive && setError(errorText(e)),
    );
    // warm the cache for the next lap
    const next = api.lap(year, trackId, session, primaryNum, lap + 1);
    next.catch(() => {});
    return () => {
      alive = false;
    };
  }, [year, trackId, session, primaryNum, lap]);

  useEffect(() => {
    if (compareNum == null || compareLap == null) return;
    let alive = true;
    api.lap(year, trackId, session, compareNum, compareLap).then(
      (t) => alive && setCompareTel(t),
      (e) => alive && setError(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [year, trackId, session, compareNum, compareLap]);

  const drivers = race?.drivers;
  const primary: Car | null = useMemo(() => {
    const d = drivers?.find((x) => x.number === primaryTel?.number);
    return d && primaryTel ? { driver: d, tel: primaryTel } : null;
  }, [drivers, primaryTel]);
  const compare: Car | null = useMemo(() => {
    if (compareNum == null || compareLap == null || compareTel?.number !== compareNum) return null;
    const d = drivers?.find((x) => x.number === compareTel.number);
    return d ? { driver: d, tel: compareTel } : null;
  }, [drivers, compareTel, compareNum, compareLap]);

  const primaryReady = primaryTel != null && primaryTel.number === primaryNum && primaryTel.lap === lap;
  const compareReady =
    compareNum == null || compareLap == null || (compareTel?.number === compareNum && compareTel.lap === compareLap);
  const ready = primaryReady && compareReady;

  // when a new pair of laps is ready, reset the clock (and keep playing if we were)
  const appliedKey = useRef("");
  useEffect(() => {
    if (!ready || !primaryTel) return;
    clock.setDuration(Math.max(primaryTel.duration, compare?.tel.duration ?? 0));
    const key = `${primaryTel.number}-${primaryTel.lap}`;
    if (appliedKey.current !== key) {
      appliedKey.current = key;
      clock.seek(initialSeek.current);
      initialSeek.current = 0;
      if (autoplay.current) {
        autoplay.current = false;
        clock.play();
      }
    }
  }, [ready, primaryTel, compare, clock]);

  const lapNumbers = useMemo(() => primaryLaps?.laps.map((l) => l.lap) ?? [], [primaryLaps]);
  const selectLap = (n: number, keepPlaying = clock.playing) => {
    if (!lapNumbers.includes(n)) return;
    autoplay.current = keepPlaying;
    clock.pause();
    setLap(n);
  };
  const stepLap = (dir: 1 | -1, keepPlaying = clock.playing) => {
    if (lap == null) return;
    const i = lapNumbers.indexOf(lap) + dir;
    if (i >= 0 && i < lapNumbers.length) selectLap(lapNumbers[i], keepPlaying);
  };

  // auto-advance at the end of a lap
  const stepRef = useRef(stepLap);
  useEffect(() => {
    stepRef.current = stepLap;
  });
  useEffect(() => {
    clock.setOnEnd(() => {
      if (continuous) stepRef.current(1, true);
    });
    return () => clock.setOnEnd(null);
  }, [clock, continuous]);

  // keyboard: space play/pause, arrows seek, , . change lap
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, [role=combobox], [role=listbox]")) return;
      if (e.key === " ") {
        e.preventDefault();
        clock.toggle();
      } else if (e.key === "ArrowLeft") clock.seek(clock.t - 2);
      else if (e.key === "ArrowRight") clock.seek(clock.t + 2);
      else if (e.key === ",") stepRef.current(-1);
      else if (e.key === ".") stepRef.current(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clock]);

  const changePrimary = (n: number, toLap?: number) => {
    autoplay.current = clock.playing;
    clock.pause();
    if (toLap != null) setLap(toLap);
    // picking the compared driver as the main one swaps the two
    if (n === compareChoice) setCompareChoice(primaryNum);
    setPrimaryNum(n);
  };

  const fl = race?.fastest_lap ?? null;
  const flDriver = fl ? drivers?.find((d) => d.number === fl.number) : undefined;
  const fastest = fl && flDriver ? { code: flDriver.code, lap: fl.lap, time: fl.time } : null;
  const goFastest = () => {
    if (!fl) return;
    if (fl.number === primaryNum) selectLap(fl.lap);
    else changePrimary(fl.number, fl.lap);
  };

  const primaryDriver = drivers?.find((d) => d.number === primaryNum) ?? null;
  const compareDriver = drivers?.find((d) => d.number === compareNum) ?? null;
  const loadingWhat = !layout
    ? `Loading ${year} ${tracks.find((t) => t.id === trackId)?.name ?? trackId} ${session} and track. First time takes a few seconds while OpenF1 data downloads.`
    : !ready
      ? `Loading telemetry${primaryDriver ? ` for ${primaryDriver.code}` : ""}${compareDriver && !compareReady ? ` and ${compareDriver.code}` : ""}…`
      : null;
  const shownError = bootError ?? error;
  const compareMissing = compareNum != null && compareLaps?.number === compareNum && compareLap == null;

  return (
    <>
      <TopBar
        tracks={tracks}
        trackId={trackId}
        year={year}
        session={session}
        race={race}
        primaryNum={primaryNum}
        compareNum={compareNum}
        compareMode={compareMode}
        onTrack={onTrack}
        onYear={onYear}
        onSession={onSession}
        onPrimary={(n) => changePrimary(n)}
        fastest={fastest}
        fastestActive={fastest != null && primaryNum === race?.fastest_lap?.number && lap === race?.fastest_lap?.lap}
        onFastest={goFastest}
        compareOn={compareOn}
        onCompareOn={(on) => {
          if (on && compareChoice == null) {
            // nothing picked yet: default to the last classified finisher
            const pool = (drivers ?? []).filter(
              (d) => d.number !== primaryNum && !["DNF", "DNS", "DSQ", "No time"].includes(d.status),
            );
            const fallback = pool[pool.length - 1]?.number;
            if (fallback == null) return;
            setCompareChoice(fallback);
          }
          setCompareOn(on);
        }}
        onCompare={(n) => {
          if (n == null) setCompareOn(false);
          else {
            setCompareChoice(n);
            setCompareOn(true);
          }
        }}
        onCompareMode={setCompareMode}
      />
      <Box component="main" sx={{ p: { xs: 1.5, md: 3 }, maxWidth: 1720, mx: "auto" }}>
        {shownError && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
            {shownError}
          </Alert>
        )}
        {compareMissing && compareDriver && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {compareDriver.code} has no lap {lap}. Switch to &ldquo;Their fastest lap&rdquo; to compare anyway.
          </Alert>
        )}

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "minmax(0,1fr) 360px" }, gap: 2 }}>
          <Paper
            elevation={1}
            sx={{ position: "relative", height: { xs: 460, lg: "auto" }, minHeight: { lg: 680 }, overflow: "hidden" }}
          >
            {layout && view === "map" && <TrackMap layout={layout} clock={clock} primary={primary} compare={compare} />}
            {layout && view === "3d" && (
              <Pov3D
                layout={layout}
                clock={clock}
                primary={primary}
                compare={compare}
                cam={cam}
                showLine={showLine}
                fieldSize={race?.drivers.length}
              />
            )}
            <ViewControls
              view={view}
              onView={setView}
              cam={cam}
              onCam={setCam}
              showLine={showLine}
              onShowLine={setShowLine}
            />
            {loadingWhat && (
              <Stack
                direction="row"
                spacing={1.5}

                sx={{
                  alignItems: "center",
                  position: "absolute",
                  bottom: 12,
                  right: 14,
                  zIndex: 2,
                  px: 1.5,
                  py: 1,
                  maxWidth: 380,
                  bgcolor: "rgba(0,0,0,0.85)",
                  borderRadius: 1,
                  boxShadow: 6,
                }}
              >
                <CircularProgress size={16} color="inherit" />
                <Typography variant="body2" color="text.secondary">
                  {loadingWhat}
                </Typography>
              </Stack>
            )}
          </Paper>
          <Stack spacing={2}>
            <Paper elevation={1} sx={{ p: 2 }}>
              <InputsPanel clock={clock} primary={primary} compare={compare} />
            </Paper>
            <Paper elevation={1} sx={{ p: 2, flex: 1 }}>
              <ForcesPanel clock={clock} primary={primary} compare={compare} />
            </Paper>
          </Stack>
        </Box>

        <Paper elevation={8} sx={{ mt: 2, position: "sticky", bottom: 8, zIndex: 5 }}>
          <PlaybackBar
            clock={clock}
            disabled={!primary}
            continuous={continuous}
            onContinuous={setContinuous}
            onPrevLap={() => stepLap(-1)}
            onNextLap={() => stepLap(1)}
          />
        </Paper>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "minmax(0,1fr) 360px" }, gap: 2, mt: 2 }}>
          <Paper elevation={1} sx={{ p: 2 }}>
            {layout && <TraceCharts layout={layout} clock={clock} primary={primary} compare={compare} />}
          </Paper>
          <Paper elevation={1} sx={{ p: 2 }}>
            <LapTable
              primary={primaryDriver}
              primaryLaps={primaryLaps?.number === primaryNum ? primaryLaps : null}
              compare={compareDriver}
              compareLaps={compareLaps?.number === compareNum ? compareLaps : null}
              lap={lap}
              raceFastestLap={fl && fl.number === primaryNum ? fl.lap : null}
              onSelect={(n) => selectLap(n)}
            />
          </Paper>
        </Box>

        {layout && (
          <Paper elevation={1} sx={{ p: 2, mt: 2 }}>
            <CornerTable layout={layout} clock={clock} primary={primary} compare={compare} />
          </Paper>
        )}

        <Typography variant="caption" color="text.disabled" component="p" sx={{ mt: 2 }}>
          Data: OpenF1 (car data and positions at about 4 Hz). Brake is on/off only; there is no steering or
          brake-pressure data. G-forces and phases are derived from speed and track curvature, and the car is drawn on
          the track centre line at the distance it has covered. Keys: space play/pause, ← → skip 2 s, , . previous/next
          lap.
        </Typography>
      </Box>
    </>
  );
}
