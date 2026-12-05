/** Types shared across the pure core. Units are SI; positions are degrees (Signal K convention). */

export interface LatLon {
  /** Degrees, north positive. */
  lat: number;
  /** Degrees, east positive. */
  lon: number;
}

export type WaveKind = 'windSea' | 'primarySwell' | 'secondarySwell' | 'tertiarySwell';

export interface WaveSystem {
  kind: WaveKind;
  heightM: number;
  periodS: number;
  /** Direction the waves come from, radians in [0, 2π). */
  fromRad: number;
}

export interface PointConditions {
  twsMps: number | null;
  /** Direction the wind comes from, radians in [0, 2π). */
  twdRad: number | null;
  gustMps: number | null;
  combinedHsM: number | null;
  /** Where combinedHsM came from when it isn't the primary wave model (design §15.20), e.g. "ECMWF WAM". */
  combinedHsSource?: string;
  /** null means there is no wave data at this point (sheltered water or outside the wave model). */
  waves: WaveSystem[] | null;
}

/** Synchronous forecast lookup. undefined means the time or place is outside the forecast. */
export type ConditionsLookup = (pos: LatLon, timeMs: number) => PointConditions | undefined;
