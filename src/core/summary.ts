/** Per-departure summary and departure ranking (design §8.4, §15.9). */
import SunCalc from 'suncalc';
import type { ComfortBand, SafetyLevel, ScoredOption } from './score';
import type { SegmentMode } from './timeline';
import type { Finding, LatLon } from './types';
import { degToRad } from './units';

const HOUR_MS = 3600_000;
/** Sunrise/sunset altitude: the sun's upper limb on the horizon, with refraction. */
const SUNSET_ALTITUDE_RAD = degToRad(-0.833);
const SAFETY_RANK: Record<SafetyLevel, number> = { none: 0, info: 1, caution: 2, warning: 3 };

/** Night is between sunset and sunrise at this position. */
export function isNight(pos: LatLon, timeMs: number): boolean {
  return SunCalc.getPosition(new Date(timeMs), pos.lat, pos.lon).altitude < SUNSET_ALTITUDE_RAD;
}

export interface SegmentResult {
  index: number;
  legIndex: number;
  start: LatLon;
  end: LatLon;
  mid: LatLon;
  distanceM: number;
  startTime: string;
  endTime: string;
  mode: SegmentMode;
  twsMps: number | null;
  twdRad: number | null;
  gustMps: number | null;
  notes: string[];
  windFindings: Finding[];
  options: ScoredOption[];
  /** Index into options; -1 when there are none (noForecast). */
  recommended: number;
  /** The recommended option's values merged with the wind findings; null when unscored (noForecast). */
  comfort: number | null;
  band: ComfortBand | null;
  safety: SafetyLevel | null;
}

export interface LegTack {
  legIndex: number;
  tack: 'port' | 'starboard';
  /** Both tacks are recommended somewhere on this leg. */
  mixed: boolean;
}

export interface DepartureSummary {
  departure: string;
  arrival: string;
  totalHours: number;
  /** false when any segment is past the forecast (§15.9). */
  complete: boolean;
  worstSegment: number | null;
  worstSafety: SafetyLevel;
  roughHours: number;
  nightRoughHours: number;
  warnings: number;
  legTacks: LegTack[];
}

const hoursOf = (s: SegmentResult): number => (Date.parse(s.endTime) - Date.parse(s.startTime)) / HOUR_MS;

/** The findings behind a segment's score: the wind's plus the recommended option's. */
export function segmentFindings(s: SegmentResult): Finding[] {
  return [...s.windFindings, ...(s.options[s.recommended]?.findings ?? [])];
}

function legTacks(segments: readonly SegmentResult[]): LegTack[] {
  const byLeg = new Map<number, { port: number; starboard: number }>();
  for (const s of segments) {
    if (s.mode !== 'tacking' && s.mode !== 'gybing') continue;
    const tack = s.options[s.recommended]?.option.tack;
    if (tack !== 'port' && tack !== 'starboard') continue;
    const d = byLeg.get(s.legIndex) ?? { port: 0, starboard: 0 };
    d[tack] += s.distanceM;
    byLeg.set(s.legIndex, d);
  }
  return [...byLeg.entries()]
    .sort(([a], [b]) => a - b)
    .map(([legIndex, d]) => ({
      legIndex,
      tack: d.port > d.starboard ? 'port' : 'starboard',
      mixed: d.port > 0 && d.starboard > 0,
    }));
}

export function summarizeDeparture(departureMs: number, segments: readonly SegmentResult[]): DepartureSummary {
  const last = segments[segments.length - 1];
  const arrivalMs = last === undefined ? departureMs : Date.parse(last.endTime);
  let worstSegment: number | null = null;
  let worstSafety: SafetyLevel = 'none';
  let worstComfort = Infinity;
  let roughHours = 0;
  let nightRoughHours = 0;
  let warnings = 0;

  for (const s of segments) {
    warnings += segmentFindings(s).filter((f) => f.severity === 'warning').length;
    if (s.comfort === null || s.safety === null) continue;
    // Worst segment: safety first, then comfort, as in the ranking.
    const rank = SAFETY_RANK[s.safety];
    if (rank > SAFETY_RANK[worstSafety] || (rank === SAFETY_RANK[worstSafety] && s.comfort < worstComfort)) {
      worstSegment = s.index;
      worstSafety = s.safety;
      worstComfort = s.comfort;
    }
    if (s.band === 'rough' || s.band === 'severe') {
      const hours = hoursOf(s);
      roughHours += hours;
      const midMs = (Date.parse(s.startTime) + Date.parse(s.endTime)) / 2;
      if (isNight(s.mid, midMs)) nightRoughHours += hours;
    }
  }

  return {
    departure: new Date(departureMs).toISOString(),
    arrival: new Date(arrivalMs).toISOString(),
    totalHours: (arrivalMs - departureMs) / HOUR_MS,
    complete: segments.every((s) => s.mode !== 'noForecast'),
    worstSegment,
    worstSafety,
    roughHours,
    nightRoughHours,
    warnings,
    legTacks: legTacks(segments),
  };
}

export interface RankedDeparture {
  departure: string;
  rank: number;
  /** Hours longer than the fastest complete departure; null for an incomplete one, whose time is partly a guess. */
  timeCostHours: number | null;
}

/**
 * Negative when a is the better departure. Complete before incomplete (§15.9: an unknown is never good),
 * then the worst safety level, then hours rough or severe (to the half hour, §15.18), then total time (§8.4).
 */
/** §15.18: differences below half an hour are below forecast precision. */
const roundRough = (hours: number): number => Math.round(hours * 2) / 2;

function compareSummaries(a: DepartureSummary, b: DepartureSummary): number {
  return (
    Number(b.complete) - Number(a.complete) ||
    SAFETY_RANK[a.worstSafety] - SAFETY_RANK[b.worstSafety] ||
    roundRough(a.roughHours) - roundRough(b.roughHours) ||
    a.totalHours - b.totalHours
  );
}

export function compareDepartures(summaries: readonly DepartureSummary[]): RankedDeparture[] {
  const fastest = Math.min(...summaries.filter((s) => s.complete).map((s) => s.totalHours));
  return [...summaries].sort(compareSummaries).map((s, i) => ({
    departure: s.departure,
    rank: i + 1,
    timeCostHours: s.complete ? s.totalHours - fastest : null,
  }));
}
