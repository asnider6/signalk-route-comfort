/**
 * Plugin settings (design §10): what the user sets in the Admin UI, in knots, degrees and nautical miles,
 * and their conversion to the core's SI config. Units are converted here and nowhere else.
 */
import type { AssessConfig } from '../core/assess';
import { parsePolar, type Polar } from '../core/polar';
import { segmentMaxLengthM } from '../core/segment';
import { MODERATE, resolveThresholds, type Preset, type Thresholds } from '../core/thresholds';
import { degToRad, knToMps } from '../core/units';
import { DEFAULT_WIND_MODEL } from '../sources/openMeteo';

const PRESETS: readonly Preset[] = ['conservative', 'moderate', 'bold'];
/** Each departure is a full timeline; a dozen is plenty to compare and keeps a Pi responsive. */
export const MAX_DEPARTURES = 12;
/** Shorter segments than this add work without adding detail: the forecast grid is about 15 nm. */
export const MIN_SEGMENT_NM = 0.1;

/** A threshold key in user units: speeds in knots, angles in degrees; heights, steepness and Hz unchanged. */
type UserKey<K extends string> = K extends `${infer B}Mps` ? `${B}Kn` : K extends `${infer B}Rad` ? `${B}Deg` : K;
export type UserThresholds = { [K in keyof Thresholds as UserKey<K>]: number };

interface ThresholdField {
  key: keyof Thresholds;
  toSi: (v: number) => number;
  fromSi: (v: number) => number;
  title: string;
}

interface Conversion {
  toSi: (v: number) => number;
  fromSi: (v: number) => number;
  unit: string | null;
}
const kn: Conversion = { toSi: knToMps, fromSi: (v) => v / knToMps(1), unit: 'kn' };
const deg: Conversion = { toSi: degToRad, fromSi: (v) => v / degToRad(1), unit: '°' };
const same: Conversion = { toSi: (v) => v, fromSi: (v) => v, unit: null };

/** Titles for the Admin UI; the unit, if any, goes in the title. */
const TITLES: Record<keyof Thresholds, string> = {
  windCautionMps: 'Wind caution',
  windWarningMps: 'Wind warning',
  gustWarningMps: 'Gust warning',
  headCautionHsM: 'Head/bow seas caution height (m)',
  headCautionSteepness: 'Head/bow seas caution steepness',
  headWarningHsM: 'Head/bow seas warning height (m)',
  beamCautionHsM: 'Beam seas caution height (m)',
  beamWarningHsM: 'Beam seas warning height (m)',
  beamWarningSteepness: 'Beam seas warning steepness',
  surfSpeedRatio: 'Surfing when boat speed down-wave reaches this fraction of wave speed',
  surfCautionSteepness: 'Surfing caution steepness',
  followingWarningHsM: 'Following seas warning height (m)',
  followingWarningSteepness: 'Following seas warning steepness',
  steepCaution: 'Steep sea caution steepness',
  steepWarning: 'Steep sea warning steepness',
  crossSeaMinHsM: 'Cross sea: smallest system that counts (m)',
  crossSeaMinAngleRad: 'Cross sea: smallest angle between systems',
  seasickMinHz: 'Seasickness band lower edge (Hz)',
  seasickMaxHz: 'Seasickness band upper edge (Hz)',
  seasickMinHsM: 'Seasickness: smallest height that counts (m)',
  rollWindow: 'Roll resonance window (fraction of the roll period)',
  minSystemHsM: 'Ignore wave systems smaller than (m)',
  ridingWithWavesEpsilon: 'Riding with the waves: speed match tolerance (fraction)',
  knockdownLoaRatio: 'Knockdown risk: wave height as a fraction of boat length',
  breakingSteepness: 'Breaking waves: steepness limit',
  envelopeCautionHsFraction: 'Design envelope caution: fraction of the limit wave height',
  envelopeCautionBeaufortMargin: 'Design envelope caution: Beaufort force steps below the limit',
  seasickMinWavelengthLwlRatio: 'Seasickness: shortest wavelength that counts (boat lengths)',
  seasickLowPct: 'Seasickness low: incidence (%)',
  seasickModeratePct: 'Seasickness moderate: incidence (%)',
  seasickHighPct: 'Seasickness high: incidence (%)',
  slamMinWavelengthLwlRatio: 'Slamming: shortest wavelength (boat lengths)',
  slamMaxWavelengthLwlRatio: 'Slamming: longest wavelength (boat lengths)',
  slamLowRatio: 'Slamming low: ratio',
  slamModerateRatio: 'Slamming moderate: ratio',
  slamHighRatio: 'Slamming high: ratio',
  rollyDownwindHsM: 'Rolly downwind: smallest wave height (m)',
  heelModerateAwsMps: 'Heel moderate: apparent wind',
  heelHighAwsMps: 'Heel high: apparent wind',
  wetAwsMps: 'Wet deck: apparent wind',
  wetMinHsM: 'Wet deck: smallest wave height (m)',
  confusedHighFactor: 'Confused sea high: factor over the limit',
  discomfortBrieflyShare: 'Discomfort "briefly": below this share of the passage',
  discomfortMostShare: 'Discomfort "most of the trip": at least this share of the passage',
};

/** Every threshold, by its user-unit key. */
const THRESHOLD_FIELDS: Record<string, ThresholdField> = Object.fromEntries(
  (Object.keys(MODERATE) as (keyof Thresholds)[]).map((key) => {
    const conv = key.endsWith('Mps') ? kn : key.endsWith('Rad') ? deg : same;
    const unit = conv.unit === null ? '' : ` (${conv.unit})`;
    const userKey = key.replace(/Mps$/, 'Kn').replace(/Rad$/, 'Deg');
    return [userKey, { key, toSi: conv.toSi, fromSi: conv.fromSi, title: `${TITLES[key]}${unit}` }];
  }),
);

export interface PluginSettings {
  boat: {
    loaM?: number;
    lwlM?: number;
    beamM?: number;
    displacementKg?: number;
    /** An ORC/OpenCPN CSV polar; without one the boat sails at fallbackSpeedKn. */
    polarPath?: string;
    fallbackSpeedKn: number;
    minSailSpeedKn: number;
    rollPeriodS?: number;
  };
  tolerance: { preset: Preset; overrides?: Partial<UserThresholds> };
  segmentMaxNm: number;
  segmentMaxMinutes: number;
  departureOffsetsHours: number[];
  maxPassageHours: number;
  cacheMinutes: number;
  /** Open-Meteo forecast model for wind (§15.16). */
  windModel: string;
  writeFreeboard: boolean;
}

export const DEFAULT_SETTINGS: Readonly<PluginSettings> = Object.freeze({
  boat: Object.freeze({ fallbackSpeedKn: 5, minSailSpeedKn: 3 }),
  tolerance: Object.freeze({ preset: 'moderate' }),
  segmentMaxNm: 5,
  segmentMaxMinutes: 60,
  departureOffsetsHours: [0, 6, 12, 24],
  maxPassageHours: 72,
  cacheMinutes: 60,
  windModel: DEFAULT_WIND_MODEL,
  writeFreeboard: false,
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Fill in defaults for whatever the Admin UI didn't save. Values are not checked here: toAssessConfig
 * rejects bad ones by name.
 */
export function withDefaults(raw: unknown): PluginSettings {
  const r = isRecord(raw) ? raw : {};
  const boat = isRecord(r.boat) ? r.boat : {};
  const tolerance = isRecord(r.tolerance) ? r.tolerance : {};
  return {
    ...DEFAULT_SETTINGS,
    ...r,
    boat: { ...DEFAULT_SETTINGS.boat, ...boat },
    tolerance: { ...DEFAULT_SETTINGS.tolerance, ...tolerance },
    departureOffsetsHours: Array.isArray(r.departureOffsetsHours)
      ? [...(r.departureOffsetsHours as number[])]
      : [...DEFAULT_SETTINGS.departureOffsetsHours],
  };
}

function check(name: string, value: unknown, ok: (v: number) => boolean, rule: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || !ok(value)) {
    throw new RangeError(`Setting ${name} must be ${rule}, got ${String(value)}`);
  }
}

/** Reject settings the core can't run with, naming the setting. The schema says the same to the Admin UI. */
export function validateSettings(s: PluginSettings): void {
  const positive = (v: number): boolean => v > 0;
  const nonNegative = (v: number): boolean => v >= 0;
  check('boat.fallbackSpeedKn', s.boat.fallbackSpeedKn, positive, 'greater than 0');
  check('boat.minSailSpeedKn', s.boat.minSailSpeedKn, nonNegative, '0 or more');
  if (s.boat.rollPeriodS !== undefined) check('boat.rollPeriodS', s.boat.rollPeriodS, positive, 'greater than 0');
  check('segmentMaxNm', s.segmentMaxNm, (v) => v >= MIN_SEGMENT_NM, `at least ${MIN_SEGMENT_NM}`);
  check('segmentMaxMinutes', s.segmentMaxMinutes, positive, 'greater than 0');
  check('maxPassageHours', s.maxPassageHours, positive, 'greater than 0');
  check('cacheMinutes', s.cacheMinutes, nonNegative, '0 or more');
  const offsets: unknown = s.departureOffsetsHours;
  if (!Array.isArray(offsets) || offsets.length === 0 || offsets.length > MAX_DEPARTURES) {
    throw new RangeError(
      `Setting departureOffsetsHours must list 1 to ${MAX_DEPARTURES} offsets, got ${JSON.stringify(offsets)}`,
    );
  }
  for (const o of offsets) check('departureOffsetsHours', o, nonNegative, 'a list of hours, each 0 or more');
  if (!PRESETS.includes(s.tolerance.preset)) {
    throw new RangeError(`Setting tolerance.preset must be one of ${PRESETS.join(', ')}, got ${s.tolerance.preset}`);
  }
}

/** Convert user-unit overrides to SI threshold overrides. They come from saved JSON, so anything may be there. */
export function overridesToSi(overrides: Partial<UserThresholds> = {}): Partial<Thresholds> {
  const out: Partial<Thresholds> = {};
  const raw: Record<string, unknown> = overrides;
  for (const [userKey, value] of Object.entries(raw)) {
    const field = THRESHOLD_FIELDS[userKey];
    if (field === undefined) throw new RangeError(`unknown threshold "${userKey}"`);
    if (value === undefined || value === null) continue;
    // Non-numbers become NaN and are rejected by resolveThresholds, by name.
    out[field.key] = typeof value === 'number' ? field.toSi(value) : Number.NaN;
  }
  return out;
}

export function toAssessConfig(
  s: PluginSettings,
  polarText: string | null,
): { config: AssessConfig; warnings: string[] } {
  validateSettings(s);
  const warnings: string[] = [];
  let polar: Polar | null = null;
  if (polarText !== null) {
    try {
      polar = parsePolar(polarText);
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).replace(/\.$/, '');
      warnings.push(`Polar file could not be used: ${why}. Using the fallback speed of ${s.boat.fallbackSpeedKn} kn.`);
    }
  }
  const config: AssessConfig = {
    segmentMaxLengthM: segmentMaxLengthM(s.segmentMaxNm, s.boat.fallbackSpeedKn, s.segmentMaxMinutes),
    sailing: {
      polar,
      fallbackSpeedMps: knToMps(s.boat.fallbackSpeedKn),
      minSailSpeedMps: knToMps(s.boat.minSailSpeedKn),
    },
    thresholds: resolveThresholds(s.tolerance.preset, overridesToSi(s.tolerance.overrides)),
    boat: { rollPeriodS: s.boat.rollPeriodS ?? null },
  };
  return { config, warnings };
}

// ---- JSON Schema for the Admin UI ------------------------------------------------------------------------

const num = (title: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'number',
  title,
  ...extra,
});

const overrideProperties = Object.fromEntries(
  Object.entries(THRESHOLD_FIELDS).map(([userKey, f]) => {
    const moderate = Math.round(f.fromSi(MODERATE[f.key]) * 1000) / 1000;
    return [userKey, num(f.title, { minimum: 0, description: `Moderate preset: ${moderate}. Leave blank to use the preset.` })];
  }),
);

export const settingsSchema = {
  type: 'object',
  title: 'Route Comfort',
  description:
    'Advisory only. Thresholds are provisional rules of thumb, not tested limits: tune them against your own passages.',
  properties: {
    boat: {
      type: 'object',
      title: 'Boat',
      properties: {
        loaM: num('Length overall (m)', { exclusiveMinimum: 0 }),
        lwlM: num('Waterline length (m)', { exclusiveMinimum: 0 }),
        beamM: num('Beam (m)', { exclusiveMinimum: 0 }),
        displacementKg: num('Displacement (kg)', { exclusiveMinimum: 0 }),
        polarPath: {
          type: 'string',
          title: 'Polar file path',
          description: 'ORC/OpenCPN CSV polar (TWS in kn across, TWA in ° down). Without one, the fallback speed is used.',
        },
        fallbackSpeedKn: num('Fallback speed (kn)', {
          default: DEFAULT_SETTINGS.boat.fallbackSpeedKn,
          exclusiveMinimum: 0,
          description: 'Used without a polar, and when motoring.',
        }),
        minSailSpeedKn: num('Minimum sailing speed (kn)', {
          default: DEFAULT_SETTINGS.boat.minSailSpeedKn,
          minimum: 0,
          description: 'Below this speed made good, motoring at the fallback speed is assumed.',
        }),
        rollPeriodS: num('Natural roll period (s)', {
          exclusiveMinimum: 0,
          description: 'Optional. Enables the roll resonance warnings.',
        }),
      },
    },
    tolerance: {
      type: 'object',
      title: 'Tolerance',
      properties: {
        preset: {
          type: 'string',
          title: 'Preset',
          enum: [...PRESETS],
          default: DEFAULT_SETTINGS.tolerance.preset,
          description: 'Conservative flags earlier (×0.75), bold later (×1.25).',
        },
        overrides: {
          type: 'object',
          title: 'Threshold overrides',
          properties: overrideProperties,
        },
      },
    },
    segmentMaxNm: num('Longest segment (nm)', { default: DEFAULT_SETTINGS.segmentMaxNm, minimum: MIN_SEGMENT_NM }),
    segmentMaxMinutes: num('Longest segment at the fallback speed (minutes)', {
      default: DEFAULT_SETTINGS.segmentMaxMinutes,
      exclusiveMinimum: 0,
    }),
    departureOffsetsHours: {
      type: 'array',
      title: 'Departures to compare (hours from now)',
      items: { type: 'number', minimum: 0 },
      minItems: 1,
      maxItems: MAX_DEPARTURES,
      default: [...DEFAULT_SETTINGS.departureOffsetsHours],
    },
    maxPassageHours: num('Longest passage (hours)', { default: DEFAULT_SETTINGS.maxPassageHours, exclusiveMinimum: 0 }),
    cacheMinutes: num('Keep forecasts for (minutes)', { default: DEFAULT_SETTINGS.cacheMinutes, minimum: 0 }),
    windModel: {
      type: 'string',
      title: 'Wind forecast model (Open-Meteo)',
      default: DEFAULT_SETTINGS.windModel,
      description: 'An Open-Meteo forecast model name. The default blends HRRR and GFS.',
    },
    writeFreeboard: {
      type: 'boolean',
      title: 'Show flagged segments in Freeboard (regions and notes)',
      default: DEFAULT_SETTINGS.writeFreeboard,
    },
  },
};
