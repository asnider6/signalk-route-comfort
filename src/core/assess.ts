/** Assess a route for several departures: segment → timeline → rules → scores → summary → ranking. */
import { evaluateOption, evaluateWind } from './rules';
import { comfortBand, comfortScore, recommendTack, safetyLevel, type ScoredOption } from './score';
import { segmentRoute } from './segment';
import {
  compareDepartures,
  summarizeDeparture,
  type DepartureSummary,
  type RankedDeparture,
  type SegmentResult,
} from './summary';
import type { Thresholds } from './thresholds';
import { buildTimeline, type SailingParams, type TimedSegment } from './timeline';
import type { ConditionsLookup, LatLon } from './types';
import { analyzeWave, isValidWaveSystem } from './waves';

export interface AssessConfig {
  segmentMaxLengthM: number;
  sailing: SailingParams;
  thresholds: Thresholds;
  boat: { rollPeriodS: number | null };
}

export interface RouteAssessment {
  departures: { summary: DepartureSummary; segments: SegmentResult[] }[];
  ranking: RankedDeparture[];
}

function scoreSegment(ts: TimedSegment, config: AssessConfig): SegmentResult {
  const { segment, conditions: c } = ts;
  const base = {
    index: segment.index,
    legIndex: segment.legIndex,
    start: segment.start,
    end: segment.end,
    mid: segment.mid,
    distanceM: segment.distanceM,
    startTime: new Date(ts.startMs).toISOString(),
    endTime: new Date(ts.endMs).toISOString(),
    mode: ts.mode,
    notes: ts.notes,
  };
  if (c === undefined || ts.options.length === 0) {
    return {
      ...base,
      twsMps: null,
      twdRad: null,
      gustMps: null,
      windFindings: [],
      options: [],
      recommended: -1,
      comfort: null,
      band: null,
      safety: null,
    };
  }

  const t = config.thresholds;
  const windFindings = evaluateWind(c, t);
  const systems = c.waves === null ? null : c.waves.filter(isValidWaveSystem);
  const options: ScoredOption[] = ts.options.map((option) => {
    const waves =
      systems === null
        ? null
        : systems.map((s) => analyzeWave(s, option.headingRad, option.boatSpeedMps, t.ridingWithWavesEpsilon));
    const findings = evaluateOption(
      waves,
      systems,
      { speedMps: option.boatSpeedMps, rollPeriodS: config.boat.rollPeriodS },
      t,
      c.combinedHsM,
      c.combinedHsSource,
    );
    const comfort = comfortScore(findings);
    return { option, waves, findings, comfort, band: comfortBand(comfort), safety: safetyLevel(findings) };
  });
  const recommended = recommendTack(options);
  const merged = [...windFindings, ...(options[recommended]?.findings ?? [])];
  const comfort = comfortScore(merged);
  return {
    ...base,
    twsMps: c.twsMps,
    twdRad: c.twdRad,
    gustMps: c.gustMps,
    windFindings,
    options,
    recommended,
    comfort,
    band: comfortBand(comfort),
    safety: safetyLevel(merged),
  };
}

export function assessRoute(
  points: LatLon[],
  departuresMs: number[],
  config: AssessConfig,
  lookup: ConditionsLookup,
): RouteAssessment {
  const segments = segmentRoute(points, config.segmentMaxLengthM);
  const departures = departuresMs.map((departureMs) => {
    const results = buildTimeline(segments, departureMs, lookup, config.sailing).map((ts) => scoreSegment(ts, config));
    return { summary: summarizeDeparture(departureMs, results), segments: results };
  });
  return { departures, ranking: compareDepartures(departures.map((d) => d.summary)) };
}
