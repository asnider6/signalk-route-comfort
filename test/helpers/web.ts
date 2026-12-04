/** Builders for web view-model and component tests. */
import type { ScoredOption } from '../../src/core/score';
import type { DepartureSummary, SegmentResult } from '../../src/core/summary';
import type { Finding } from '../../src/core/types';
import { degToRad, knToMps } from '../../src/core/units';

export const TZ = 'America/Los_Angeles';
export const H = 3600_000;
export const T0 = Date.parse('2026-12-03T14:00:00Z'); // 06:00 in Seattle

export const finding = (reason: string, severity: Finding['severity'] = 'caution', category: Finding['category'] = 'comfort'): Finding => ({
  rule: 'headSeas',
  severity,
  category,
  reason,
});

export function option(tack: 'port' | 'starboard' | 'direct', headingDeg: number, twaDeg: number, findings: Finding[]): ScoredOption {
  return {
    option: { tack, headingRad: degToRad(headingDeg), twaRad: degToRad(twaDeg), boatSpeedMps: 3, longerTack: tack !== 'port' },
    waves: null,
    findings,
    comfort: 100,
    band: 'easy',
    safety: 'none',
  };
}

export function segment(over: Partial<SegmentResult> = {}): SegmentResult {
  return {
    index: 0,
    legIndex: 0,
    start: { lat: 47.68, lon: -122.41 },
    end: { lat: 47.7, lon: -122.42 },
    mid: { lat: 47.69, lon: -122.415 },
    distanceM: 1852,
    startTime: new Date(T0).toISOString(),
    endTime: new Date(T0 + H / 2).toISOString(),
    mode: 'direct',
    twsMps: knToMps(12.6),
    twdRad: degToRad(200),
    gustMps: null,
    notes: [],
    windFindings: [],
    options: [option('direct', 340, -140, [])],
    recommended: 0,
    comfort: 100,
    band: 'easy',
    safety: 'none',
    ...over,
  };
}

export function summary(departureMs: number, totalHours: number, over: Partial<DepartureSummary> = {}): DepartureSummary {
  return {
    departure: new Date(departureMs).toISOString(),
    arrival: new Date(departureMs + totalHours * H).toISOString(),
    totalHours,
    complete: true,
    worstSegment: 3,
    worstSafety: 'caution',
    roughHours: 2.5,
    nightRoughHours: 0,
    warnings: 0,
    legTacks: [],
    ...over,
  };
}
