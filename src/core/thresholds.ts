/**
 * Rule thresholds (design §8.3, §15.6, §15.7). All SI. These are untested starting points, meant to be tuned.
 */
import { degToRad, knToMps } from './units';

export interface Thresholds {
  windCautionMps: number;
  windWarningMps: number;
  gustWarningMps: number;
  headCautionHsM: number;
  headCautionSteepness: number;
  headWarningHsM: number;
  beamCautionHsM: number;
  beamWarningHsM: number;
  beamWarningSteepness: number;
  /** Surfing when V·cos(π−μ) ≥ surfSpeedRatio·c. */
  surfSpeedRatio: number;
  surfCautionSteepness: number;
  followingWarningHsM: number;
  followingWarningSteepness: number;
  steepCaution: number;
  steepWarning: number;
  crossSeaMinHsM: number;
  crossSeaMinAngleRad: number;
  seasickMinHz: number;
  seasickMaxHz: number;
  seasickMinHsM: number;
  /** Roll resonance when Te is within ±rollWindow (a fraction) of the target period. */
  rollWindow: number;
  minSystemHsM: number;
  ridingWithWavesEpsilon: number;
}

export type Preset = 'conservative' | 'moderate' | 'bold';

export const MODERATE: Readonly<Thresholds> = Object.freeze({
  windCautionMps: knToMps(25),
  windWarningMps: knToMps(30),
  gustWarningMps: knToMps(35),
  headCautionHsM: 1.5,
  headCautionSteepness: 0.04,
  headWarningHsM: 2.5,
  beamCautionHsM: 2,
  beamWarningHsM: 3,
  beamWarningSteepness: 0.06,
  surfSpeedRatio: 0.6,
  surfCautionSteepness: 0.05,
  followingWarningHsM: 3,
  followingWarningSteepness: 0.06,
  steepCaution: 0.06,
  steepWarning: 0.08,
  crossSeaMinHsM: 1.0,
  crossSeaMinAngleRad: degToRad(60),
  seasickMinHz: 0.1,
  seasickMaxHz: 0.3,
  seasickMinHsM: 1.5,
  rollWindow: 0.2,
  minSystemHsM: 0.3,
  ridingWithWavesEpsilon: 0.1,
});

/** The fields a preset scales (§15.7): wind, gust, Hs and steepness limits. minSystemHsM is a data filter, not a limit. */
export const SCALED_KEYS: readonly (keyof Thresholds)[] = Object.freeze([
  'windCautionMps',
  'windWarningMps',
  'gustWarningMps',
  'headCautionHsM',
  'headCautionSteepness',
  'headWarningHsM',
  'beamCautionHsM',
  'beamWarningHsM',
  'beamWarningSteepness',
  'surfCautionSteepness',
  'followingWarningHsM',
  'followingWarningSteepness',
  'steepCaution',
  'steepWarning',
  'crossSeaMinHsM',
  'seasickMinHsM',
] as const);

const PRESET_FACTOR: Record<Preset, number> = { conservative: 0.75, moderate: 1, bold: 1.25 };

export function resolveThresholds(preset: Preset, overrides: Partial<Thresholds> = {}): Thresholds {
  const factor = PRESET_FACTOR[preset];
  const t: Thresholds = { ...MODERATE };
  for (const key of SCALED_KEYS) t[key] = MODERATE[key] * factor;
  for (const key of Object.keys(overrides) as (keyof Thresholds)[]) {
    if (!(key in MODERATE)) throw new RangeError(`unknown threshold "${key}"`);
    const value = overrides[key];
    if (value === undefined) continue;
    // A NaN or negative limit would silently switch its rule off.
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`threshold ${key} must be a finite number ≥ 0, got ${value}`);
    }
    t[key] = value;
  }
  if (!(t.ridingWithWavesEpsilon > 0) || !Number.isFinite(t.ridingWithWavesEpsilon)) {
    throw new RangeError(`ridingWithWavesEpsilon must be a positive number, got ${t.ridingWithWavesEpsilon}`);
  }
  return t;
}
