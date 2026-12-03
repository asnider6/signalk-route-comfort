import { describe, expect, it } from 'vitest';
import { MODERATE, resolveThresholds } from '../../src/core/thresholds';
import { degToRad, knToMps, nmToM } from '../../src/core/units';
import { DEFAULT_SETTINGS, settingsSchema, toAssessConfig, withDefaults } from '../../src/plugin/settings';

const POLAR = 'twa/tws;6;10\n45;4.5;5.8\n90;5.6;6.9\n150;4.9;6.5\n';

describe('toAssessConfig', () => {
  it('turns the defaults into moderate thresholds and 5 nm segments', () => {
    const { config, warnings } = toAssessConfig(DEFAULT_SETTINGS, null);
    expect(config.thresholds).toEqual(MODERATE);
    // min(5 nm, 5 kn × 60 min) = 5 nm.
    expect(config.segmentMaxLengthM).toBeCloseTo(nmToM(5), 6);
    expect(config.sailing).toMatchObject({ polar: null, fallbackSpeedMps: knToMps(5), minSailSpeedMps: knToMps(3) });
    expect(config.boat.rollPeriodS).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('converts user-unit overrides to SI', () => {
    const s = withDefaults({ tolerance: { preset: 'moderate', overrides: { windCautionKn: 20, crossSeaMinAngleDeg: 45 } } });
    const t = toAssessConfig(s, null).config.thresholds;
    expect(t.windCautionMps).toBeCloseTo(knToMps(20), 9);
    expect(t.crossSeaMinAngleRad).toBeCloseTo(degToRad(45), 9);
    expect(t.headCautionHsM).toBe(MODERATE.headCautionHsM);
  });

  it('applies the preset under the overrides', () => {
    const s = withDefaults({ tolerance: { preset: 'conservative', overrides: { headWarningHsM: 2 } } });
    expect(toAssessConfig(s, null).config.thresholds).toEqual(
      resolveThresholds('conservative', { headWarningHsM: 2 }),
    );
  });

  it('rejects an override it does not know', () => {
    const s = withDefaults({ tolerance: { overrides: { windCautionMps: 10 } } });
    expect(() => toAssessConfig(s, null)).toThrow(/unknown threshold "windCautionMps"/);
  });

  it('parses a polar', () => {
    const { config, warnings } = toAssessConfig(DEFAULT_SETTINGS, POLAR);
    expect(config.sailing.polar?.twaRad).toHaveLength(3);
    expect(warnings).toEqual([]);
  });

  it('falls back to the fixed speed with a warning naming the error when the polar is bad', () => {
    const { config, warnings } = toAssessConfig(DEFAULT_SETTINGS, 'not a polar');
    expect(config.sailing.polar).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Polar file could not be used: .+\. Using the fallback speed of 5 kn\.$/);
  });

  it('passes the roll period through', () => {
    expect(toAssessConfig(withDefaults({ boat: { rollPeriodS: 4.2 } }), null).config.boat.rollPeriodS).toBe(4.2);
  });

  it('caps segments by fallback speed × minutes', () => {
    const s = withDefaults({ boat: { fallbackSpeedKn: 4 }, segmentMaxMinutes: 30 });
    expect(toAssessConfig(s, null).config.segmentMaxLengthM).toBeCloseTo(nmToM(2), 6);
  });

  it.each<[string, Record<string, unknown>]>([
    ['boat.fallbackSpeedKn', { boat: { fallbackSpeedKn: 0 } }],
    ['boat.minSailSpeedKn', { boat: { minSailSpeedKn: -1 } }],
    ['boat.rollPeriodS', { boat: { rollPeriodS: 0 } }],
    ['segmentMaxNm', { segmentMaxNm: Number.NaN }],
    ['segmentMaxMinutes', { segmentMaxMinutes: 0 }],
    ['maxPassageHours', { maxPassageHours: 0 }],
    ['cacheMinutes', { cacheMinutes: -5 }],
    ['departureOffsetsHours', { departureOffsetsHours: [0, -6] }],
    ['departureOffsetsHours', { departureOffsetsHours: Array.from({ length: 13 }, (_, i) => i) }],
    ['segmentMaxNm', { segmentMaxNm: 0.05 }],
  ])('rejects a bad %s, naming it (M3 carried note)', (name, raw) => {
    expect(() => toAssessConfig(withDefaults(raw), null)).toThrow(new RegExp(`^Setting ${name.replace('.', '\\.')} `));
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

  it('offers an override for every threshold', () => {
    const overrides = settingsSchema.properties.tolerance.properties.overrides.properties;
    expect(Object.keys(overrides)).toHaveLength(Object.keys(MODERATE).length);
    expect(overrides).toHaveProperty('windCautionKn');
    expect(overrides).toHaveProperty('crossSeaMinAngleDeg');
    expect(overrides).toHaveProperty('crossSeaMinHsM');
  });
});
