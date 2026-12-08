/**
 * The sail step each segment option needs: the first step whose heel stays
 * within the skipper's tolerance when sailing to windward, or the true-wind reef points downwind.
 * Pure: reads the conditions record and the plan; thresholds come in as an argument.
 */
import type { ConditionsRecord } from "./conditions";
import { fmtKn, fmtKnVs } from "./format";
import { calibrate, fmtHeel, HEEL_DISPLAY_MAX_RAD, heelPhrase, heelRad, type HeelCalibration } from "./heel";
import type { HazardKind } from "./hazards";
import type { Thresholds } from "./thresholds";
import { degToRad, knToMps, radToDeg } from "./units";
import { apparentWind, type PointOfSail } from "./wind";

export interface SailStep {
  readonly name: string;
  /** Sail area as a fraction of full sail. */
  readonly areaFraction: number;
}

export interface SailPlanConfig {
  readonly calibration: HeelCalibration;
  readonly steps: readonly SailStep[];
  /** True wind at which step i+1 is needed downwind; one value per step after full sail. */
  readonly downwindReefTwsMps: readonly number[];
  readonly minHoldHours: number;
  readonly duskLeadHours: number;
  readonly holdReefsUntilDaylight: boolean;
}

const FULL_SAIL: SailStep = { name: "Full sail", areaFraction: 1 };

export const DEFAULT_SAIL_STEPS: readonly SailStep[] = [
  FULL_SAIL,
  { name: "First reef", areaFraction: 0.85 },
  { name: "Second reef", areaFraction: 0.72 },
  { name: "Second reef, headsail reduced", areaFraction: 0.55 },
] as const;

/** The third value is judgement: published downwind reef points stop at about 32 kn. */
export const DEFAULT_DOWNWIND_REEF_TWS_KN: readonly number[] = [
  25, 32, 38,
] as const;

export const defaultSailPlanConfig = (): SailPlanConfig => ({
  calibration: calibrate(knToMps(18), degToRad(20), "default"),
  steps: DEFAULT_SAIL_STEPS,
  downwindReefTwsMps: DEFAULT_DOWNWIND_REEF_TWS_KN.map(knToMps),
  minHoldHours: 2,
  duskLeadHours: 4,
  holdReefsUntilDaylight: true,
});

export type SailBasis = "heel" | "downwind" | "motoring" | "unknown";

export interface SailAtSegment {
  readonly step: number | null;
  readonly stepName: string | null;
  readonly heelRad: number | null;
  readonly gustHeelRad: number | null;
  readonly gustAwsMps: number | null;
  readonly basis: SailBasis;
  readonly reason: string;
}

/** Heel, not a run, decides the sail: up to a beam reach. */
export const isHeelSailing = (pos: PointOfSail): boolean =>
  pos === "closeHauled" || pos === "closeReach" || pos === "beamReach";

/** The step at an index, clamped to the plan; an empty plan reads as full sail. */
const stepAt = (p: SailPlanConfig, i: number): SailStep =>
  p.steps[Math.min(Math.max(i, 0), p.steps.length - 1)] ?? FULL_SAIL;

const deg = (rad: number): string => `${Math.round(radToDeg(rad))}°`;

const noSail = (basis: SailBasis, reason: string): SailAtSegment => ({
  step: null,
  stepName: null,
  heelRad: null,
  gustHeelRad: null,
  gustAwsMps: null,
  basis,
  reason,
});

interface HeelFigures {
  readonly meanAwsMps: number;
  /** Null with no gust forecast, or a gust no stronger than the mean wind. */
  readonly gustAwsMps: number | null;
  readonly gustForecast: boolean;
}

const heelFigures = (r: ConditionsRecord): HeelFigures | null => {
  const wind = r.wind;
  if (wind === null) return null;
  const gust = wind.gustMps;
  return {
    meanAwsMps: wind.awsMps,
    gustForecast: gust !== null,
    gustAwsMps:
      gust !== null && gust > wind.twsMps
        ? apparentWind(gust, wind.twaRad, r.boatSpeedMps).awsMps
        : null,
  };
};

const atStep = (
  step: number,
  f: HeelFigures,
  p: SailPlanConfig,
): { heel: number; gustHeel: number | null } => {
  const area = stepAt(p, step).areaFraction;
  return {
    heel: heelRad(p.calibration, area, f.meanAwsMps),
    gustHeel:
      f.gustAwsMps === null ? null : heelRad(p.calibration, area, f.gustAwsMps),
  };
};

const heelReason = (
  step: number,
  f: HeelFigures,
  p: SailPlanConfig,
  prefix: string,
  meanFitStep: number | null,
): { heel: number; gustHeel: number | null; reason: string } => {
  const { heel, gustHeel } = atStep(step, f, p);
  const gust =
    gustHeel === null || f.gustAwsMps === null
      ? f.gustForecast
        ? "; no gust above the mean wind"
        : "; no gust forecast"
      : ` (${gustHeel > HEEL_DISPLAY_MAX_RAD ? "" : "up to "}${fmtHeel(gustHeel)} in gusts of ${fmtKn(f.gustAwsMps)})`;
  const head =
    prefix === ""
      ? `Heeling ${heelPhrase(heel)} with the ${stepAt(p, step).name} in ${fmtKn(f.meanAwsMps)} apparent`
      : prefix;
  const deepened =
    meanFitStep === null || meanFitStep === step || f.gustAwsMps === null
      ? ""
      : `; gusts of ${fmtKn(f.gustAwsMps)} apparent would heel the ${stepAt(p, meanFitStep).name} ${heelPhrase(heelRad(p.calibration, stepAt(p, meanFitStep).areaFraction, f.gustAwsMps))}, so one step deeper`;
  const reason = `${head}${gust}${deepened}; ${p.calibration.label}`;
  return { heel, gustHeel, reason };
};

const heelResult = (
  step: number,
  f: HeelFigures,
  p: SailPlanConfig,
  prefix = "",
  meanFitStep: number | null = null,
): SailAtSegment => {
  const { heel, gustHeel, reason } = heelReason(
    step,
    f,
    p,
    prefix,
    meanFitStep,
  );
  return {
    step,
    stepName: stepAt(p, step).name,
    heelRad: heel,
    gustHeelRad: gustHeel,
    gustAwsMps: gustHeel === null ? null : f.gustAwsMps,
    basis: "heel",
    reason,
  };
};

const requiredHeelStep = (
  f: HeelFigures,
  p: SailPlanConfig,
  t: Thresholds,
): {
  readonly step: number;
  readonly fits: boolean;
  readonly meanFit: number | null;
} => {
  const last = p.steps.length - 1;
  const meanFit = p.steps.findIndex(
    (_, i) => atStep(i, f, p).heel <= t.heelToleranceRad,
  );
  if (meanFit === -1) return { step: last, fits: false, meanFit: null };
  const gustHeel = atStep(meanFit, f, p).gustHeel;
  const gustTooMuch =
    gustHeel !== null && gustHeel > t.heelToleranceRad + t.gustMarginRad;
  return {
    step: gustTooMuch ? Math.min(meanFit + 1, last) : meanFit,
    fits: true,
    meanFit,
  };
};

/** The heel at a given step in this record's wind, as when a smoothed plan carries that step. */
export const carriedSail = (
  r: ConditionsRecord,
  step: number,
  p: SailPlanConfig,
): SailAtSegment => {
  const f = heelFigures(r);
  return f === null
    ? noSail("unknown", "No wind forecast here")
    : heelResult(step, f, p);
};

const downwindSail = (
  r: ConditionsRecord,
  hazardKinds: readonly HazardKind[],
  p: SailPlanConfig,
  twsMps: number,
): SailAtSegment => {
  const byWind = p.downwindReefTwsMps.reduce(
    (deepest, limit, i) => (twsMps >= limit ? i + 1 : deepest),
    0,
  );
  const broaching = hazardKinds.includes("broaching");
  const meanStep = Math.min(
    broaching ? Math.max(byWind, 1) : byWind,
    p.steps.length - 1,
  );
  // Gusts are checked against the same reef points (judgement, like the other downwind numbers): the gust sets the
  // step if it is deeper than the mean wind's, and the reason names the reef point it reached.
  const gustMps = r.wind?.gustMps ?? null;
  const gustAboveMean = gustMps !== null && gustMps > twsMps;
  const gustStep = gustAboveMean
    ? p.downwindReefTwsMps.filter((limit) => gustMps >= limit).length
    : 0;
  const step = Math.min(Math.max(meanStep, gustStep), p.steps.length - 1);
  const gustDeepens = step > meanStep;
  const limit = meanStep === 0 ? null : (p.downwindReefTwsMps[meanStep - 1] ?? null);
  const firstLimit = p.downwindReefTwsMps[0];
  const raisedByBroaching = broaching && byWind < 1;
  // Broaching is a wave hazard: without a wave breakdown it could not be checked, so the step rests on wind alone.
  const unchecked = r.waves === null ? "; no wave forecast, so broaching not checked" : "";
  const byWindReason = raisedByBroaching
    ? `Running in ${fmtKn(twsMps)} true with a broaching risk: at least the ${stepAt(p, 1).name} (judgement)`
    : limit === null
      ? `Running in ${firstLimit === undefined ? fmtKn(twsMps) : fmtKnVs(twsMps, firstLimit)} true${firstLimit === undefined ? "" : `, below the ${fmtKn(firstLimit)} downwind reef point`} (judgement)`
      : `Running in ${fmtKnVs(twsMps, limit)} true, above the ${fmtKn(limit)} downwind reef point (judgement)`;
  const nextLimit = p.downwindReefTwsMps[meanStep];
  const reached = p.downwindReefTwsMps[step - 1];
  const gustReason = !gustAboveMean
    ? gustMps === null
      ? "; no gust forecast"
      : "; no gust above the mean wind"
    : gustDeepens && reached !== undefined
      ? `; gusts of ${fmtKnVs(gustMps, reached)} true reach the ${fmtKn(reached)} reef point, so the ${stepAt(p, step).name}`
      : nextLimit === undefined
        ? `; gusts of ${fmtKn(gustMps)} true, already at the deepest step`
        : `; gusts of ${fmtKnVs(gustMps, nextLimit)} true stay below the ${fmtKn(nextLimit)} reef point`;
  const reason = `${byWindReason}${gustReason}${unchecked}`;
  return {
    step,
    stepName: stepAt(p, step).name,
    heelRad: null,
    gustHeelRad: null,
    gustAwsMps: null,
    basis: "downwind",
    reason,
  };
};

/** The least sail reduction that keeps heel within tolerance (or the downwind reef point), per option. */
export const requiredSail = (
  r: ConditionsRecord,
  hazardKinds: readonly HazardKind[],
  p: SailPlanConfig,
  t: Thresholds,
): SailAtSegment => {
  if (r.mode === "motoring") return noSail("motoring", "Motoring: no sails up");
  const wind = r.wind;
  if (wind === null) return noSail("unknown", "No wind forecast here");
  if (!isHeelSailing(wind.pointOfSail))
    return downwindSail(r, hazardKinds, p, wind.twsMps);
  const f = heelFigures(r);
  if (f === null) return noSail("unknown", "No wind forecast here");
  const { step, fits, meanFit } = requiredHeelStep(f, p, t);
  return fits
    ? heelResult(step, f, p, "", meanFit)
    : heelResult(
        step,
        f,
        p,
        `Even the ${stepAt(p, step).name} heels ${heelPhrase(atStep(step, f, p).heel, t.heelToleranceRad)} in ${fmtKn(f.meanAwsMps)} apparent, above your ${deg(t.heelToleranceRad)} tolerance`,
      );
};
