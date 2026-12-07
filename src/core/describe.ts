/**
 * The plain-language description of what it is like on board (design §11): point of sail and wind,
 * the seas, the motion, wet decks and night. A pure function of the conditions record and its
 * discomfort ratings. Missing data reads as missing, never as calm. Display units only here.
 */
import type { ConditionsRecord, WaveConditions } from "./conditions";
import { LEVEL_RANK, type DiscomfortSet } from "./discomfort";
import { fmtKn, fmtM, fmtS, sideLabel, waveLabel } from "./format";
import { HEEL_DISPLAY_MAX_RAD, fmtHeel } from "./heel";
import type { SailAtSegment } from "./sailPlan";
import type { Thresholds } from "./thresholds";
import { POINT_OF_SAIL_LABEL } from "./wind";

/**
 * A system this tall is big enough to mention in the motion words. It only chooses words and is
 * not a rating: nothing is flagged or scored from it.
 */
export const MOTION_MIN_HS_M = 1;

type Sentence = (
  r: ConditionsRecord,
  d: DiscomfortSet,
  t: Thresholds,
  sail: SailAtSegment,
) => string | null;

const isHeadOrBow = (w: WaveConditions): boolean =>
  w.angleClass === "head" || w.angleClass === "bow";
const bigEnough = (w: WaveConditions): boolean => w.heightM >= MOTION_MIN_HS_M;

/** Largest first; a tie keeps the record's order (the sort is stable and works on a copy). */
const largestFirst = (
  waves: readonly WaveConditions[],
): readonly WaveConditions[] =>
  [...waves].sort((a, b) => b.heightM - a.heightM);

const capitalise = (s: string): string =>
  s.charAt(0).toUpperCase() + s.slice(1);

/** ", First reef: heeling about 19°" when heel decides the sail; nothing off the wind or motoring. */
const heelPart = (sail: SailAtSegment): string =>
  sail.basis !== "heel" || sail.stepName === null || sail.heelRad === null
    ? ""
    : `, ${sail.stepName}: heeling ${sail.heelRad > HEEL_DISPLAY_MAX_RAD ? "" : "about "}${fmtHeel(sail.heelRad)}`;

const pointAndWind: Sentence = (r, _d, _t, sail) => {
  const motoring = r.mode === "motoring";
  const wind = r.wind;
  if (wind === null) {
    return motoring
      ? "Motoring; no wind forecast here"
      : "No wind forecast here";
  }
  const opening = motoring
    ? "Motoring"
    : `${POINT_OF_SAIL_LABEL[wind.pointOfSail]}${
        r.tack === "port" || r.tack === "starboard" ? ` on ${r.tack}` : ""
      }`;
  const gust =
    wind.gustMps !== null && wind.gustMps > wind.twsMps
      ? ` gusting ${fmtKn(wind.gustMps)}`
      : "";
  const heel = motoring ? "" : heelPart(sail);
  return `${opening} in ${fmtKn(wind.twsMps)}${gust} (Beaufort ${wind.beaufort}), apparent ${fmtKn(wind.awsMps)}${heel}`;
};

const system = (w: WaveConditions): string =>
  `${fmtM(w.heightM)} ${waveLabel(w.kind)} ${sideLabel(w.side, w.angleClass)} ${
    w.encounterPeriodS === null
      ? "riding with the boat"
      : `every ${fmtS(w.encounterPeriodS)}`
  }`;

const seas: Sentence = (r, _d, t) =>
  r.waves !== null
    ? r.waves.length === 0
      ? `Seas under ${fmtM(t.minSystemHsM)}`
      : capitalise(largestFirst(r.waves).map(system).join("; "))
    : r.combinedOnly !== null
      ? `Only a combined ${fmtM(r.combinedOnly.hsM)} sea is known; its direction and period are not`
      : "No wave forecast here";

const motion: Sentence = (r, d) => {
  const waves = r.waves ?? [];
  const largest = largestFirst(waves)[0];
  const entries: readonly (string | null)[] = [
    largest !== undefined && isHeadOrBow(largest) ? "pitching" : null,
    // The word follows the roll rating (review I3): a beam or quarter sea that rates roll none or low is still
    // described in the seas sentence, by size, side and period, but is not called rolling.
    LEVEL_RANK[d.roll.level] >= LEVEL_RANK.moderate ? "rolling" : null,
    waves.some((w) => w.angleClass === "bow" && bigEnough(w)) &&
    waves.some((w) => w.angleClass === "quarter" && bigEnough(w))
      ? "corkscrewing"
      : null,
    LEVEL_RANK[d.slamming.level] >= LEVEL_RANK.moderate ? "slamming" : null,
    waves.some((w) => w.angleClass === "following" && bigEnough(w))
      ? "surging"
      : null,
  ];
  const applying = entries.filter((e): e is string => e !== null);
  return applying.length === 0 ? null : `Motion: ${applying.join(", ")}`;
};

const wet: Sentence = (r, _d, t) =>
  r.wind !== null &&
  r.wind.awsMps >= t.wetAwsMps &&
  (r.waves ?? []).some((w) => isHeadOrBow(w) && w.heightM >= t.wetMinHsM)
    ? "Wet on deck"
    : null;

const night: Sentence = (r) => (r.night ? "At night" : null);

const SENTENCES: readonly Sentence[] = [pointAndWind, seas, motion, wet, night];

/** What it will be like on board, in order: wind, seas, motion, wet, night. */
export function describeOnBoard(
  r: ConditionsRecord,
  d: DiscomfortSet,
  t: Thresholds,
  sail: SailAtSegment,
): string {
  return SENTENCES.map((s) => s(r, d, t, sail))
    .filter((s): s is string => s !== null)
    .map((s) => `${s}. `)
    .join("")
    .trim();
}
