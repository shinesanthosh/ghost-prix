// The browser calls this app's own /api routes; the Next.js server forwards them to
// the backend with the API key (see src/app/api/[...path]/route.ts).

export type Track = {
  id: string;
  name: string;
  event: string;
  country: string;
  seasons: number[];
};

export type Driver = {
  number: number;
  code: string;
  name: string;
  team: string;
  color: string;
  headshot: string | null;
  position: number | null;
  laps: number;
  status: string;
  points: number;
};

export type Session = "race" | "qualifying";

export type Race = {
  year: number;
  track: Track;
  session: Session;
  session_key: number;
  date: string;
  total_laps: number;
  drivers: Driver[];
  /** quickest lap of the session across all drivers */
  fastest_lap: { number: number; lap: number; time: number } | null;
};

export type Corner = {
  number: number;
  name: string;
  letter: string;
  distance: number;
  x: number;
  y: number;
  angle: number;
};

export type Layout = {
  length: number;
  step: number;
  x: number[];
  y: number[];
  /** elevation of each point, metres above the lowest point */
  z: number[];
  /** track width in metres */
  width: number;
  /** estimated offset of the road's middle from the driven line (m, +ve = left) */
  centre: number[];
  corners: Corner[];
  sectors: number[];
  reference: { driver: number; lap: number };
};

export type LapInfo = {
  lap: number;
  time: number;
  timed: boolean;
  sectors: (number | null)[];
  speed_trap: number | null;
  compound: string | null;
  tyre_age: number | null;
  pit_in: boolean;
  pit_out: boolean;
};

export type LapList = {
  number: number;
  best_lap: number | null;
  laps: LapInfo[];
  track_length: number;
};

export type LapTelemetry = {
  number: number;
  lap: number;
  duration: number;
  dt: number;
  distance: number[];
  speed: number[];
  throttle: number[];
  brake: number[];
  gear: number[];
  rpm: number[];
  drs: number[] | null;
  ax: number[];
  ay: number[];
  phase: number[];
  /** running position at each sample, or null when the session has no position data */
  position: number[] | null;
};

const cache = new Map<string, Promise<unknown>>();

function get<T>(path: string): Promise<T> {
  let p = cache.get(path) as Promise<T> | undefined;
  if (!p) {
    p = fetch(path).then(async (r) => {
      if (!r.ok) {
        let msg = `${r.status} ${r.statusText}`;
        try {
          msg = (await r.json()).detail ?? msg;
        } catch {
          /* not JSON */
        }
        throw new Error(msg);
      }
      return (await r.json()) as T;
    });
    cache.set(path, p);
    p.catch(() => cache.delete(path)); // let a failed request be retried
  }
  return p;
}

// race is the default, so its URLs stay the same (and stay cached)
const q = (session: Session) => (session === "race" ? "" : `?session=${session}`);

export const api = {
  tracks: () => get<Track[]>("/api/tracks"),
  race: (year: number, track: string, session: Session) => get<Race>(`/api/races/${year}/${track}${q(session)}`),
  layout: (year: number, track: string) => get<Layout>(`/api/races/${year}/${track}/layout`),
  laps: (year: number, track: string, session: Session, driver: number) =>
    get<LapList>(`/api/races/${year}/${track}/drivers/${driver}/laps${q(session)}`),
  lap: (year: number, track: string, session: Session, driver: number, lap: number) =>
    get<LapTelemetry>(`/api/races/${year}/${track}/drivers/${driver}/laps/${lap}${q(session)}`),
};
