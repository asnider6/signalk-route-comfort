/**
 * Rule thresholds. All SI. These are untested starting points, meant to be tuned.
 */
import { degToRad, knToMps } from "./units";

export interface Thresholds {
  windWarningMps: number;
  gustWarningMps: number;
  headCautionHsM: number;
  headWarningHsM: number;
  beamCautionHsM: number;
  beamWarningHsM: number;
  /** Surfing when V·cos(π−μ) ≥ surfSpeedRatio·c. */
  surfSpeedRatio: number;
  surfCautionSteepness: number;
  followingWarningHsM: number;
  crossSeaMinHsM: number;
  crossSeaMinAngleRad: number;
  /** Roll resonance when Te is within ±rollWindow (a fraction) of the target period. */
  rollWindow: number;
  /** Moderate rolling when Te is within this multiple of rollWindow (it is high within rollWindow itself). */
  rollModerateWindowFactor: number;
  /** How far an estimated roll period may be from the boat's real one, as a fraction (0.25 is ±25%). Widens the roll windows. */
  rollEstimateUncertainty: number;
  minSystemHsM: number;
  /** A system this tall is big enough to mention in the motion words. Only chooses words; nothing is rated from it. */
  motionMinHsM: number;
  ridingWithWavesEpsilon: number;
  /** Knockdown when Hs reaches this fraction of LOA (published limit). */
  knockdownLoaRatio: number;
  /** Significant steepness (Hs / wavelength) from which a sea counts as breaking (judgement; real seas reach about 0.02-0.06). */
  breakingSteepness: number;
  /** Envelope caution starts at this fraction of the design-envelope Hs. */
  envelopeCautionHsFraction: number;
  /** Envelope caution starts this many Beaufort force steps below the limit. */
  envelopeCautionBeaufortMargin: number;
  /** Seasickness counts only for wavelengths at least this many LWL. */
  seasickMinWavelengthLwlRatio: number;
  /** ISO 2631-1 seasickness incidence (%) at which discomfort is low, moderate, high. */
  seasickLowPct: number;
  seasickModeratePct: number;
  seasickHighPct: number;
  /** Slamming needs a wavelength between these multiples of LWL. */
  slamMinWavelengthLwlRatio: number;
  slamMaxWavelengthLwlRatio: number;
  /** Slamming discomfort levels, as ratios of the slam measure. */
  slamLowRatio: number;
  slamModerateRatio: number;
  slamHighRatio: number;
  /** Downwind rolly when Hs is at least this. */
  rollyDownwindHsM: number;
  /** A beam sea this high rolls the boat even away from its roll period (moderate rolling). */
  beamSwellRollHsM: number;
  /** Heel the skipper will carry: the sail plan reefs to stay within it. */
  heelToleranceRad: number;
  /** Heel above this is moderate discomfort. */
  heelModerateRad: number;
  /** A reef is chosen so the gust heel stays within the tolerance plus this margin. */
  gustMarginRad: number;
  /** Wet deck when apparent wind is at least this and Hs at least wetMinHsM. */
  wetAwsMps: number;
  wetMinHsM: number;
  /** Confused sea is high when the cross-sea measure exceeds the limit by this factor. */
  confusedHighFactor: number;
  /** A discomfort kind is "briefly" below this share of the passage at moderate or worse. */
  discomfortBrieflyShare: number;
  /** ... and "most of the trip" at or above this share. */
  discomfortMostShare: number;
}

export type Preset = "conservative" | "moderate" | "bold";

export const MODERATE: Readonly<Thresholds> = Object.freeze({
  windWarningMps: knToMps(30),
  gustWarningMps: knToMps(35),
  headCautionHsM: 1.5,
  headWarningHsM: 2.5,
  beamCautionHsM: 2,
  beamWarningHsM: 3,
  surfSpeedRatio: 0.6,
  surfCautionSteepness: 0.05,
  followingWarningHsM: 3,
  crossSeaMinHsM: 1.0,
  crossSeaMinAngleRad: degToRad(60),
  rollWindow: 0.2,
  rollModerateWindowFactor: 2,
  rollEstimateUncertainty: 0.25,
  minSystemHsM: 0.3,
  motionMinHsM: 1,
  ridingWithWavesEpsilon: 0.1,
  knockdownLoaRatio: 0.3,
  breakingSteepness: 0.04,
  envelopeCautionHsFraction: 0.75,
  envelopeCautionBeaufortMargin: 1,
  seasickMinWavelengthLwlRatio: 2,
  seasickLowPct: 2,
  seasickModeratePct: 10,
  seasickHighPct: 30,
  slamMinWavelengthLwlRatio: 0.5,
  slamMaxWavelengthLwlRatio: 2,
  slamLowRatio: 0.5,
  slamModerateRatio: 0.75,
  slamHighRatio: 1,
  rollyDownwindHsM: 2,
  beamSwellRollHsM: 2,
  heelToleranceRad: degToRad(20),
  heelModerateRad: degToRad(15),
  gustMarginRad: degToRad(5),
  wetAwsMps: knToMps(15),
  wetMinHsM: 1,
  confusedHighFactor: 1.5,
  discomfortBrieflyShare: 0.2,
  discomfortMostShare: 0.6,
});

/**
 * Threshold names the v1 rules used and the conditions-on-board rules do not.
 * An override with one of these names is no longer accepted; the settings layer can say so.
 */
export const RETIRED_THRESHOLDS: readonly string[] = Object.freeze([
  "windCautionMps",
  "headCautionSteepness",
  "beamWarningSteepness",
  "followingWarningSteepness",
  "steepCaution",
  "steepWarning",
  "seasickMinHz",
  "seasickMaxHz",
  "seasickMinHsM",
  // Heel now comes from the sail plan's heel model.
  "heelModerateAwsMps",
  "heelHighAwsMps",
]);

/**
 * The fields a preset scales: the limits that say how much wind, sea, motion, heel or spray the crew will accept
 * (wind and gust, wave heights, surfing steepness, seasickness and slamming levels, rolly-downwind and wet-deck
 * sizes, heel tolerance). The rest stay the same in every preset, because scaling them would not mean "more or less
 * tolerant": the published knockdown limit, the breaking steepness (a fixed judgement), modelling constants and data filters (minimum system
 * height, motion word size, riding-with-waves tolerance, roll windows), angles and ratios that describe geometry or
 * the physics of the boat, and the wording shares for "briefly" and "most of the trip".
 */
export const SCALED_KEYS: readonly (keyof Thresholds)[] = Object.freeze([
  "windWarningMps",
  "gustWarningMps",
  "headCautionHsM",
  "headWarningHsM",
  "beamCautionHsM",
  "beamWarningHsM",
  "surfCautionSteepness",
  "followingWarningHsM",
  "crossSeaMinHsM",
  "seasickLowPct",
  "seasickModeratePct",
  "seasickHighPct",
  "slamLowRatio",
  "slamModerateRatio",
  "slamHighRatio",
  "rollyDownwindHsM",
  "beamSwellRollHsM",
  "heelToleranceRad",
  "wetAwsMps",
  "wetMinHsM",
] as const);

/** The roll resonance windows, as fractions of the roll period: high within `high`, moderate within `moderate`. */
export interface RollWindows {
  readonly high: number;
  readonly moderate: number;
}

/**
 * The roll windows for a boat. When the roll period is only estimated, each window widens by the estimate's
 * uncertainty, added as an independent error (root-sum-square), so resonance at the boat's real period is not missed
 * without flagging every beam sea.
 */
export const rollWindows = (t: Thresholds, estimated: boolean): RollWindows => {
  const widen = (w: number): number => (estimated ? Math.hypot(w, t.rollEstimateUncertainty) : w);
  return { high: widen(t.rollWindow), moderate: widen(t.rollModerateWindowFactor * t.rollWindow) };
};

const PRESET_FACTOR: Record<Preset, number> = { conservative: 0.75, moderate: 1, bold: 1.25 };

/** The limits that are percentages of a crew. */
const PERCENT_KEYS = ["seasickLowPct", "seasickModeratePct", "seasickHighPct"] as const;

export function resolveThresholds(preset: Preset, overrides: Partial<Thresholds> = {}): Thresholds {
  const factor = PRESET_FACTOR[preset];
  const scaled = Object.fromEntries(SCALED_KEYS.map((key) => [key, MODERATE[key] * factor]));
  const entries = (Object.entries(overrides) as readonly (readonly [string, number | undefined])[]).flatMap(([key, value]) => {
    if (!(key in MODERATE)) throw new RangeError(`unknown threshold "${key}"`);
    if (value === undefined) return [];
    // A NaN or negative limit would silently switch its rule off.
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`threshold ${key} must be a finite number ≥ 0, got ${value}`);
    }
    return [[key, value] as const];
  });
  const t: Thresholds = { ...MODERATE, ...scaled, ...Object.fromEntries(entries) };
  // Seasickness incidence is a share of a crew and is capped at 100, so a limit above that could never be reached.
  const overPct = PERCENT_KEYS.find((key) => t[key] > 100);
  if (overPct !== undefined) throw new RangeError(`threshold ${overPct} is a percentage and must be at most 100, got ${t[overPct]}`);
  if (!(t.ridingWithWavesEpsilon > 0) || !Number.isFinite(t.ridingWithWavesEpsilon)) {
    throw new RangeError(`ridingWithWavesEpsilon must be a positive number, got ${t.ridingWithWavesEpsilon}`);
  }
  return t;
}
