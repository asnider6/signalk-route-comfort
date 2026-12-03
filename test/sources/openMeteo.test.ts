import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { radToDeg } from '../../src/core/units';
import { cellKey, createOpenMeteoSource } from '../../src/sources/openMeteo';
import type { LatLon } from '../../src/core/types';

type Json = Record<string, unknown> & { hourly: Record<string, (number | null)[]> };
const fixture = (name: string): Json =>
  JSON.parse(readFileSync(join(__dirname, `../fixtures/open-meteo/${name}.json`), 'utf8')) as Json;

const OFFSHORE: LatLon = { lat: 48.4, lon: -126.5 };
const PUGET: LatLon = { lat: 47.9, lon: -122.5 };
const STRAIT: LatLon = { lat: 48.25, lon: -123.5 };
/** Recorded 2026-12-03 00:00Z; the fixtures hold 72 hourly values. */
const T0 = 1796256000 * 1000;
const HOUR = 3600_000;
const WINDOW = { startMs: T0, endMs: T0 + 48 * HOUR };

interface Fake {
  fetch: typeof fetch;
  urls: string[];
}

/** Serves recorded fixtures: each requested coordinate gets the nearest recorded point's data. */
function fakeFetch(opts: { marine?: Record<string, Json>; wind?: Record<string, Json>; status?: number } = {}): Fake {
  const marine: Record<string, Json> = {
    offshore: fixture('marine-offshore'),
    puget: fixture('marine-puget'),
    strait: fixture('marine-strait'),
    ...opts.marine,
  };
  const wind: Record<string, Json> = {
    offshore: fixture('wind-offshore'),
    puget: fixture('wind-puget'),
    strait: fixture('wind-strait'),
    ...opts.wind,
  };
  const near: Record<string, LatLon> = { offshore: OFFSHORE, puget: PUGET, strait: STRAIT };
  const urls: string[] = [];
  const impl = (input: string | URL | Request): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    urls.push(url.href);
    const reply = (body: unknown, status = 200): Promise<Response> =>
      Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (opts.status !== undefined) return reply({ error: true, reason: 'nope' }, opts.status);
    const meta = /^\/data\/([^/]+)\/static\/meta\.json$/.exec(url.pathname);
    if (meta) return reply(fixture(`meta-${meta[1] ?? ''}`));
    const table = url.pathname === '/v1/marine' ? marine : wind;
    const lats = (url.searchParams.get('latitude') ?? '').split(',').map(Number);
    const lons = (url.searchParams.get('longitude') ?? '').split(',').map(Number);
    const bodies = lats.map((lat, i) => {
      const lon = lons[i] ?? NaN;
      const [name] = Object.entries(near).sort(
        ([, a], [, b]) => Math.hypot(a.lat - lat, a.lon - lon) - Math.hypot(b.lat - lat, b.lon - lon),
      )[0] ?? ['offshore'];
      return table[name];
    });
    return reply(bodies.length === 1 ? bodies[0] : bodies);
  };
  return { fetch: impl, urls };
}

function source(fake: Fake, now = (): number => T0) {
  return createOpenMeteoSource({ fetch: fake.fetch, now, cacheMinutes: 60 });
}

const deg = (rad: number | null | undefined): number => radToDeg(rad ?? NaN);

describe('cellKey', () => {
  it('rounds to a 0.25° cell', () => {
    expect(cellKey({ lat: 48.4, lon: -126.5 })).toBe(cellKey({ lat: 48.45, lon: -126.6 }));
    expect(cellKey({ lat: 48.4, lon: -126.5 })).not.toBe(cellKey({ lat: 48.3, lon: -126.5 }));
  });
});

describe('createOpenMeteoSource: conversion', () => {
  it('returns SI wind and wave systems for the offshore point', async () => {
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    const c = grid.lookup(OFFSHORE, T0);
    expect(c?.twsMps).toBeCloseTo(10.61, 9);
    expect(deg(c?.twdRad)).toBeCloseTo(186, 9);
    expect(c?.gustMps).toBeCloseTo(14, 9);
    expect(c?.combinedHsM).toBeCloseTo(2.88, 9);
    expect(c?.waves?.map((w) => [w.kind, w.heightM, w.periodS, Math.round(radToDeg(w.fromRad))])).toEqual([
      ['windSea', 1.38, 4.55, 194],
      ['primarySwell', 2.36, 8.8, 274],
      ['secondarySwell', 0.66, 5.45, 145],
    ]);
    for (const w of c?.waves ?? []) {
      expect(w.fromRad).toBeGreaterThanOrEqual(0);
      expect(w.fromRad).toBeLessThan(2 * Math.PI);
    }
  });

  it('interpolates halfway between forecast hours', async () => {
    const raw = fixture('wind-offshore').hourly;
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    const c = grid.lookup(OFFSHORE, T0 + HOUR / 2);
    expect(c?.twsMps).toBeCloseTo(((raw.wind_speed_10m?.[0] ?? NaN) + (raw.wind_speed_10m?.[1] ?? NaN)) / 2, 9);
  });

  it('interpolates a direction across north through 0°, not 180° (Review Focus 1)', async () => {
    const w = fixture('wind-offshore');
    const dirs = w.hourly.wind_direction_10m ?? [];
    dirs[0] = 350;
    dirs[1] = 10;
    const grid = await source(fakeFetch({ wind: { offshore: w } })).prepare([OFFSHORE], WINDOW);
    const d = deg(grid.lookup(OFFSHORE, T0 + HOUR / 2)?.twdRad);
    expect(Math.min(d, 360 - d)).toBeLessThan(1e-6);
  });

  it('returns undefined before the first and after the last forecast hour', async () => {
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    expect(grid.lookup(OFFSHORE, T0 - 1)).toBeUndefined();
    expect(grid.lookup(OFFSHORE, T0 + 71 * HOUR + 1)).toBeUndefined();
    expect(grid.lookup(OFFSHORE, T0 + 71 * HOUR)).toBeDefined();
  });

  it('returns undefined for a point that was not prepared', async () => {
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    expect(grid.lookup(PUGET, T0)).toBeUndefined();
  });
});

describe('createOpenMeteoSource: near-shore data (Review Focus 2, design §9.1)', () => {
  it('Puget Sound mid-channel returns small real waves, not null, and drops zero-period systems', async () => {
    const raw = fixture('marine-puget').hourly;
    const zeroHour = (raw.wind_wave_period ?? []).findIndex((p) => p === 0);
    expect(zeroHour).toBeGreaterThanOrEqual(0);
    const grid = await source(fakeFetch()).prepare([PUGET], WINDOW);
    const c = grid.lookup(PUGET, T0 + zeroHour * HOUR);
    expect(c?.waves).not.toBeNull();
    expect(c?.waves?.some((w) => w.kind === 'windSea')).toBe(false);
  });

  it('gives waves: null when every marine variable is null (nearest-cell near shore)', async () => {
    const grid = await source(fakeFetch({ marine: { puget: fixture('marine-port-angeles-nearest') } })).prepare(
      [PUGET],
      WINDOW,
    );
    const c = grid.lookup(PUGET, T0);
    expect(c?.waves).toBeNull();
    expect(c?.combinedHsM).toBeNull();
    expect(c?.twsMps).not.toBeNull();
  });

  it('treats an hour with no wind and no waves as no forecast (design §15.19)', async () => {
    const w = fixture('wind-puget');
    w.hourly.wind_speed_10m = (w.hourly.wind_speed_10m ?? []).map(() => null);
    const grid = await source(
      fakeFetch({ marine: { puget: fixture('marine-port-angeles-nearest') }, wind: { puget: w } }),
    ).prepare([PUGET], WINDOW);
    expect(grid.lookup(PUGET, T0)).toBeUndefined();
  });
});

describe('createOpenMeteoSource: requests', () => {
  it('fetches one cell once for three points in it, with UTC, m/s and the pinned models', async () => {
    const fake = fakeFetch();
    await source(fake).prepare([OFFSHORE, { lat: 48.45, lon: -126.55 }, { lat: 48.42, lon: -126.45 }], WINDOW);
    const data = fake.urls.filter((u) => !u.includes('meta.json'));
    expect(data).toHaveLength(2);
    const marine = new URL(data.find((u) => u.includes('/v1/marine')) ?? '');
    const wind = new URL(data.find((u) => u.includes('/v1/forecast')) ?? '');
    for (const u of [marine, wind]) {
      expect(u.searchParams.get('timezone')).toBe('GMT');
      expect(u.searchParams.get('timeformat')).toBe('unixtime');
      expect(u.searchParams.get('latitude')?.split(',')).toHaveLength(1);
    }
    expect(wind.searchParams.get('wind_speed_unit')).toBe('ms');
    expect(wind.searchParams.get('models')).toBe('gfs_seamless');
    expect(marine.searchParams.get('models')).toBe('meteofrance_wave');
    expect(marine.searchParams.get('cell_selection')).toBe('sea');
  });

  it('batches several cells into one request per API', async () => {
    const fake = fakeFetch();
    const grid = await source(fake).prepare([PUGET, STRAIT, OFFSHORE], WINDOW);
    const data = fake.urls.filter((u) => !u.includes('meta.json'));
    expect(data).toHaveLength(2);
    expect(grid.lookup(STRAIT, T0)?.twsMps).toBeCloseTo(fixture('wind-strait').hourly.wind_speed_10m?.[0] ?? NaN, 9);
    expect(grid.lookup(OFFSHORE, T0)?.twsMps).toBeCloseTo(10.61, 9);
  });

  it('asks for enough forecast days to cover the window, within each API’s limit', async () => {
    const fake = fakeFetch();
    await source(fake).prepare([OFFSHORE], { startMs: T0, endMs: T0 + 30 * 24 * HOUR });
    const days = (path: string): string | null =>
      new URL(fake.urls.find((u) => u.includes(path)) ?? '').searchParams.get('forecast_days');
    expect(days('/v1/marine')).toBe('8');
    expect(days('/v1/forecast')).toBe('16');
  });

  it('rejects with an error naming Open-Meteo and the HTTP status', async () => {
    await expect(source(fakeFetch({ status: 429 })).prepare([OFFSHORE], WINDOW)).rejects.toThrow(/Open-Meteo.*429/);
    await expect(source(fakeFetch({ status: 500 })).prepare([OFFSHORE], WINDOW)).rejects.toThrow(/Open-Meteo.*500/);
  });
});

describe('createOpenMeteoSource: cache', () => {
  it('serves a second prepare within cacheMinutes from the cache, and refetches after', async () => {
    const fake = fakeFetch();
    let now = T0;
    const src = source(fake, () => now);
    await src.prepare([OFFSHORE], WINDOW);
    const first = fake.urls.length;
    await src.prepare([OFFSHORE], WINDOW);
    expect(fake.urls.length).toBe(first);
    now += 61 * 60_000;
    await src.prepare([OFFSHORE], WINDOW);
    expect(fake.urls.length).toBeGreaterThan(first);
  });

  it('fetches only the cells it has not cached', async () => {
    const fake = fakeFetch();
    const src = source(fake);
    await src.prepare([OFFSHORE], WINDOW);
    fake.urls.length = 0;
    await src.prepare([OFFSHORE, PUGET], WINDOW);
    const marine = new URL(fake.urls.find((u) => u.includes('/v1/marine')) ?? '');
    expect(marine.searchParams.get('latitude')?.split(',')).toHaveLength(1);
  });
});

describe('createOpenMeteoSource: meta (design §9, §15.15, §15.16)', () => {
  it('names the models and the run times', async () => {
    const grid = await source(fakeFetch()).prepare([OFFSHORE], WINDOW);
    expect(grid.meta.provider).toBe('Open-Meteo');
    expect(grid.meta.models).toEqual(['meteofrance_wave', 'gfs_seamless']);
    expect(grid.meta.runs).toEqual([
      { model: 'meteofrance_wave', runTime: new Date(1796256000 * 1000).toISOString(), approximate: false },
      { model: 'gfs_seamless', runTime: new Date(1796299200 * 1000).toISOString(), approximate: true },
    ]);
    // The older of the two runs: the assessment is only as fresh as its stalest input.
    expect(grid.meta.runTime).toBe(new Date(1796256000 * 1000).toISOString());
    expect(grid.meta.fetchedAt).toBe(new Date(T0).toISOString());
  });

  it('reports an unknown run time rather than failing when the metadata is unavailable', async () => {
    const fake = fakeFetch();
    const failingMeta = ((input: string | URL | Request) =>
      String(input instanceof Request ? input.url : input).includes('meta.json')
        ? Promise.resolve(new Response('{}', { status: 404 }))
        : fake.fetch(input)) as typeof fetch;
    const grid = await createOpenMeteoSource({ fetch: failingMeta, now: () => T0, cacheMinutes: 60 }).prepare(
      [OFFSHORE],
      WINDOW,
    );
    expect(grid.meta.runTime).toBeNull();
    expect(grid.meta.runs.map((r) => r.runTime)).toEqual([null, null]);
  });
});
