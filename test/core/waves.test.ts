import { describe, expect, it } from 'vitest';
import {
  analyzeWave,
  angleClass,
  celerityMps,
  encounterPeriod,
  relativeWaveAngle,
  steepness,
  wavelengthM,
} from '../../src/core/waves';
import { degToRad, knToMps } from '../../src/core/units';

const EPS = 0.1;

describe('deep-water wave quantities', () => {
  it('computes celerity c = gT/2π', () => {
    expect(celerityMps(8)).toBeCloseTo(12.486, 3);
  });

  it('computes wavelength L = gT²/2π', () => {
    expect(wavelengthM(8)).toBeCloseTo(99.89, 2);
  });

  it('computes steepness Hs/L, matching the spec example (2.4 m at 6 s → 0.043)', () => {
    expect(steepness(2.4, 6)).toBeCloseTo(0.0427, 4);
  });
});

describe('encounterPeriod', () => {
  it('§12 worked example: an 8 s sea at 6 kn heading into it gives Te ≈ 6.4 s', () => {
    expect(encounterPeriod(8, knToMps(6), 0, EPS).periodS).toBeCloseTo(6.4, 1);
  });

  it('§12 worked example: an 8 s sea at 6 kn running with it gives Te ≈ 10.6 s', () => {
    expect(encounterPeriod(8, knToMps(6), Math.PI, EPS).periodS).toBeCloseTo(10.6, 1);
  });

  it('leaves the period unchanged on the beam', () => {
    expect(encounterPeriod(8, 3, Math.PI / 2, EPS).periodS).toBeCloseTo(8, 9);
  });

  it('marks riding with the waves when boat speed matches following waves', () => {
    expect(encounterPeriod(3, celerityMps(3), Math.PI, EPS)).toEqual({ periodS: null, ridingWithWaves: true });
  });

  it('marks riding with the waves inside the epsilon band', () => {
    expect(encounterPeriod(3, 0.92 * celerityMps(3), Math.PI, EPS).ridingWithWaves).toBe(true);
  });

  it('does not mark riding with the waves at half wave speed', () => {
    const r = encounterPeriod(3, 0.5 * celerityMps(3), Math.PI, EPS);
    expect(r.ridingWithWaves).toBe(false);
    expect(r.periodS).toBeCloseTo(6, 9);
  });

  it('gives a positive period when the boat overtakes following waves', () => {
    const r = encounterPeriod(2, 4, Math.PI, EPS);
    expect(r.periodS).not.toBeNull();
    expect(r.periodS).toBeGreaterThan(0);
  });
});

describe('relativeWaveAngle', () => {
  it('is 0 and ahead for waves from dead ahead', () => {
    expect(relativeWaveAngle(0, 0)).toEqual({ muRad: 0, side: 'ahead' });
  });

  it('is π and astern for waves from dead astern', () => {
    const r = relativeWaveAngle(Math.PI, 0);
    expect(r.muRad).toBeCloseTo(Math.PI, 12);
    expect(r.side).toBe('astern');
  });

  it('measures across north: heading 350°, waves from 10° → 20° on the starboard side', () => {
    const r = relativeWaveAngle(degToRad(10), degToRad(350));
    expect(r.muRad).toBeCloseTo(degToRad(20), 12);
    expect(r.side).toBe('starboard');
  });

  it('heading east with waves from the north puts them on the port side', () => {
    const r = relativeWaveAngle(0, degToRad(90));
    expect(r.muRad).toBeCloseTo(degToRad(90), 12);
    expect(r.side).toBe('port');
  });
});

describe('angleClass', () => {
  it.each([
    [0, 'head'],
    [44.9, 'head'],
    [45, 'bow'],
    [69.9, 'bow'],
    [70, 'beam'],
    [110, 'beam'],
    [110.1, 'quarter'],
    [160, 'quarter'],
    [160.1, 'following'],
    [180, 'following'],
  ] as const)('%f° is %s', (deg, cls) => {
    expect(angleClass(degToRad(deg))).toBe(cls);
  });
});

describe('analyzeWave', () => {
  it('describes a 2.4 m / 6 s swell on the starboard beam', () => {
    const a = analyzeWave({ kind: 'primarySwell', heightM: 2.4, periodS: 6, fromRad: degToRad(90) }, 0, 3, EPS);
    expect(a.kind).toBe('primarySwell');
    expect(a.side).toBe('starboard');
    expect(a.angleClass).toBe('beam');
    expect(a.steepness).toBeCloseTo(0.0427, 4);
    expect(a.celerityMps).toBeCloseTo(celerityMps(6), 12);
    expect(a.wavelengthM).toBeCloseTo(wavelengthM(6), 12);
    expect(a.ridingWithWaves).toBe(false);
    expect(a.encounterPeriodS).not.toBeNull();
    expect(a.encounterFreqHz).toBeCloseTo(1 / (a.encounterPeriodS ?? NaN), 12);
  });

  it('has no encounter frequency when riding with the waves', () => {
    const a = analyzeWave({ kind: 'windSea', heightM: 1, periodS: 3, fromRad: Math.PI }, 0, celerityMps(3), EPS);
    expect(a.ridingWithWaves).toBe(true);
    expect(a.encounterPeriodS).toBeNull();
    expect(a.encounterFreqHz).toBeNull();
  });
});
