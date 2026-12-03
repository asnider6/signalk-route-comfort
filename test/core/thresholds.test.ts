import { describe, expect, it } from 'vitest';
import { MODERATE, resolveThresholds, SCALED_KEYS, type Thresholds } from '../../src/core/thresholds';
import { degToRad, knToMps } from '../../src/core/units';

describe('MODERATE (design §8.3, §15.6)', () => {
  it('uses the §8.3 wind and gust limits in m/s', () => {
    expect(MODERATE.windCautionMps).toBeCloseTo(knToMps(25), 9);
    expect(MODERATE.windWarningMps).toBeCloseTo(knToMps(30), 9);
    expect(MODERATE.gustWarningMps).toBeCloseTo(knToMps(35), 9);
  });

  it('uses the §8.3 sea limits', () => {
    expect(MODERATE).toMatchObject({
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
      seasickMinHz: 0.1,
      seasickMaxHz: 0.3,
      seasickMinHsM: 1.5,
      rollWindow: 0.2,
      minSystemHsM: 0.3,
      ridingWithWavesEpsilon: 0.1,
    });
    expect(MODERATE.crossSeaMinAngleRad).toBeCloseTo(degToRad(60), 12);
  });
});

describe('resolveThresholds', () => {
  it('returns moderate unchanged for the moderate preset', () => {
    expect(resolveThresholds('moderate')).toEqual(MODERATE);
  });

  it('scales Hs limits by 0.75 (conservative) and 1.25 (bold)', () => {
    expect(resolveThresholds('conservative').headWarningHsM).toBeCloseTo(1.875, 12);
    expect(resolveThresholds('bold').headWarningHsM).toBeCloseTo(3.125, 12);
  });

  it('scales wind, gust and steepness limits too', () => {
    const c = resolveThresholds('conservative');
    expect(c.windCautionMps).toBeCloseTo(0.75 * knToMps(25), 9);
    expect(c.gustWarningMps).toBeCloseTo(0.75 * knToMps(35), 9);
    expect(c.steepWarning).toBeCloseTo(0.06, 12);
    expect(c.crossSeaMinHsM).toBeCloseTo(0.75, 12);
  });

  it('keeps angles, the frequency band, the surf ratio, the roll window, minSystemHs and epsilon fixed (§15.7)', () => {
    for (const preset of ['conservative', 'bold'] as const) {
      const t = resolveThresholds(preset);
      expect(t.crossSeaMinAngleRad).toBe(MODERATE.crossSeaMinAngleRad);
      expect(t.seasickMinHz).toBe(MODERATE.seasickMinHz);
      expect(t.seasickMaxHz).toBe(MODERATE.seasickMaxHz);
      expect(t.surfSpeedRatio).toBe(MODERATE.surfSpeedRatio);
      expect(t.rollWindow).toBe(MODERATE.rollWindow);
      expect(t.minSystemHsM).toBe(MODERATE.minSystemHsM);
      expect(t.ridingWithWavesEpsilon).toBe(MODERATE.ridingWithWavesEpsilon);
    }
  });

  it('scales exactly the wind, gust, Hs and steepness fields', () => {
    const scaled = new Set<keyof Thresholds>(SCALED_KEYS);
    const c = resolveThresholds('conservative');
    for (const key of Object.keys(MODERATE) as (keyof Thresholds)[]) {
      const ratio = Math.round((c[key] / MODERATE[key]) * 1e9) / 1e9;
      expect([key, ratio]).toEqual([key, scaled.has(key) ? 0.75 : 1]);
    }
  });

  it('lets an override win over the preset value', () => {
    const t = resolveThresholds('conservative', { headWarningHsM: 4, windCautionMps: 10 });
    expect(t.headWarningHsM).toBe(4);
    expect(t.windCautionMps).toBe(10);
    expect(t.headCautionHsM).toBeCloseTo(1.125, 12);
  });

  it('does not mutate MODERATE', () => {
    resolveThresholds('bold', { steepWarning: 1 });
    expect(MODERATE.steepWarning).toBe(0.08);
    expect(MODERATE.headWarningHsM).toBe(2.5);
  });

  it.each([0, -0.1, NaN, Infinity])('rejects ridingWithWavesEpsilon override %s', (eps) => {
    expect(() => resolveThresholds('moderate', { ridingWithWavesEpsilon: eps })).toThrow(RangeError);
  });

  it.each([NaN, -1, Infinity])('rejects a %s override of any threshold (M4 review)', (v) => {
    expect(() => resolveThresholds('moderate', { windCautionMps: v })).toThrow(RangeError);
    expect(() => resolveThresholds('moderate', { minSystemHsM: v })).toThrow(RangeError);
  });

  it('rejects an unknown threshold name', () => {
    const typo = { windCuationMps: 5 } as unknown as Partial<Thresholds>;
    expect(() => resolveThresholds('moderate', typo)).toThrow(/windCuationMps/);
  });

  it('ignores an override explicitly set to undefined', () => {
    const overrides: Partial<Record<keyof Thresholds, number | undefined>> = { windCautionMps: undefined };
    expect(resolveThresholds('moderate', overrides as Partial<Thresholds>).windCautionMps).toBe(MODERATE.windCautionMps);
  });
});
