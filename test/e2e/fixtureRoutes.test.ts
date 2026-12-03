/**
 * Both design fixture routes, end to end: segment → Open-Meteo source (recorded fixtures) → timeline →
 * rules → scores → summaries → ranking. The fake fetch answers every cell with the nearest recorded point
 * (Puget Sound, the Strait, offshore), so the conditions are real Open-Meteo data, just coarsely placed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assessRoute, type AssessConfig, type RouteAssessment } from '../../src/core/assess';
import { parsePolar } from '../../src/core/polar';
import { segmentMaxLengthM, segmentRoute } from '../../src/core/segment';
import { segmentFindings } from '../../src/core/summary';
import { resolveThresholds } from '../../src/core/thresholds';
import type { LatLon } from '../../src/core/types';
import { knToMps } from '../../src/core/units';
import { cellKey, createOpenMeteoSource } from '../../src/sources/openMeteo';
import { fakeFetch, fixture, HOUR, nearestFixture, T0, type Fake } from '../helpers/openMeteoFake';
import { loadFixtureRoute } from '../helpers/routes';

const config: AssessConfig = {
  segmentMaxLengthM: segmentMaxLengthM(5, 5, 60),
  sailing: {
    polar: parsePolar(readFileSync(join(__dirname, '../fixtures/polars/test.csv'), 'utf8')),
    fallbackSpeedMps: knToMps(5),
    minSailSpeedMps: knToMps(3),
  },
  thresholds: resolveThresholds('moderate'),
  boat: { rollPeriodS: null },
};

/** What the plugin will do: prepare the forecast for every segment midpoint, then assess (§15.12). */
async function assess(route: LatLon[], departures: number[], fake: Fake = fakeFetch()): Promise<RouteAssessment> {
  const mids = segmentRoute(route, config.segmentMaxLengthM).map((s) => s.mid);
  const grid = await createOpenMeteoSource({ fetch: fake.fetch, now: () => T0, cacheMinutes: 60 }).prepare(mids, {
    startMs: Math.min(...departures),
    endMs: Math.max(...departures) + 72 * HOUR,
  });
  return assessRoute(route, departures, config, grid.lookup);
}

/**
 * Which recorded point the fake answers a segment's cell with. The source requests each 0.25° cell at the
 * first route midpoint inside it, so that is what the fake sees.
 */
function servedByFor(route: LatLon[]): (mid: LatLon) => string {
  const first = new Map<string, LatLon>();
  for (const s of segmentRoute(route, config.segmentMaxLengthM)) {
    if (!first.has(cellKey(s.mid))) first.set(cellKey(s.mid), s.mid);
  }
  return (mid) => nearestFixture(first.get(cellKey(mid)) ?? mid);
}

function expectHonestReasons(r: RouteAssessment): void {
  for (const d of r.departures) {
    for (const s of d.segments) {
      if (s.mode === 'noForecast') {
        expect(s.band).toBeNull();
        continue;
      }
      expect(s.band).not.toBeNull();
      for (const f of segmentFindings(s)) {
        expect(f.reason.length).toBeGreaterThan(0);
        if (f.rule !== 'noWaveData') expect(f.reason, f.rule).toMatch(/\d/);
      }
    }
  }
}

describe('Puget Sound: Shilshole → Point Wilson → Port Angeles → Neah Bay', () => {
  const route = loadFixtureRoute('puget-sound');
  const departures = [2, 5, 8, 11].map((h) => T0 + h * HOUR);
  const servedBy = servedByFor(route);

  it('assesses every departure inside the recorded forecast, with honest reasons', async () => {
    const r = await assess(route, departures);
    expect(r.departures).toHaveLength(4);
    expect(r.ranking.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
    for (const d of r.departures) {
      expect(d.summary.complete).toBe(true);
      expect(Date.parse(d.summary.arrival)).toBeGreaterThan(Date.parse(d.summary.departure));
    }
    expectHonestReasons(r);
  });

  it('gets small real waves in the Sound from MFWAM, not nulls (design §9.1)', async () => {
    const r = await assess(route, departures);
    const inner = r.departures[0]?.segments.filter((s) => servedBy(s.mid) === 'puget') ?? [];
    expect(inner.length).toBeGreaterThan(0);
    for (const s of inner) expect(s.options[s.recommended]?.waves).not.toBeNull();
  });

  it('falls back to ECMWF WAM\'s combined height where MeteoFrance has no data (design §15.20)', async () => {
    const fake = fakeFetch({ marine: { puget: fixture('marine-port-angeles-nearest') } });
    const r = await assess(route, departures, fake);
    const inner = r.departures[0]?.segments.filter((s) => servedBy(s.mid) === 'puget') ?? [];
    expect(inner.length).toBeGreaterThan(0);
    for (const s of inner) {
      const reasons = (s.options[s.recommended]?.findings ?? []).map((f) => f.reason).join(' ');
      expect(reasons).toMatch(/m combined sea \(ECMWF WAM\) with no breakdown/);
    }
    expectHonestReasons(r);
  });

  it('says "rated on wind only" where no model has wave data (Review Focus 2)', async () => {
    const fake = fakeFetch({
      marine: { puget: fixture('marine-port-angeles-nearest') },
      failWhere: { ecmwf_wam025: 500 },
    });
    const r = await assess(route, departures, fake);
    const inner = r.departures[0]?.segments.filter((s) => servedBy(s.mid) === 'puget') ?? [];
    expect(inner.length).toBeGreaterThan(0);
    for (const s of inner) {
      const reasons = (s.options[s.recommended]?.findings ?? []).map((f) => f.reason).join(' ');
      expect(reasons).toContain('rated on wind only');
    }
    expectHonestReasons(r);
  });
});

describe('Offshore: Neah Bay → 100 nm offshore → Newport, OR', () => {
  const route = loadFixtureRoute('offshore-newport');

  it('analyses ocean swell on the offshore legs', async () => {
    const r = await assess(route, [T0 + 2 * HOUR]);
    const kinds = new Set(
      r.departures[0]?.segments.flatMap((s) => (s.options[s.recommended]?.waves ?? []).map((w) => w.kind)),
    );
    expect(kinds.has('primarySwell')).toBe(true);
    expectHonestReasons(r);
  });

  it('marks segments past the recorded forecast as noForecast and the departure incomplete', async () => {
    const r = await assess(route, [T0 + 2 * HOUR, T0 + 48 * HOUR]);
    const late = r.departures[1];
    expect(late?.segments.some((s) => s.mode === 'noForecast')).toBe(true);
    expect(late?.summary.complete).toBe(false);
    expect(r.ranking[r.ranking.length - 1]?.departure).toBe(late?.summary.departure);
    expectHonestReasons(r);
  });
});
