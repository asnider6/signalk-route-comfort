import { describe, expect, it } from 'vitest';
import { MODERATE, resolveThresholds } from '../../src/core/thresholds';
import { degToRad, knToMps, nmToM } from '../../src/core/units';
import { DEFAULT_SETTINGS, overridesToSi, settingsSchema, toAssessConfig, withDefaults } from '../../src/plugin/settings';

const POLAR = 'twa/tws;6;10\n45;4.5;5.8\n90;5.6;6.9\n150;4.9;6.5\n';
/** The defaults plus the one thing a boat must give: its length. */
const WITH_LOA = withDefaults({ boat: { loaM: 11.25 } });

describe('toAssessConfig', () => {
  it('turns the defaults into moderate thresholds and 5 nm segments', () => {
    const { config, warnings } = toAssessConfig(WITH_LOA, null);
    expect(config.thresholds).toEqual(MODERATE);
    // min(5 nm, 5 kn × 60 min) = 5 nm.
    expect(config.segmentMaxLengthM).toBeCloseTo(nmToM(5), 6);
    expect(config.sailing).toMatchObject({ polar: null, fallbackSpeedMps: knToMps(5), minSailSpeedMps: knToMps(3) });
    expect(config.boat.loaM).toEqual({ value: 11.25, provenance: { kind: 'entered' } });
    expect(config.boat.rollPeriodS.provenance.kind).toBe('estimated');
    expect(warnings).toEqual([]);
  });

  it('converts user-unit overrides to SI', () => {
    const s = withDefaults({ boat: { loaM: 11.25 }, tolerance: { preset: 'moderate', overrides: { windWarningKn: 20, crossSeaMinAngleDeg: 45 } } });
    const t = toAssessConfig(s, null).config.thresholds;
    expect(t.windWarningMps).toBeCloseTo(knToMps(20), 9);
    expect(t.crossSeaMinAngleRad).toBeCloseTo(degToRad(45), 9);
    expect(t.headCautionHsM).toBe(MODERATE.headCautionHsM);
  });

  it('applies the preset under the overrides', () => {
    const s = withDefaults({ boat: { loaM: 11.25 }, tolerance: { preset: 'conservative', overrides: { headWarningHsM: 2 } } });
    expect(toAssessConfig(s, null).config.thresholds).toEqual(
      resolveThresholds('conservative', { headWarningHsM: 2 }),
    );
  });

  it('rejects an override it does not know', () => {
    const s = withDefaults({ boat: { loaM: 11.25 }, tolerance: { overrides: { bogusKn: 10 } } });
    expect(() => toAssessConfig(s, null)).toThrow(/unknown threshold "bogusKn"/);
  });

  it('skips retired overrides with a warning naming each, and still uses the rest (Review Focus 1)', () => {
    const s = withDefaults({
      boat: { loaM: 11.25 },
      tolerance: { overrides: { windCautionKn: 20, steepCaution: 0.05, heelHighAwsKn: 22 } },
    });
    const { config, warnings } = toAssessConfig(s, null);
    expect(warnings).toEqual([
      'Threshold override windCautionKn is no longer used and was ignored',
      'Threshold override steepCaution is no longer used and was ignored',
    ]);
    expect(config.thresholds.heelHighAwsMps).toBe(knToMps(22));
  });

  it('converts overrides without throwing on a retired key', () => {
    expect(overridesToSi({ windCautionKn: 20, wetMinHsM: 2 } as never)).toEqual({ wetMinHsM: 2 });
  });

  it('throws the LOA message when no length is set (Review Focus 2)', () => {
    expect(() => toAssessConfig(withDefaults({}), null)).toThrow(/Boat length overall \(LOA\) is not set/);
  });

  it('resolves the boat from the settings, with the assumed GM', () => {
    const s = withDefaults({ boat: { loaM: 11.25, draftM: 1.68, designCategory: 'B', assumedGmM: 0.8 } });
    const { boat } = toAssessConfig(s, null).config;
    expect(boat.draftM).toEqual({ value: 1.68, provenance: { kind: 'entered' } });
    expect(boat.designCategory.value).toBe('B');
    expect(boat.rollPeriodS.provenance).toMatchObject({ kind: 'estimated' });
    expect(JSON.stringify(boat.rollPeriodS.provenance)).toContain('assumed GM of 0.8 m');
  });

  it('parses a polar', () => {
    const { config, warnings } = toAssessConfig(WITH_LOA, POLAR);
    expect(config.sailing.polar?.twaRad).toHaveLength(3);
    expect(warnings).toEqual([]);
  });

  it('falls back to the fixed speed with a warning naming the error when the polar is bad', () => {
    const { config, warnings } = toAssessConfig(WITH_LOA, 'not a polar');
    expect(config.sailing.polar).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Polar file could not be used: .+\. Using the fallback speed of 5 kn\.$/);
  });

  it('passes the roll period through as entered', () => {
    const s = withDefaults({ boat: { loaM: 11.25, rollPeriodS: 4.2 } });
    expect(toAssessConfig(s, null).config.boat.rollPeriodS).toEqual({ value: 4.2, provenance: { kind: 'entered' } });
  });

  it('caps segments by fallback speed × minutes', () => {
    const s = withDefaults({ boat: { loaM: 11.25, fallbackSpeedKn: 4 }, segmentMaxMinutes: 30 });
    expect(toAssessConfig(s, null).config.segmentMaxLengthM).toBeCloseTo(nmToM(2), 6);
  });

  it.each<[string, Record<string, unknown>]>([
    ['boat.fallbackSpeedKn', { boat: { fallbackSpeedKn: 0 } }],
    ['boat.minSailSpeedKn', { boat: { minSailSpeedKn: -1 } }],
    ['boat.rollPeriodS', { boat: { rollPeriodS: 0 } }],
    ['boat.loaM', { boat: { loaM: 0 } }],
    ['boat.lwlM', { boat: { lwlM: -1 } }],
    ['boat.beamM', { boat: { beamM: 0 } }],
    ['boat.draftM', { boat: { draftM: 0 } }],
    ['boat.displacementKg', { boat: { displacementKg: 0 } }],
    ['boat.ballastKg', { boat: { ballastKg: 0 } }],
    ['boat.assumedGmM', { boat: { assumedGmM: 0 } }],
    ['boat.designYear', { boat: { designYear: 1700 } }],
    ['boat.designYear', { boat: { designYear: 2101 } }],
    ['boat.designCategory', { boat: { designCategory: 'E' } }],
    ['boat.keelType', { boat: { keelType: 'keel' } }],
    ['segmentMaxNm', { segmentMaxNm: Number.NaN }],
    ['segmentMaxMinutes', { segmentMaxMinutes: 0 }],
    ['maxPassageHours', { maxPassageHours: 0 }],
    ['cacheMinutes', { cacheMinutes: -5 }],
    ['departureOffsetsHours', { departureOffsetsHours: [0, -6] }],
    ['departureOffsetsHours', { departureOffsetsHours: Array.from({ length: 13 }, (_, i) => i) }],
    ['segmentMaxNm', { segmentMaxNm: 0.05 }],
  ])('rejects a bad %s, naming it (M3 carried note)', (name, raw) => {
    const withBoat = withDefaults({ ...raw, boat: { loaM: 11.25, ...(raw.boat as object | undefined) } });
    expect(() => toAssessConfig(withBoat, null)).toThrow(
      new RegExp(`^Setting ${name.replace('.', '\\.')} `),
    );
    expect(() => toAssessConfig(withBoat, null)).toThrow(RangeError);
  });
});

describe('withDefaults', () => {
  it('fills everything from nothing', () => {
    expect(withDefaults(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(withDefaults({})).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps what was set and fills the rest, nested too', () => {
    const s = withDefaults({ boat: { polarPath: '/polars/boat.csv' }, cacheMinutes: 0, windModel: 'ecmwf_ifs025' });
    expect(s.boat).toEqual({ ...DEFAULT_SETTINGS.boat, polarPath: '/polars/boat.csv' });
    expect(s.cacheMinutes).toBe(0);
    expect(s.windModel).toBe('ecmwf_ifs025');
    expect(s.tolerance).toEqual(DEFAULT_SETTINGS.tolerance);
  });

  it('does not share arrays with the defaults', () => {
    withDefaults({}).departureOffsetsHours.push(99);
    expect(DEFAULT_SETTINGS.departureOffsetsHours).toEqual([0, 6, 12, 24]);
  });
});

describe('settingsSchema', () => {
  /** Collect the defaults the schema declares, in the shape of the settings. */
  function schemaDefaults(node: Record<string, unknown>): unknown {
    if (node.type === 'object' && typeof node.properties === 'object' && node.properties !== null) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node.properties as Record<string, Record<string, unknown>>)) {
        const d = schemaDefaults(v);
        if (d !== undefined) out[k] = d;
      }
      return Object.keys(out).length > 0 ? out : undefined;
    }
    return node.default;
  }

  it('declares the same defaults as the code', () => {
    const declared = schemaDefaults(settingsSchema);
    // Optional settings (no default) are absent from both.
    expect(declared).toEqual(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
  });

  it('puts units in the titles of user-unit settings', () => {
    const text = JSON.stringify(settingsSchema);
    for (const unit of ['(kn)', '(nm)', '(minutes)', '(hours)', '(s)', '(m)', '(kg)', '(°)']) {
      expect(text).toContain(unit);
    }
  });

  it('offers the boat profile fields, an enum for the keel and category, and says Monohull', () => {
    const boat = settingsSchema.properties.boat;
    expect(boat.title).toBe('Monohull');
    expect(boat.properties).toHaveProperty('draftM');
    expect(boat.properties.keelType.enum).toEqual(['fin', 'bulb', 'wing', 'long', 'lifting']);
    expect(boat.properties.designCategory.enum).toEqual(['A', 'B', 'C', 'D']);
    expect(boat.properties.assumedGmM.default).toBe(1);
    expect(settingsSchema.properties.writeFreeboard.title).toBe(
      'Allow drawing an assessed departure on the chart (Freeboard notes and regions)',
    );
  });

  it('offers an override for every threshold', () => {
    const overrides = settingsSchema.properties.tolerance.properties.overrides.properties;
    expect(Object.keys(overrides)).toHaveLength(Object.keys(MODERATE).length);
    expect(overrides).toHaveProperty('windWarningKn');
    expect(overrides).toHaveProperty('crossSeaMinAngleDeg');
    expect(overrides).toHaveProperty('crossSeaMinHsM');
  });
});
