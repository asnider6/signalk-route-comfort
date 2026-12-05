/**
 * One segment's assessment: the conditions record, safety hazards, discomfort by kind and the on-board
 * description, per sailed option, plus the choice between tacks (design 2026-12-03 §12).
 */
import { buildConditions, type ConditionsRecord, type RecordInput } from "./conditions";
import { describeOnBoard } from "./describe";
import { DISCOMFORT_KINDS, evaluateDiscomfort, LEVEL_RANK, type DiscomfortSet } from "./discomfort";
import { byHazardOrder, evaluateHazards, SEVERITY_RANK, type Hazard } from "./hazards";
import type { Thresholds } from "./thresholds";
import type { SailedOption, SegmentMode } from "./timeline";
import type { LatLon } from "./types";

/**
 * The record as stored and returned: everything but the boat, which the assessment holds once (`assessment.boat`).
 * A copy per option tripled the stored documents (review I4).
 */
export type StoredConditions = Omit<ConditionsRecord, "boat">;

export interface AssessedOption {
  readonly option: SailedOption;
  readonly conditions: StoredConditions;
  readonly hazards: readonly Hazard[];
  readonly discomfort: DiscomfortSet;
  readonly onBoard: string;
}

export interface SegmentReport {
  readonly index: number;
  readonly legIndex: number;
  readonly start: LatLon;
  readonly end: LatLon;
  readonly mid: LatLon;
  readonly distanceM: number;
  readonly startTime: string;
  readonly endTime: string;
  readonly mode: SegmentMode;
  readonly twsMps: number | null;
  readonly twdRad: number | null;
  readonly gustMps: number | null;
  readonly notes: readonly string[];
  readonly options: readonly AssessedOption[];
  /** Index into options; -1 when there are none (noForecast). */
  readonly recommended: number;
}

export function assessOption(input: RecordInput, t: Thresholds): AssessedOption {
  const record = buildConditions(input, t);
  const discomfort = evaluateDiscomfort(record, t);
  const { boat: _boat, ...conditions } = record;
  return {
    option: input.option,
    conditions,
    hazards: evaluateHazards(record, t),
    discomfort,
    onBoard: describeOnBoard(record, discomfort, t),
  };
}

const worstSeverity = (o: AssessedOption): number =>
  Math.max(0, ...o.hazards.map((h) => SEVERITY_RANK[h.severity]));

const worstDiscomfort = (o: AssessedOption): number =>
  Math.max(0, ...DISCOMFORT_KINDS.map((k) => LEVEL_RANK[o.discomfort[k].level]));

/** Negative when a is the better option. */
const compareOptions = (a: AssessedOption, b: AssessedOption): number =>
  worstSeverity(a) - worstSeverity(b) ||
  a.hazards.length - b.hazards.length ||
  worstDiscomfort(a) - worstDiscomfort(b) ||
  Number(b.option.longerTack) - Number(a.option.longerTack) ||
  Number(b.option.tack === "starboard") - Number(a.option.tack === "starboard");

/**
 * Fewer/less severe hazards (worst severity, then count), then lower worst discomfort (LEVEL_RANK), then the
 * longer tack, then starboard (v1 §15.5: both tacks make the same speed along the leg). -1 for no options.
 */
export function chooseOption(options: readonly AssessedOption[]): number {
  return options.reduce(
    (best, o, i) => (best === -1 || compareOptions(o, options[best] as AssessedOption) < 0 ? i : best),
    -1,
  );
}

/** A hazard on one of a segment's options, tagged with the tack it is on. */
export interface TackHazard extends Hazard {
  readonly tack: SailedOption["tack"];
  /** The worst of this kind is not on the option shown: it is only there, or worse there, on the other tack. */
  readonly otherTackOnly: boolean;
}

/**
 * A segment's hazards across every option, each kind at its worst severity, tagged with its tack (review C1). On a
 * tacking or gybing segment the boat sails both tacks, so a hazard on either one is a hazard of the segment. A tie
 * goes to the option shown (the recommended one unless given), so a single-option segment is unchanged.
 */
export function segmentHazards(s: SegmentReport, shown: number = s.recommended): readonly TackHazard[] {
  const tagged = s.options.flatMap((o, i) =>
    o.hazards.map((h): TackHazard => ({ ...h, tack: o.option.tack, otherTackOnly: i !== shown })),
  );
  const rank = (h: TackHazard): number => SEVERITY_RANK[h.severity] * 2 + Number(!h.otherTackOnly);
  const worstByKind = tagged.reduce<ReadonlyMap<Hazard["kind"], TackHazard>>((acc, h) => {
    const held = acc.get(h.kind);
    return held !== undefined && rank(held) >= rank(h) ? acc : new Map([...acc, [h.kind, h]]);
  }, new Map());
  return [...worstByKind.values()].sort(byHazardOrder);
}

/**
 * How much of a segment's forecast the checks could use: the one gap rule (reviews I1, I2). Every layer (rows, lanes,
 * Freeboard, the departure's unknown hours, completeness, badge and headline) reads it, because a chart or table
 * with no mark over a gap reads as calm.
 * - missing: no forecast for the segment, or nothing known about its discomfort (every kind unknown) and no hazard;
 * - noSeaState: wind but no wave data at all, so only the wind checks ran;
 * - noWaveDirections: wind and a combined sea height with no direction or period, so only wind and height checks ran;
 * - complete: wind and a breakdown of the sea by system.
 */
export type ForecastCoverage = "complete" | "noWaveDirections" | "noSeaState" | "missing";
export type ForecastGap = Exclude<ForecastCoverage, "complete">;

export const FORECAST_GAPS: readonly ForecastGap[] = ["missing", "noSeaState", "noWaveDirections"] as const;

/** The gap for the option shown (the recommended one unless given). */
export const forecastCoverage = (s: SegmentReport, shown: number = s.recommended): ForecastCoverage => {
  const o = s.options[shown];
  if (o === undefined || (o.hazards.length === 0 && DISCOMFORT_KINDS.every((k) => o.discomfort[k].level === "unknown"))) {
    return "missing";
  }
  if (o.conditions.waves !== null) return "complete";
  return o.conditions.combinedOnly === null ? "noSeaState" : "noWaveDirections";
};

export const isForecastGap = (s: SegmentReport, shown: number = s.recommended): boolean =>
  forecastCoverage(s, shown) !== "complete";

/** What each gap is, in a few words, for a row's safety cell, a note or a headline. */
export const GAP_TEXT: Readonly<Record<ForecastGap, string>> = {
  missing: "No forecast",
  noSeaState: "Sea state unknown (wind checks only)",
  noWaveDirections: "Wave directions unknown (wind and height checks only)",
} as const;
