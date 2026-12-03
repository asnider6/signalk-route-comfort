/**
 * Open-Meteo sea-state source (design §9, §9.1, §15.12, §15.15, §15.16, §15.19).
 * Fetches per 0.25° cell, converts to SI and radians, and answers lookups by linear interpolation in time.
 */
import { interpolateAngleRad, wrap2Pi } from '../core/angles';
import type { ConditionsLookup, LatLon, PointConditions, WaveKind, WaveSystem } from '../core/types';
import { degToRad } from '../core/units';
import { isValidWaveSystem } from '../core/waves';
import { TtlCache } from './cache';
import type { ForecastGrid, ModelRun, SeaStateSource } from './SeaStateSource';

const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const metaUrl = (model: string): string => `https://api.open-meteo.com/data/${model}/static/meta.json`;

export const WAVE_MODEL = 'meteofrance_wave';
export const DEFAULT_WIND_MODEL = 'gfs_seamless';
/** Blends have no meta.json of their own; report their main component's run, marked approximate (§15.16). */
const WIND_META: Record<string, string> = { gfs_seamless: 'ncep_gfs013' };

const CELL_DEG = 0.25;
const DAY_MS = 86_400_000;
const MARINE_MAX_DAYS = 8;
const FORECAST_MAX_DAYS = 16;
/** Coordinates per request; keeps URLs short. */
const BATCH = 50;

const PARTITIONS: readonly [WaveKind, string][] = [
  ['windSea', 'wind_wave'],
  ['primarySwell', 'swell_wave'],
  ['secondarySwell', 'secondary_swell_wave'],
  ['tertiarySwell', 'tertiary_swell_wave'],
];
const MARINE_VARS = ['wave_height', ...PARTITIONS.flatMap(([, p]) => [`${p}_height`, `${p}_period`, `${p}_direction`])];
const WIND_VARS = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];

interface Hour {
  twsMps: number | null;
  twdRad: number | null;
  gustMps: number | null;
  combinedHsM: number | null;
  /** null when every per-system variable is null at this hour. */
  waves: WaveSystem[] | null;
}

interface Series {
  timesMs: number[];
  hours: Hour[];
  fetchedAtMs: number;
}

const snap = (x: number): number => Math.round(x / CELL_DEG) * CELL_DEG;

function cellOf(pos: LatLon): LatLon {
  const lon = snap(pos.lon);
  return { lat: snap(pos.lat), lon: lon >= 180 ? lon - 360 : lon };
}

/** The 0.25° cell containing pos (design §9). */
export function cellKey(pos: LatLon): string {
  const c = cellOf(pos);
  return `${c.lat.toFixed(2)},${c.lon.toFixed(2)}`;
}

// ---- Parsing ---------------------------------------------------------------------------------------------

type Hourly = Record<string, unknown>;

function hourlyOf(loc: unknown, label: string): Hourly {
  const hourly = typeof loc === 'object' && loc !== null ? (loc as { hourly?: unknown }).hourly : undefined;
  if (typeof hourly !== 'object' || hourly === null) throw new Error(`Open-Meteo ${label}: response has no hourly data`);
  return hourly as Hourly;
}

/** A column as numbers or nulls, the same length as time. Missing columns are all null. */
function column(h: Hourly, name: string, n: number): (number | null)[] {
  const raw = h[name];
  const values: unknown[] = Array.isArray(raw) ? raw : [];
  return Array.from({ length: n }, (_, i) => {
    const v = values[i];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  });
}

function times(h: Hourly, label: string): number[] {
  const t = column(h, 'time', Array.isArray(h.time) ? h.time.length : 0);
  if (t.length === 0 || t.some((x) => x === null)) throw new Error(`Open-Meteo ${label}: missing or bad time column`);
  return t.map((x) => (x ?? 0) * 1000);
}

function parseMarine(h: Hourly): Map<number, Pick<Hour, 'combinedHsM' | 'waves'>> {
  const t = times(h, 'marine');
  const n = t.length;
  const combined = column(h, 'wave_height', n);
  const cols = PARTITIONS.map(([kind, p]) => ({
    kind,
    height: column(h, `${p}_height`, n),
    period: column(h, `${p}_period`, n),
    dir: column(h, `${p}_direction`, n),
  }));
  const out = new Map<number, Pick<Hour, 'combinedHsM' | 'waves'>>();
  t.forEach((ms, i) => {
    const any = cols.some((c) => c.height[i] !== null || c.period[i] !== null || c.dir[i] !== null);
    let waves: WaveSystem[] | null = null;
    if (any) {
      waves = [];
      for (const c of cols) {
        const [heightM, periodS, dir] = [c.height[i], c.period[i], c.dir[i]];
        if (heightM == null || periodS == null || dir == null) continue;
        const s: WaveSystem = { kind: c.kind, heightM, periodS, fromRad: wrap2Pi(degToRad(dir)) };
        // Open-Meteo reports calm partitions as height 0 / period 0 (§9.1): drop anything invalid.
        if (isValidWaveSystem(s)) waves.push(s);
      }
    }
    out.set(ms, { combinedHsM: combined[i] ?? null, waves });
  });
  return out;
}

function parseWind(h: Hourly): Map<number, Pick<Hour, 'twsMps' | 'twdRad' | 'gustMps'>> {
  const t = times(h, 'forecast');
  const n = t.length;
  const [speed, dir, gust] = WIND_VARS.map((v) => column(h, v, n));
  const out = new Map<number, Pick<Hour, 'twsMps' | 'twdRad' | 'gustMps'>>();
  t.forEach((ms, i) => {
    const d = dir?.[i] ?? null;
    out.set(ms, {
      twsMps: speed?.[i] ?? null,
      twdRad: d === null ? null : wrap2Pi(degToRad(d)),
      gustMps: gust?.[i] ?? null,
    });
  });
  return out;
}

/** Hours present in both APIs only: past the marine horizon there is no forecast, not "no waves" (§9.1). */
function merge(marine: ReturnType<typeof parseMarine>, wind: ReturnType<typeof parseWind>, fetchedAtMs: number): Series {
  const timesMs = [...marine.keys()].filter((t) => wind.has(t)).sort((a, b) => a - b);
  const hours = timesMs.map((t) => ({ ...(wind.get(t) as Hour), ...(marine.get(t) as Hour) }));
  return { timesMs, hours, fetchedAtMs };
}

// ---- Interpolation ---------------------------------------------------------------------------------------

const nearer = <T>(a: T, b: T, f: number): T => (f < 0.5 ? a : b);

function lerp(a: number | null, b: number | null, f: number): number | null {
  if (a === null || b === null) return nearer(a, b, f);
  return a + (b - a) * f;
}

function lerpAngle(a: number | null, b: number | null, f: number): number | null {
  if (a === null || b === null) return nearer(a, b, f);
  return interpolateAngleRad(a, b, f);
}

function lerpWaves(a: WaveSystem[] | null, b: WaveSystem[] | null, f: number): WaveSystem[] | null {
  if (a === null || b === null) return nearer(a, b, f);
  const out: WaveSystem[] = [];
  for (const [kind] of PARTITIONS) {
    const sa = a.find((s) => s.kind === kind);
    const sb = b.find((s) => s.kind === kind);
    if (sa !== undefined && sb !== undefined) {
      out.push({
        kind,
        heightM: sa.heightM + (sb.heightM - sa.heightM) * f,
        periodS: sa.periodS + (sb.periodS - sa.periodS) * f,
        fromRad: interpolateAngleRad(sa.fromRad, sb.fromRad, f),
      });
    } else {
      const s = nearer(sa, sb, f);
      if (s !== undefined) out.push(s);
    }
  }
  return out;
}

function at(series: Series, timeMs: number): PointConditions | undefined {
  const { timesMs, hours } = series;
  const first = timesMs[0];
  const last = timesMs[timesMs.length - 1];
  if (first === undefined || last === undefined || timeMs < first || timeMs > last) return undefined;
  // Binary search for the last hour at or before timeMs.
  let lo = 0;
  let hi = timesMs.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if ((timesMs[mid] ?? Infinity) <= timeMs) lo = mid;
    else hi = mid - 1;
  }
  const a = hours[lo];
  const b = hours[Math.min(lo + 1, hours.length - 1)];
  const ta = timesMs[lo] ?? timeMs;
  const tb = timesMs[Math.min(lo + 1, timesMs.length - 1)] ?? timeMs;
  if (a === undefined || b === undefined) return undefined;
  const f = tb > ta ? (timeMs - ta) / (tb - ta) : 0;
  const c: PointConditions = {
    twsMps: lerp(a.twsMps, b.twsMps, f),
    twdRad: lerpAngle(a.twdRad, b.twdRad, f),
    gustMps: lerp(a.gustMps, b.gustMps, f),
    combinedHsM: lerp(a.combinedHsM, b.combinedHsM, f),
    waves: lerpWaves(a.waves, b.waves, f),
  };
  // §15.19: nothing usable at all is the end of the forecast, not a calm.
  const noWind = c.twsMps === null || c.twdRad === null;
  return noWind && c.waves === null && c.combinedHsM === null ? undefined : c;
}

// ---- Fetching --------------------------------------------------------------------------------------------

export interface OpenMeteoDeps {
  fetch: typeof fetch;
  now: () => number;
  cacheMinutes: number;
  /** Open-Meteo forecast model for wind (§15.16). */
  windModel?: string;
}

async function getJson(f: typeof fetch, url: string, label: string): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url);
  } catch (e) {
    throw new Error(`Open-Meteo ${label} request failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    let reason = '';
    try {
      const body = (await res.json()) as { reason?: unknown };
      if (typeof body.reason === 'string') reason = `: ${body.reason}`;
    } catch {
      // The status alone is enough.
    }
    throw new Error(`Open-Meteo ${label} request failed: HTTP ${res.status}${reason}`);
  }
  return res.json();
}

const asList = (body: unknown): unknown[] => (Array.isArray(body) ? body : [body]);

export function createOpenMeteoSource(deps: OpenMeteoDeps): SeaStateSource {
  const windModel = deps.windModel ?? DEFAULT_WIND_MODEL;
  const ttlMs = deps.cacheMinutes * 60_000;
  const cells = new TtlCache<Series & { marineDays: number; windDays: number }>(deps.now, ttlMs);
  const runs = new TtlCache<string | null>(deps.now, ttlMs);

  async function runTime(model: string): Promise<string | null> {
    const cached = runs.get(model);
    if (cached !== undefined) return cached;
    try {
      const meta = (await getJson(deps.fetch, metaUrl(model), `${model} metadata`)) as {
        last_run_initialisation_time?: unknown;
      };
      const t = meta.last_run_initialisation_time;
      const iso = typeof t === 'number' && Number.isFinite(t) ? new Date(t * 1000).toISOString() : null;
      if (iso !== null) runs.set(model, iso);
      return iso;
    } catch {
      return null; // Unknown, never guessed (§15.15); not cached, so the next prepare tries again.
    }
  }

  async function fetchCells(batch: LatLon[], marineDays: number, windDays: number): Promise<Series[]> {
    const lat = batch.map((c) => c.lat.toFixed(2)).join(',');
    const lon = batch.map((c) => c.lon.toFixed(2)).join(',');
    const common = `latitude=${lat}&longitude=${lon}&timezone=GMT&timeformat=unixtime`;
    const marineUrl =
      `${MARINE_URL}?${common}&hourly=${MARINE_VARS.join(',')}` +
      `&models=${WAVE_MODEL}&cell_selection=sea&forecast_days=${marineDays}`;
    const windUrl =
      `${FORECAST_URL}?${common}&hourly=${WIND_VARS.join(',')}` +
      `&models=${windModel}&wind_speed_unit=ms&forecast_days=${windDays}`;
    const [marine, wind] = await Promise.all([
      getJson(deps.fetch, marineUrl, 'marine'),
      getJson(deps.fetch, windUrl, 'forecast'),
    ]);
    const m = asList(marine);
    const w = asList(wind);
    if (m.length !== batch.length || w.length !== batch.length) {
      throw new Error(`Open-Meteo returned ${m.length}/${w.length} locations for ${batch.length} requested`);
    }
    const fetchedAtMs = deps.now();
    return batch.map((_, i) =>
      merge(parseMarine(hourlyOf(m[i], 'marine')), parseWind(hourlyOf(w[i], 'forecast')), fetchedAtMs),
    );
  }

  return {
    async prepare(points, window): Promise<ForecastGrid> {
      // Forecasts start at 00:00 UTC today; ask for enough days to reach the window's end.
      const startOfDay = Math.floor(deps.now() / DAY_MS) * DAY_MS;
      const needDays = Math.max(1, Math.ceil((window.endMs - startOfDay) / DAY_MS));
      const marineDays = Math.min(MARINE_MAX_DAYS, needDays);
      const windDays = Math.min(FORECAST_MAX_DAYS, needDays);

      const wanted = new Map<string, LatLon>();
      for (const p of points) wanted.set(cellKey(p), cellOf(p));
      const missing = [...wanted].filter(([key]) => {
        const c = cells.get(key);
        return c === undefined || c.marineDays < marineDays || c.windDays < windDays;
      });
      for (let i = 0; i < missing.length; i += BATCH) {
        const batch = missing.slice(i, i + BATCH);
        const series = await fetchCells(
          batch.map(([, c]) => c),
          marineDays,
          windDays,
        );
        batch.forEach(([key], j) => {
          const s = series[j];
          if (s !== undefined) cells.set(key, { ...s, marineDays, windDays });
        });
      }

      // Snapshot the series now so a later expiry can't change answers mid-assessment.
      const snapshot = new Map<string, Series>();
      for (const key of wanted.keys()) {
        const s = cells.get(key);
        if (s !== undefined) snapshot.set(key, s);
      }
      const windMeta = WIND_META[windModel];
      const [waveRun, windRun] = await Promise.all([runTime(WAVE_MODEL), runTime(windMeta ?? windModel)]);
      const modelRuns: ModelRun[] = [
        { model: WAVE_MODEL, runTime: waveRun, approximate: false },
        { model: windModel, runTime: windRun, approximate: windMeta !== undefined },
      ];
      const known = modelRuns.map((r) => r.runTime);
      const oldestFetch = Math.min(...[...snapshot.values()].map((s) => s.fetchedAtMs), deps.now());

      const lookup: ConditionsLookup = (pos, timeMs) => {
        const s = snapshot.get(cellKey(pos));
        return s === undefined ? undefined : at(s, timeMs);
      };
      return {
        lookup,
        meta: {
          provider: 'Open-Meteo',
          models: [WAVE_MODEL, windModel],
          runs: modelRuns,
          runTime: known.some((r) => r === null) ? null : [...(known as string[])].sort()[0] ?? null,
          fetchedAt: new Date(oldestFetch).toISOString(),
        },
      };
    },
  };
}
