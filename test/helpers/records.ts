import { entered } from "../../src/core/provenance";
import { resolveBoat, type BoatProfile } from "../../src/core/boat";
import { buildConditions, type ConditionsRecord } from "../../src/core/conditions";
import { defaultSailPlanConfig, requiredSail, type SailAtSegment } from "../../src/core/sailPlan";
import { MODERATE, type Thresholds } from "../../src/core/thresholds";
import type { SailedOption } from "../../src/core/timeline";
import type { PointConditions, WaveSystem } from "../../src/core/types";

/** The wind fields of a forecast point. */
export type WindInput = Pick<PointConditions, "twsMps" | "twdRad" | "gustMps">;

/** The PS37 from settings alone: an estimated roll period, an assumed category A. */
export const PS37_PROFILE: BoatProfile = resolveBoat({
  settings: {
    loaM: 11.25,
    lwlM: 8.46,
    beamM: 3.3,
    draftM: 1.68,
    displacementKg: 7257,
    ballastKg: 2812,
    designYear: 1978,
    keelType: "fin",
    designCategory: "A",
  },
  signalK: {},
  model: null,
  assumedGmM: 1,
});

export const PS37_CAT_B: BoatProfile = {
  ...PS37_PROFILE,
  designCategory: entered("B"),
};

export interface RecordOverrides {
  readonly wind?: Partial<WindInput>;
  readonly waves?: readonly WaveSystem[] | null;
  readonly option?: Partial<SailedOption>;
  readonly combinedHsM?: number | null;
  readonly combinedHsSource?: string;
  readonly boat?: BoatProfile;
  readonly night?: boolean;
}

const option = (over: Partial<SailedOption>): SailedOption => ({
  tack: "direct",
  headingRad: 0,
  twaRad: 0,
  boatSpeedMps: 2.5,
  longerTack: true,
  ...over,
});

/** A conditions record for PS37 at heading 0 and 2.5 m/s, with moderate thresholds. */
export const record = (over: RecordOverrides = {}): ConditionsRecord =>
  buildConditions(
    {
      conditions: {
        twsMps: 5,
        twdRad: 0,
        gustMps: null,
        combinedHsM: null,
        waves: over.waves === undefined ? [] : over.waves === null ? null : [...over.waves],
        ...over.wind,
        ...(over.combinedHsM === undefined ? {} : { combinedHsM: over.combinedHsM }),
        ...(over.combinedHsSource === undefined ? {} : { combinedHsSource: over.combinedHsSource }),
      },
      option: option(over.option ?? {}),
      mode: "direct",
      boat: over.boat ?? PS37_PROFILE,
      night: over.night ?? false,
    },
    MODERATE,
  );

/** The sail the default plan requires for a record (no hazards), as assessOption works it out. */
export const sailFor = (r: ConditionsRecord, t: Thresholds = MODERATE): SailAtSegment => requiredSail(r, [], defaultSailPlanConfig(), t);
