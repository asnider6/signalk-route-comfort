import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LatLon } from '../../src/core/types';
import { knToMps } from '../../src/core/units';
import type { Assessment } from '../../src/plugin/store';
import { createService, ServiceError, type ServiceDeps } from '../../src/plugin/service';
import { DEFAULT_SETTINGS, withDefaults, type PluginSettings } from '../../src/plugin/settings';
import { createStore } from '../../src/plugin/store';
import { createOpenMeteoSource } from '../../src/sources/openMeteo';
import { fakeFetch, HOUR, T0, type FakeOptions } from '../helpers/openMeteoFake';
import { loadFixtureRoute } from '../helpers/routes';

const ROUTES: Record<string, { name: string | null; points: LatLon[] }> = {
  puget: { name: 'Shilshole to Neah Bay', points: loadFixtureRoute('puget-sound') },
  single: { name: 'One point', points: [{ lat: 47.68, lon: -122.41 }] },
};
const POLAR = readFileSync(join(__dirname, '../fixtures/polars/test.csv'), 'utf8');

function setup(over: Partial<ServiceDeps> = {}, fake: FakeOptions = {}, settings: PluginSettings = withDefaults({})) {
  const now = (): number => T0;
  const store = createStore(mkdtempSync(join(tmpdir(), 'route-comfort-')));
  const source = createOpenMeteoSource({ fetch: fakeFetch({ now, ...fake }).fetch, now, cacheMinutes: 60 });
  const service = createService({
    getRoute: (id) => Promise.resolve(ROUTES[id]),
    source,
    store,
    settings: () => settings,
    polarText: () => POLAR,
    now,
    ...over,
  });
  return { service, store };
}

async function failure(p: Promise<unknown>): Promise<ServiceError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ServiceError) return e;
    throw e;
  }
  throw new Error('expected a ServiceError');
}

describe('createService.assess', () => {
  it('assesses a route at the default departures and stores the result', async () => {
    const { service, store } = setup();
    const a = await service.assess({ routeId: 'puget' });
    expect(await store.get(a.id)).toEqual(a);
    expect(a.routeName).toBe('Shilshole to Neah Bay');
    expect(a.inputs.departures).toEqual([0, 6, 12, 24].map((h) => new Date(T0 + h * HOUR).toISOString()));
    expect(a.departures).toHaveLength(4);
    expect(a.ranking).toHaveLength(4);
    expect(a.forecast.provider).toBe('Open-Meteo');
    expect(a.forecast.models).toContain('meteofrance_wave');
    expect(a.createdAt).toBe(new Date(T0).toISOString());
    expect(a.warnings).toEqual([]);
  });

  it('says it is advisory and names the forecast runs', async () => {
    const a = await setup().service.assess({ routeId: 'puget' });
    expect(a.advisory).toMatch(/^Advisory only\. Based on the Open-Meteo forecast: meteofrance_wave run /);
    expect(a.advisory).toMatch(/gfs_seamless run about /);
    expect(a.advisory).toMatch(/Thresholds are provisional rules of thumb\.$/);
  });

  it('uses the departures asked for', async () => {
    const d = new Date(T0 + 3 * HOUR).toISOString();
    const a = await setup().service.assess({ routeId: 'puget', departures: [d] });
    expect(a.inputs.departures).toEqual([d]);
    expect(a.departures).toHaveLength(1);
  });

  it('applies a requested tolerance in user units over the settings', async () => {
    const settings = withDefaults({ tolerance: { preset: 'moderate', overrides: { headWarningHsM: 2 } } });
    const a = await setup({}, {}, settings).service.assess({
      routeId: 'puget',
      tolerance: { preset: 'bold', overrides: { windCautionKn: 20 } },
    });
    expect(a.inputs.preset).toBe('bold');
    expect(a.inputs.overrides.windCautionMps).toBeCloseTo(knToMps(20), 9);
    expect(a.inputs.overrides.headWarningHsM).toBe(2);
  });

  it('carries a polar warning and still assesses at the fallback speed', async () => {
    const a = await setup({ polarText: () => 'nonsense' }).service.assess({ routeId: 'puget' });
    expect(a.warnings[0]).toMatch(/^Polar file could not be used/);
    expect(a.departures).toHaveLength(4);
  });

  it('404s an unknown route', async () => {
    const e = await failure(setup().service.assess({ routeId: 'nowhere' }));
    expect(e.status).toBe(404);
    expect(e.message).toContain('nowhere');
  });

  it('400s a route with fewer than two distinct points, with the reason (Review Focus 4)', async () => {
    const e = await failure(setup().service.assess({ routeId: 'single' }));
    expect(e.status).toBe(400);
    expect(e.message).toBe('route needs at least two distinct points');
  });

  it.each<[string, unknown]>([
    ['a missing route id', {}],
    ['an empty route id', { routeId: '' }],
    ['a bad date', { routeId: 'puget', departures: ['not-a-date'] }],
    ['no departures', { routeId: 'puget', departures: [] }],
    ['too many departures', { routeId: 'puget', departures: Array.from({ length: 13 }, () => new Date(T0).toISOString()) }],
    ['an unknown preset', { routeId: 'puget', tolerance: { preset: 'reckless' } }],
    ['an unknown threshold', { routeId: 'puget', tolerance: { overrides: { windCautionMps: 10 } } }],
    ['a negative threshold', { routeId: 'puget', tolerance: { overrides: { windCautionKn: -1 } } }],
  ])('400s %s', async (_, req) => {
    const e = await failure(setup().service.assess(req as Parameters<ReturnType<typeof setup>['service']['assess']>[0]));
    expect(e.status).toBe(400);
  });

  it('502s when the forecast fails, with the source message', async () => {
    const e = await failure(setup({}, { status: 500 }).service.assess({ routeId: 'puget' }));
    expect(e.status).toBe(502);
    expect(e.message).toMatch(/^Open-Meteo .* request failed: HTTP 500/);
  });

  it('500s bad plugin settings, naming the setting', async () => {
    const e = await failure(
      setup({}, {}, withDefaults({ boat: { fallbackSpeedKn: 0 } })).service.assess({ routeId: 'puget' }),
    );
    expect(e.status).toBe(500);
    expect(e.message).toMatch(/^Setting boat\.fallbackSpeedKn /);
  });

  it('writes to Freeboard only when the setting is on', async () => {
    const written: Assessment[] = [];
    const freeboard = { write: (a: Assessment) => Promise.resolve(void written.push(a)), clear: () => Promise.resolve() };
    await setup({ freeboard }).service.assess({ routeId: 'puget' });
    expect(written).toHaveLength(0);
    const on = withDefaults({ writeFreeboard: true });
    const a = await setup({ freeboard }, {}, on).service.assess({ routeId: 'puget' });
    expect(written.map((x) => x.id)).toEqual([a.id]);
  });

  it('keeps the assessment when Freeboard fails, with a warning', async () => {
    const freeboard = { write: () => Promise.reject(new Error('resources API down')), clear: () => Promise.resolve() };
    const { service, store } = setup({ freeboard }, {}, withDefaults({ writeFreeboard: true }));
    const a = await service.assess({ routeId: 'puget' });
    expect(a.warnings).toContain('Could not write to Freeboard: resources API down');
    expect(await store.get(a.id)).toEqual(a);
  });

  it('runs one assessment at a time and says so to a second caller (M6 review)', async () => {
    const { service } = setup();
    const first = service.assess({ routeId: 'puget' });
    const e = await failure(service.assess({ routeId: 'puget' }));
    expect(e.status).toBe(429);
    expect(e.message).toMatch(/already running/);
    await first;
    await expect(service.assess({ routeId: 'puget' })).resolves.toBeDefined();
  });

  it('frees the slot after a failed assessment', async () => {
    const { service } = setup();
    expect((await failure(service.assess({ routeId: 'nowhere' }))).status).toBe(404);
    await expect(service.assess({ routeId: 'puget' })).resolves.toBeDefined();
  });

  it('400s a route that would need more segments than a Pi should handle, before splitting it', async () => {
    const around = { name: 'Long way', points: [{ lat: 0, lon: 0 }, { lat: 0, lon: 90 }, { lat: 0, lon: 179 }] };
    const e = await failure(setup({ getRoute: () => Promise.resolve(around) }).service.assess({ routeId: 'long' }));
    expect(e.status).toBe(400);
    expect(e.message).toMatch(/^Route needs \d+ segments at \d+(\.\d+)? nm; at most 1000/);
  });

  it('clears a route\'s Freeboard flags when writing them is off', async () => {
    const cleared: string[] = [];
    const freeboard = { write: () => Promise.resolve(), clear: (id: string) => Promise.resolve(void cleared.push(id)) };
    await setup({ freeboard }).service.assess({ routeId: 'puget' });
    expect(cleared).toEqual(['puget']);
  });

  it('leaves the default settings untouched', () => {
    expect(DEFAULT_SETTINGS.tolerance).toEqual({ preset: 'moderate' });
  });
});
