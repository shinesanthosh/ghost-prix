/** The tracks and seasons the app serves. See "Adding a track" in the README. */

export type TrackConfig = {
  id: string;
  name: string;
  event: string;
  country: string;
  /** OpenF1's circuit_short_name */
  circuit_short_name: string;
  /** OpenF1's circuit_key, also used for the circuit outline */
  circuit_key: number;
  seasons: number[];
  /** metres, used for the 3D view */
  width: number;
  corner_names: Record<number, string>;
};

export const TRACKS: Record<string, TrackConfig> = {
  monza: {
    id: "monza",
    name: "Monza",
    event: "Italian Grand Prix",
    country: "Italy",
    circuit_short_name: "Monza",
    circuit_key: 39,
    seasons: [2023, 2024, 2025, 2026],
    width: 12.0,
    corner_names: {
      1: "Rettifilo",
      2: "Rettifilo",
      3: "Curva Grande",
      4: "Roggia",
      5: "Roggia",
      6: "Lesmo 1",
      7: "Lesmo 2",
      8: "Ascari",
      9: "Ascari",
      10: "Ascari",
      11: "Parabolica",
    },
  },
  "red-bull-ring": {
    id: "red-bull-ring",
    name: "Red Bull Ring",
    event: "Austrian Grand Prix",
    country: "Austria",
    circuit_short_name: "Spielberg",
    circuit_key: 19,
    seasons: [2023, 2024, 2025, 2026],
    width: 13.0,
    corner_names: {
      1: "Niki Lauda",
      3: "Remus",
    },
  },
  "yas-marina": {
    id: "yas-marina",
    name: "Yas Marina",
    event: "Abu Dhabi Grand Prix",
    country: "United Arab Emirates",
    circuit_short_name: "Yas Marina Circuit",
    circuit_key: 70,
    seasons: [2023, 2024, 2025, 2026],
    width: 15.0,
    corner_names: {},
  },
};
