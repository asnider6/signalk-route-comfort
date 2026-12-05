/**
 * Assess a route for several departures: segment → timeline → conditions, hazards and discomfort per
 * option → chosen tack → departure summary and status. No score and no ranking (design 2026-12-03 §12).
 */
import type { BoatProfile } from "./boat";
import { departureStatus, summarizeDeparture, withTimeDifferences, type DepartureStatus, type DepartureSummary } from "./departure";
import { isNight } from "./night";
import { assessOption, chooseOption, type SegmentReport } from "./report";
import { segmentRoute } from "./segment";
import type { Thresholds } from "./thresholds";
import { buildTimeline, type SailingParams, type TimedSegment } from "./timeline";
import type { ConditionsLookup, LatLon } from "./types";

export interface AssessConfig {
  segmentMaxLengthM: number;
  sailing: SailingParams;
  thresholds: Thresholds;
  boat: BoatProfile;
}

export interface RouteAssessment {
  readonly departures: readonly {
    readonly summary: DepartureSummary;
    readonly status: DepartureStatus;
    readonly segments: readonly SegmentReport[];
  }[];
}

const reportSegment = (ts: TimedSegment, config: AssessConfig): SegmentReport => {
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
    return { ...base, twsMps: null, twdRad: null, gustMps: null, options: [], recommended: -1 };
  }
  const night = isNight(segment.mid, (ts.startMs + ts.endMs) / 2);
  const options = ts.options.map((option) =>
    assessOption({ conditions: c, option, mode: ts.mode, boat: config.boat, night }, config.thresholds),
  );
  return { ...base, twsMps: c.twsMps, twdRad: c.twdRad, gustMps: c.gustMps, options, recommended: chooseOption(options) };
};

export function assessRoute(
  points: LatLon[],
  departuresMs: number[],
  config: AssessConfig,
  lookup: ConditionsLookup,
): RouteAssessment {
  const segments = segmentRoute(points, config.segmentMaxLengthM);
  const reports = departuresMs.map((departureMs) => {
    const results = buildTimeline(segments, departureMs, lookup, config.sailing).map((ts) => reportSegment(ts, config));
    return { summary: summarizeDeparture(departureMs, results), segments: results };
  });
  const summaries = withTimeDifferences(reports.map((r) => r.summary));
  return {
    departures: reports.map((r, i) => {
      const summary = summaries[i] ?? r.summary;
      return { summary, status: departureStatus(summary, config.thresholds), segments: r.segments };
    }),
  };
}
