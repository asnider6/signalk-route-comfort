import { entered, estimated, type Valued } from './provenance';
import { knToMps } from './units';

export type DesignCategory = 'A' | 'B' | 'C' | 'D';

/** ISO 12217-2 design category limits: wind force (Beaufort) and significant wave height (m). */
export const CATEGORY_LIMITS: Readonly<
  Record<DesignCategory, { readonly beaufort: number | null; readonly hsM: number | null }>
> = {
  A: { beaufort: null, hsM: null },
  B: { beaufort: 8, hsM: 4 },
  C: { beaufort: 6, hsM: 2 },
  D: { beaufort: 4, hsM: 0.3 },
} as const;

export interface BoatInput {
  readonly loaM: number;
  readonly lwlM?: number;
  readonly beamM?: number;
  readonly draftM?: number;
  readonly displacementKg?: number;
  readonly designCategory?: DesignCategory;
  readonly rollPeriodS?: number;
  readonly assumedGmM: number;
}

export interface BoatProfile {
  readonly loaM: Valued<number>;
  readonly lwlM: Valued<number>;
  readonly beamM: Valued<number>;
  readonly draftM: Valued<number>;
  readonly displacementKg: Valued<number>;
  readonly designCategory: Valued<DesignCategory>;
  readonly rollPeriodS: Valued<number>;
  /** Capsize screening formula value for the resolved beam and displacement. */
  readonly csf: number;
}

const M_PER_FT = 0.3048;
const LB_PER_KG = 2.20462262;
const KG_PER_LONG_TON = 1016.0469;
const DISPLACEMENT_LENGTH_RATIO = 250;

// Dimension ratios (LWL 0.85, beam 0.33, draft 0.17 of LOA) are typical cruising-monohull ratios,
// pending a citation of a published set of production-yacht data (design spec §7, builder to check).
const LWL_PER_LOA = 0.85;
const BEAM_PER_LOA = 0.33;
const DRAFT_PER_LOA = 0.17;

const TYPICAL = 'typical for a cruising monohull';

/** IMO A.562(14) roll period (s): T = 2·C·B/√GM, C = 0.373 + 0.023·B/d − 0.043·L/100. */
export const imoRollPeriodS = (beamM: number, draftM: number, lwlM: number, gmM: number): number => {
  const c = 0.373 + (0.023 * beamM) / draftM - (0.043 * lwlM) / 100;
  return (2 * c * beamM) / Math.sqrt(gmM);
};

/** Capsize screening formula: beam (ft) ÷ (displacement (lb) ÷ 64)^⅓. */
export const capsizeScreening = (beamM: number, displacementKg: number): number =>
  beamM / M_PER_FT / Math.cbrt((displacementKg * LB_PER_KG) / 64);

/**
 * Surf-riding threshold speed (m/s): 1.8·√L knots ÷ cos(π − μ), for following seas only
 * (μ > 135°), per IMO MSC.1/Circ.1228 §4.2.1. Null otherwise.
 */
export const surfRidingSpeedMps = (lwlM: number, muRad: number): number | null =>
  muRad > (3 * Math.PI) / 4 ? knToMps((1.8 * Math.sqrt(lwlM)) / Math.cos(Math.PI - muRad)) : null;

const requirePositive = (name: string, value: number): number => {
  if (!(value > 0)) throw new RangeError(`${name} must be greater than 0 (got ${value})`);
  return value;
};

const orEstimate = (
  entry: number | undefined,
  estimate: number,
  from: string,
): Valued<number> => (entry === undefined ? estimated(estimate, from) : entered(entry));

export const resolveBoat = (input: BoatInput): BoatProfile => {
  const loaM = requirePositive('loaM', input.loaM);
  const gmM = requirePositive('assumedGmM', input.assumedGmM);

  const lwlM = orEstimate(input.lwlM, LWL_PER_LOA * loaM, `estimated as 0.85 × LOA, ${TYPICAL}`);
  const beamM = orEstimate(input.beamM, BEAM_PER_LOA * loaM, `estimated as 0.33 × LOA, ${TYPICAL}`);
  const draftM = orEstimate(input.draftM, DRAFT_PER_LOA * loaM, `estimated as 0.17 × LOA, ${TYPICAL}`);
  const displacementKg = orEstimate(
    input.displacementKg,
    DISPLACEMENT_LENGTH_RATIO * (lwlM.value / M_PER_FT / 100) ** 3 * KG_PER_LONG_TON,
    `estimated from a displacement/length ratio of ${DISPLACEMENT_LENGTH_RATIO} (moderate cruiser)`,
  );

  const csf = capsizeScreening(beamM.value, displacementKg.value);
  const designCategory: Valued<DesignCategory> =
    input.designCategory === undefined
      ? estimated<DesignCategory>(
          csf <= 2 ? 'B' : 'C',
          'no CE category entered; assumed from the capsize screening rule, which is coarse',
        )
      : entered(input.designCategory);

  const rollPeriodS = orEstimate(
    input.rollPeriodS,
    imoRollPeriodS(beamM.value, draftM.value, lwlM.value, gmM),
    `estimated with IMO A.562 from beam, draft, waterline and an assumed GM of ${gmM} m; yachts vary; time it at the dock`,
  );

  return {
    loaM: entered(loaM),
    lwlM,
    beamM,
    draftM,
    displacementKg,
    designCategory,
    rollPeriodS,
    csf,
  };
};

/** Labels of the profile fields that were estimated, in profile order. */
export const estimatedFields = (b: BoatProfile): readonly string[] =>
  (
    [
      ['waterline length', b.lwlM],
      ['beam', b.beamM],
      ['draft', b.draftM],
      ['displacement', b.displacementKg],
      ['design category', b.designCategory],
      ['roll period', b.rollPeriodS],
    ] as const
  )
    .filter(([, v]) => v.provenance.kind === 'estimated')
    .map(([label]) => label);
