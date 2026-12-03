import { describe, expect, it } from 'vitest';
import { comfortBand, type SafetyLevel, type ScoredOption } from '../../src/core/score';
import {
  compareDepartures,
  isNight,
  summarizeDeparture,
  type DepartureSummary,
  type SegmentResult,
} from '../../src/core/summary';
import type { SegmentMode } from '../../src/core/timeline';
import type { Finding, LatLon } from '../../src/core/types';

const SEATTLE: LatLon = { lat: 47.68, lon: -122.41 };
const HOUR = 3600_000;
/** 2026-12-02 20:00Z is noon in Seattle; 10:00Z is 2 am. */
const NOON = Date.UTC(2026, 11, 2, 20);
const TWO_AM = Date.UTC(2026, 11, 2, 10);

describe('isNight', () => {
  it('is night in Seattle at 2 am local', () => {
    expect(isNight(SEATTLE, TWO_AM)).toBe(true);
  });

  it('is day in Seattle at noon local', () => {
    expect(isNight(SEATTLE, NOON)).toBe(false);
  });
});

interface Spec {
  startMs: number;
  hours: number;
  comfort?: number;
  safety?: SafetyLevel;
  mode?: SegmentMode;
  legIndex?: number;
  findings?: Finding[];
  tack?: 'port' | 'starboard';
  distanceM?: number;
}

const warning: Finding = { rule: 'wind', severity: 'warning', category: 'safety', reason: 'Wind 31 kn' };

function seg(index: number, s: Spec): SegmentResult {
  const mode = s.mode ?? 'direct';
  const scored = mode !== 'noForecast';
  const comfort = s.comfort ?? 90;
  const tack = s.tack ?? 'starboard';
  const option: ScoredOption = {
    option: { tack: mode === 'direct' ? 'direct' : tack, headingRad: 0, twaRad: 1, boatSpeedMps: 3, longerTack: true },
    waves: [],
    findings: s.findings ?? [],
    comfort,
    band: comfortBand(comfort),
    safety: s.safety ?? 'none',
  };
  return {
    index,
    legIndex: s.legIndex ?? 0,
    start: SEATTLE,
    end: SEATTLE,
    mid: SEATTLE,
    distanceM: s.distanceM ?? 9260,
    startTime: new Date(s.startMs).toISOString(),
    endTime: new Date(s.startMs + s.hours * HOUR).toISOString(),
    mode,
    twsMps: scored ? 5 : null,
    twdRad: scored ? 0 : null,
    gustMps: null,
    notes: [],
    windFindings: [],
    options: scored ? [option] : [],
    recommended: scored ? 0 : -1,
    comfort: scored ? comfort : null,
    band: scored ? comfortBand(comfort) : null,
    safety: scored ? (s.safety ?? 'none') : null,
  };
}

/** Back-to-back segments starting at t0. */
function chain(t0: number, specs: Omit<Spec, 'startMs'>[]): SegmentResult[] {
  let t = t0;
  return specs.map((s, i) => {
    const r = seg(i, { ...s, startMs: t });
    t += s.hours * HOUR;
    return r;
  });
}

describe('summarizeDeparture', () => {
  it('reports departure, arrival and total time', () => {
    const s = summarizeDeparture(NOON, chain(NOON, [{ hours: 1 }, { hours: 2.5 }]));
    expect(s.departure).toBe(new Date(NOON).toISOString());
    expect(s.arrival).toBe(new Date(NOON + 3.5 * HOUR).toISOString());
    expect(s.totalHours).toBeCloseTo(3.5, 9);
    expect(s.complete).toBe(true);
  });

  it('sums only rough and severe hours', () => {
    const s = summarizeDeparture(NOON, chain(NOON, [{ hours: 1, comfort: 90 }, { hours: 2, comfort: 50 }, { hours: 0.5, comfort: 20 }, { hours: 1, comfort: 65 }]));
    expect(s.roughHours).toBeCloseTo(2.5, 9);
  });

  it('counts rough hours at night separately', () => {
    // A rough hour at noon, then a rough hour at 2 am local.
    const segments = [seg(0, { startMs: NOON, hours: 1, comfort: 50 }), seg(1, { startMs: TWO_AM + 24 * HOUR, hours: 1, comfort: 50 })];
    const s = summarizeDeparture(NOON, segments);
    expect(s.roughHours).toBeCloseTo(2, 9);
    expect(s.nightRoughHours).toBeCloseTo(1, 9);
  });

  it('counts warning findings in wind and option findings', () => {
    const segments = chain(NOON, [{ hours: 1, findings: [warning] }, { hours: 1 }]);
    const first = segments[0];
    if (first) first.windFindings = [warning];
    expect(summarizeDeparture(NOON, segments).warnings).toBe(2);
  });

  it('is incomplete with any noForecast segment, and never calls it easy', () => {
    const s = summarizeDeparture(NOON, chain(NOON, [{ hours: 1 }, { hours: 1, mode: 'noForecast' }]));
    expect(s.complete).toBe(false);
  });

  it('names the worst segment: safety first, then comfort', () => {
    const s = summarizeDeparture(
      NOON,
      chain(NOON, [{ hours: 1, comfort: 30 }, { hours: 1, comfort: 70, safety: 'caution' }, { hours: 1, comfort: 90 }]),
    );
    expect(s.worstSegment).toBe(1);
    expect(s.worstSafety).toBe('caution');
  });

  it('has no worst segment when nothing was scored', () => {
    const s = summarizeDeparture(NOON, chain(NOON, [{ hours: 1, mode: 'noForecast' }]));
    expect(s.worstSegment).toBeNull();
    expect(s.worstSafety).toBe('none');
  });

  it('reports the tack recommended over the most distance on each tacking leg', () => {
    const s = summarizeDeparture(
      NOON,
      chain(NOON, [
        { hours: 1, mode: 'tacking', legIndex: 0, tack: 'port', distanceM: 5000 },
        { hours: 1, mode: 'tacking', legIndex: 0, tack: 'starboard', distanceM: 3000 },
        { hours: 1, mode: 'direct', legIndex: 1 },
        { hours: 1, mode: 'gybing', legIndex: 2, tack: 'starboard' },
      ]),
    );
    expect(s.legTacks).toEqual([
      { legIndex: 0, tack: 'port', mixed: true },
      { legIndex: 2, tack: 'starboard', mixed: false },
    ]);
  });
});

describe('compareDepartures (design §8.4, §15.9)', () => {
  const summary = (departure: string, worstSafety: SafetyLevel, roughHours: number, totalHours: number, complete = true): DepartureSummary => ({
    departure,
    arrival: departure,
    totalHours,
    complete,
    worstSegment: 0,
    worstSafety,
    roughHours,
    nightRoughHours: 0,
    warnings: 0,
    legTacks: [],
  });

  it('ranks by worst safety, then rough hours, then total time, with the time cost against the fastest', () => {
    const ranked = compareDepartures([summary('A', 'warning', 2, 20), summary('B', 'none', 5, 22), summary('C', 'none', 5, 21)]);
    expect(ranked.map((r) => r.departure)).toEqual(['C', 'B', 'A']);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(ranked.map((r) => r.timeCostHours)).toEqual([1, 2, 0]);
  });

  it('ranks an incomplete departure last regardless (Review Focus 3)', () => {
    const ranked = compareDepartures([summary('X', 'none', 0, 5, false), summary('A', 'warning', 9, 30)]);
    expect(ranked.map((r) => r.departure)).toEqual(['A', 'X']);
  });

  it('treats rough hours within half an hour as a tie, so total time decides (design §15.18)', () => {
    const ranked = compareDepartures([summary('A', 'none', 2.1, 30), summary('B', 'none', 2.2, 24)]);
    expect(ranked.map((r) => r.departure)).toEqual(['B', 'A']);
  });

  it('still prefers a clearly smoother departure', () => {
    const ranked = compareDepartures([summary('A', 'none', 1, 30), summary('B', 'none', 2, 24)]);
    expect(ranked.map((r) => r.departure)).toEqual(['A', 'B']);
  });

  it('gives no time cost for an incomplete departure (M4 review)', () => {
    const ranked = compareDepartures([summary('X', 'none', 0, 5, false), summary('A', 'none', 0, 10)]);
    expect(ranked.find((r) => r.departure === 'X')?.timeCostHours).toBeNull();
  });

  it('measures the time cost against the fastest complete departure', () => {
    const ranked = compareDepartures([summary('X', 'none', 0, 5, false), summary('A', 'none', 0, 30), summary('B', 'none', 0, 32)]);
    expect(ranked.find((r) => r.departure === 'B')?.timeCostHours).toBeCloseTo(2, 9);
  });
});
