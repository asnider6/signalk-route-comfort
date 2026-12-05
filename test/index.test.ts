import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResourceProvider } from '@signalk/server-api';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import createPlugin from '../src/index';
import type { Assessment } from '../src/plugin/store';
import { fakeApp } from './helpers/fakeApp';
import { fakeFetch, T0 } from './helpers/openMeteoFake';
import { pluginRouter } from './helpers/pluginRouter';
import { loadFixtureRoute } from './helpers/routes';

const ROUTE_ID = 'a1b2c3d4-0000-4000-8000-000000000001';
const points = loadFixtureRoute('puget-sound');
/** The one thing a boat must give. */
const BOAT = { boat: { loaM: 11.25 } };

function setup(resources: Record<string, Record<string, unknown>> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'route-comfort-'));
  const providers: ResourceProvider[] = [];
  const errors: string[] = [];
  const statuses: string[] = [];
  const written: { type: string; id: string }[] = [];
  const routes: Record<string, unknown> = {
    [ROUTE_ID]: {
      name: 'Shilshole to Neah Bay',
      feature: { type: 'Feature', geometry: { type: 'LineString', coordinates: points.map((p) => [p.lon, p.lat]) } },
    },
    ...resources.routes,
  };
  const app = fakeApp({
    getDataDirPath: () => dataDir,
    registerResourceProvider: (p) => void providers.push(p),
    setPluginError: (m) => void errors.push(m),
    setPluginStatus: (m) => void statuses.push(m),
    resourcesApi: {
      getResource: (type: string, id: string) =>
        type === 'routes' && routes[id] !== undefined
          ? Promise.resolve(routes[id] as object)
          : Promise.reject(Object.assign(new Error(`${type}/${id} not found`), { code: 'ENOENT' })),
      setResource: (type: string, id: string) => Promise.resolve(void written.push({ type, id })),
      deleteResource: () => Promise.resolve(),
    } as never,
  });
  const plugin = createPlugin(app, { fetch: fakeFetch({ now: () => T0 }).fetch, now: () => T0 });
  const router = pluginRouter();
  plugin.registerWithRouter?.(router);
  const http = express();
  http.use(express.json());
  http.use(router);
  return { plugin, http, providers, errors, statuses, written, dataDir };
}

afterEach(() => {
  vi.useRealTimers();
});

it('exposes a Signal K plugin with the settings schema', () => {
  const p = createPlugin(fakeApp());
  expect(p.id).toBe('signalk-route-comfort');
  expect(p.schema).toMatchObject({ properties: { boat: { type: 'object' } } });
});

describe('start', () => {
  it('registers the routeAssessments provider', () => {
    const { plugin, providers, errors, statuses } = setup();
    plugin.start(BOAT, () => undefined);
    expect(providers.map((p) => p.type)).toEqual(['routeAssessments']);
    expect(errors).toEqual([]);
    expect(statuses.at(-1)).toMatch(/^Ready/);
  });

  it('serves POST /assess on a Signal K route, reading [lon, lat] coordinates', async () => {
    const { plugin, http, dataDir } = setup();
    plugin.start(BOAT, () => undefined);
    const res = await request(http).post('/assess').send({ routeId: ROUTE_ID });
    expect(res.status).toBe(200);
    const a = (res.body as { assessment: Assessment }).assessment;
    expect(a.routeName).toBe('Shilshole to Neah Bay');
    expect(a.departures[0]?.segments[0]?.start).toEqual(points[0]);
    // Stored under the plugin's data directory.
    expect(JSON.parse(readFileSync(join(dataDir, 'assessments', `${a.id}.json`), 'utf8'))).toEqual(a);
  });

  it('404s a route the server does not have', async () => {
    const { plugin, http } = setup();
    plugin.start(BOAT, () => undefined);
    expect((await request(http).post('/assess').send({ routeId: 'nope' })).status).toBe(404);
  });

  it('400s a route resource without a usable line', async () => {
    const { plugin, http } = setup({ routes: { bad: { name: 'bad', feature: { geometry: {} } } } });
    plugin.start(BOAT, () => undefined);
    const res = await request(http).post('/assess').send({ routeId: 'bad' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'route needs at least two distinct points' });
  });

  it('reports a bad polar path but keeps running on the fallback speed', async () => {
    const { plugin, http, errors } = setup();
    plugin.start({ boat: { loaM: 11.25, polarPath: '/nonexistent/polar.csv' } }, () => undefined);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/\/nonexistent\/polar\.csv/);
    expect(errors[0]).toMatch(/ENOENT|no such file/);
    const res = await request(http).post('/assess').send({ routeId: ROUTE_ID });
    expect(res.status).toBe(200);
  });

  it('reports a polar that will not parse', () => {
    const { plugin, errors, dataDir } = setup();
    const path = join(dataDir, 'polar.csv');
    writeFileSync(path, 'not a polar');
    plugin.start({ boat: { loaM: 11.25, polarPath: path } }, () => undefined);
    expect(errors[0]).toMatch(/^Polar file could not be used/);
  });

  it('reports bad settings by name', () => {
    const { plugin, errors } = setup();
    plugin.start({ boat: { loaM: 11.25, fallbackSpeedKn: 0 } }, () => undefined);
    expect(errors[0]).toMatch(/^Setting boat\.fallbackSpeedKn /);
  });

  it('reports a boat with no length by name, and answers 500 to an assessment with the same message', async () => {
    const { plugin, http, errors } = setup();
    plugin.start({}, () => undefined);
    expect(errors[0]).toMatch(/Boat length overall \(LOA\) is not set/);
    const res = await request(http).post('/assess').send({ routeId: ROUTE_ID });
    expect(res.status).toBe(500);
    expect((res.body as { error: string }).error).toMatch(/Boat length overall \(LOA\) is not set/);
  });

  it('warns about a retired threshold override but keeps running', () => {
    const { plugin, errors } = setup();
    plugin.start({ ...BOAT, tolerance: { overrides: { windCautionKn: 20 } } }, () => undefined);
    expect(errors).toEqual(['Threshold override windCautionKn is no longer used and was ignored']);
  });

  it('draws on the chart only when asked, through notes and regions, and only if the setting allows it', async () => {
    const { plugin, http, written } = setup();
    plugin.start(
      { ...BOAT, writeFreeboard: true, tolerance: { preset: 'conservative', overrides: { windWarningKn: 1 } } },
      () => undefined,
    );
    expect((await request(http).get('/capabilities')).body).toEqual({ chartDrawing: true });
    const res = await request(http).post('/assess').send({ routeId: ROUTE_ID });
    expect(res.status).toBe(200);
    expect(written).toEqual([]);
    const a = (res.body as { assessment: Assessment }).assessment;
    const departure = a.departures[0]?.summary.departure ?? '';
    expect((await request(http).post(`/assessments/${a.id}/chart`).send({ departure })).status).toBe(204);
    expect(written.length).toBeGreaterThan(0);
    expect(new Set(written.map((w) => w.type))).toEqual(new Set(['notes', 'regions']));
    expect((await request(http).delete(`/chart/${ROUTE_ID}`)).status).toBe(204);
  });

  it('refuses to draw when the setting is off, and says so', async () => {
    const { plugin, http, written } = setup();
    plugin.start(BOAT, () => undefined);
    expect((await request(http).get('/capabilities')).body).toEqual({ chartDrawing: false });
    const a = ((await request(http).post('/assess').send({ routeId: ROUTE_ID })).body as { assessment: Assessment }).assessment;
    const res = await request(http)
      .post(`/assessments/${a.id}/chart`)
      .send({ departure: a.departures[0]?.summary.departure });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Drawing on the chart is turned off in the plugin settings' });
    expect(written).toEqual([]);
  });
});

describe('stop', () => {
  it('leaves no timers behind', () => {
    vi.useFakeTimers();
    const { plugin } = setup();
    plugin.start(BOAT, () => undefined);
    void plugin.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('answers 503 while stopped', async () => {
    const { plugin, http } = setup();
    expect((await request(http).post('/assess').send({ routeId: ROUTE_ID })).status).toBe(503);
    plugin.start(BOAT, () => undefined);
    void plugin.stop();
    expect((await request(http).get('/assessments')).status).toBe(503);
    expect((await request(http).get('/capabilities')).status).toBe(503);
  });
});
