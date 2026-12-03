/** A fake fetch serving the recorded Open-Meteo fixtures (test/fixtures/open-meteo, design §9.1). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LatLon } from '../../src/core/types';

export type Json = Record<string, unknown> & { hourly: Record<string, (number | null)[]> };
export const fixture = (name: string): Json =>
  JSON.parse(readFileSync(join(__dirname, `../fixtures/open-meteo/${name}.json`), 'utf8')) as Json;

export const OFFSHORE: LatLon = { lat: 48.4, lon: -126.5 };
export const PUGET: LatLon = { lat: 47.9, lon: -122.5 };
export const STRAIT: LatLon = { lat: 48.25, lon: -123.5 };
/** The fixtures were recorded 2026-12-03 and start at 00:00Z; they hold 72 hourly values. */
export const T0 = 1796256000 * 1000;
export const HOUR = 3600_000;

export interface Fake {
  fetch: typeof fetch;
  urls: string[];
}

export type FixtureName = 'offshore' | 'puget' | 'strait';
const NEAR: Record<FixtureName, LatLon> = { offshore: OFFSHORE, puget: PUGET, strait: STRAIT };

/**
 * Serves recorded fixtures: each requested coordinate gets the nearest recorded point's data, so any
 * route in the region can be assessed. Overrides replace a point's marine or wind fixture.
 */
export function fakeFetch(
  opts: { marine?: Partial<Record<FixtureName, Json>>; wind?: Partial<Record<FixtureName, Json>>; status?: number } = {},
): Fake {
  const marine: Record<FixtureName, Json> = {
    offshore: fixture('marine-offshore'),
    puget: fixture('marine-puget'),
    strait: fixture('marine-strait'),
    ...opts.marine,
  };
  const wind: Record<FixtureName, Json> = {
    offshore: fixture('wind-offshore'),
    puget: fixture('wind-puget'),
    strait: fixture('wind-strait'),
    ...opts.wind,
  };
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
    const bodies = lats.map((lat, i) => table[nearestFixture({ lat, lon: lons[i] ?? NaN })]);
    return reply(bodies.length === 1 ? bodies[0] : bodies);
  };
  return { fetch: impl, urls };
}

export function nearestFixture(p: LatLon): FixtureName {
  const names = Object.keys(NEAR) as FixtureName[];
  const dist = (n: FixtureName): number => Math.hypot(NEAR[n].lat - p.lat, NEAR[n].lon - p.lon);
  return names.reduce((best, n) => (dist(n) < dist(best) ? n : best));
}
