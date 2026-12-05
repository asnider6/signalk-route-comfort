import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assessRoute, type AssessConfig } from '../../src/core/assess';
import { parsePolar } from '../../src/core/polar';
import { segmentMaxLengthM } from '../../src/core/segment';
import { DISCOMFORT_KINDS } from '../../src/core/discomfort';
import { resolveThresholds } from '../../src/core/thresholds';
import type { ConditionsLookup, LatLon, PointConditions } from '../../src/core/types';
import { degToRad, knToMps, nmToM } from '../../src/core/units';
import { PS37_PROFILE } from '../helpers/records';
import { loadFixtureRoute } from '../helpers/routes';

const HOUR = 3600_000;
const T0 = Date.UTC(2026, 11, 3, 16);
const departures = [0, 3, 6, 9].map((h) => T0 + h * HOUR);

const config: AssessConfig = {
  segmentMaxLengthM: segmentMaxLengthM(5, 5, 60),
  sailing: {
    polar: parsePolar(readFileSync(join(__dirname, '../fixtures/polars/test.csv'), 'utf8')),
    fallbackSpeedMps: knToMps(5),
    minSailSpeedMps: knToMps(3),
  },
  thresholds: resolveThresholds('moderate'),
  boat: PS37_PROFILE,
};

const westerly: PointConditions = {
  twsMps: knToMps(15),
  twdRad: degToRad(270),
  gustMps: knToMps(20),
  combinedHsM: 1.5,
  waves: [{ kind: 'windSea', heightM: 1.5, periodS: 6, fromRad: degToRad(270) }],
};
const constant: ConditionsLookup = () => westerly;

describe('assessRoute', () => {
  const result = assessRoute(loadFixtureRoute('puget-sound'), departures, config, constant);

  it('returns one result per departure, in order', () => {
    expect(result.departures).toHaveLength(4);
    expect(result.departures.map((d) => d.summary.departure)).toEqual(departures.map((t) => new Date(t).toISOString()));
    expect(Object.keys(result)).toEqual(['departures']);
  });

  it('arrives after it departs', () => {
    for (const d of result.departures) {
      expect(Date.parse(d.summary.arrival)).toBeGreaterThan(Date.parse(d.summary.departure));
      expect(d.summary.complete).toBe(true);
    }
  });

  it('gives every hazard and every rated discomfort a reason, and every departure a status', () => {
    for (const d of result.departures) {
      expect(d.status.safetyLabel.length).toBeGreaterThan(0);
      for (const s of d.segments) {
        if (s.mode === 'noForecast') continue;
        for (const o of s.options) {
          for (const h of o.hazards) expect(h.reason.length).toBeGreaterThan(0);
          for (const k of DISCOMFORT_KINDS) {
            if (o.discomfort[k].level !== 'none') expect(o.discomfort[k].reason.length).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it('assesses both tacks on a tacking segment and recommends one', () => {
    const tacking = result.departures[0]?.segments.find((s) => s.mode === 'tacking');
    expect(tacking?.options).toHaveLength(2);
    expect([0, 1]).toContain(tacking?.recommended);
  });

  it('leaves noForecast segments unassessed and the departure incomplete', () => {
    const shortForecast: ConditionsLookup = (_p, t) => (t < T0 + 2 * HOUR ? westerly : undefined);
    const r = assessRoute(loadFixtureRoute('puget-sound'), [T0], config, shortForecast);
    const late = r.departures[0]?.segments.filter((s) => s.mode === 'noForecast') ?? [];
    expect(late.length).toBeGreaterThan(0);
    for (const s of late) {
      expect(s.options).toEqual([]);
      expect(s.recommended).toBe(-1);
      expect(s.twsMps).toBeNull();
    }
    expect(r.departures[0]?.summary.complete).toBe(false);
  });

  it('says when there is no wave data and never reads it as calm (Review Focus 2)', () => {
    const sheltered: ConditionsLookup = () => ({ ...westerly, combinedHsM: null, waves: null });
    const r = assessRoute(loadFixtureRoute('puget-sound'), [T0], config, sheltered);
    const s = r.departures[0]?.segments[0];
    const option = s?.options[s.recommended];
    expect(option?.conditions.waves).toBeNull();
    expect(option?.onBoard).toContain('No wave forecast here');
    expect(option?.discomfort.seasickness.level).toBe('unknown');
  });

  it('never calls a point with no wind and no wave data easy (M4 review, design §15.19)', () => {
    const nothing: ConditionsLookup = () => ({
      twsMps: null,
      twdRad: null,
      gustMps: null,
      combinedHsM: null,
      waves: null,
    });
    const r = assessRoute(loadFixtureRoute('puget-sound'), [T0], config, nothing);
    for (const s of r.departures[0]?.segments ?? []) {
      expect(s.mode).toBe('noForecast');
      expect(s.options).toEqual([]);
    }
    expect(r.departures[0]?.summary.complete).toBe(false);
    expect(r.departures[0]?.status.safetyLabel).not.toBe('No hazards found');
  });

  it('never calls a point with waves but no wind easy: unknown, and the departure incomplete (design §15.22)', () => {
    const wavesOnly: ConditionsLookup = () => ({ ...westerly, twsMps: null, twdRad: null, gustMps: null });
    const r = assessRoute(loadFixtureRoute('puget-sound'), [T0], config, wavesOnly);
    for (const s of r.departures[0]?.segments ?? []) {
      expect(s.mode).toBe('noForecast');
      expect(s.options).toEqual([]);
      expect(s.notes).toEqual(['No wind forecast for this time']);
    }
    expect(r.departures[0]?.summary.complete).toBe(false);
  });

  it('does not call a sea calm when only the combined height is known (design §15.19)', () => {
    const combinedOnly: ConditionsLookup = () => ({ ...westerly, combinedHsM: 2.8, waves: [] });
    const s = assessRoute(loadFixtureRoute('puget-sound'), [T0], config, combinedOnly).departures[0]?.segments[0];
    const option = s?.options[s.recommended];
    expect(option?.onBoard).toContain('Only a combined 2.8 m sea is known');
    expect(option?.discomfort.seasickness.level).toBe('unknown');
  });

  it('assesses a 200 nm route × 4 departures in under a second (§4)', () => {
    const start: LatLon = { lat: 45, lon: -125 };
    const route: LatLon[] = [0, 50, 100, 150, 200].map((nm) => ({ lat: start.lat - nmToM(nm) / 111195.08, lon: start.lon }));
    const t = performance.now();
    const r = assessRoute(route, departures, config, constant);
    const ms = performance.now() - t;
    expect(r.departures[0]?.segments.length).toBeGreaterThanOrEqual(40);
    expect(ms).toBeLessThan(1000);
  });
});
