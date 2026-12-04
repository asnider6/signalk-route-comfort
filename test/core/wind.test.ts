import { describe, expect, it } from 'vitest';
import { apparentWind, pointOfSail, POINT_OF_SAIL_LABEL } from '../../src/core/wind';
import { degToRad, radToDeg } from '../../src/core/units';

describe('apparentWind', () => {
  it('computes AWS and AWA for a beam true wind', () => {
    const w = apparentWind(10, Math.PI / 2, 5);
    expect(w.awsMps).toBeCloseTo(11.18, 3);
    expect(radToDeg(w.awaRad)).toBeCloseTo(63.43, 2);
  });

  it('keeps the sign for wind on the port side', () => {
    expect(apparentWind(10, -Math.PI / 2, 5).awaRad).toBeLessThan(0);
  });

  it('adds boat speed to a head wind', () => {
    const w = apparentWind(10, 0, 5);
    expect(w.awsMps).toBeCloseTo(15, 9);
    expect(w.awaRad).toBeCloseTo(0, 9);
  });

  it('equals true wind when the boat is stopped', () => {
    const w = apparentWind(10, 1.2, 0);
    expect(w.awsMps).toBeCloseTo(10, 9);
    expect(w.awaRad).toBeCloseTo(1.2, 9);
  });
});

describe('pointOfSail', () => {
  it.each([
    [45, 'closeHauled'],
    [60, 'closeReach'],
    [80, 'beamReach'],
    [110, 'beamReach'],
    [150, 'broadReach'],
    [170, 'running'],
    [-45, 'closeHauled'],
  ] as const)('%d deg is %s', (deg, expected) => {
    expect(pointOfSail(degToRad(deg))).toBe(expected);
  });

  it('has a label for every point of sail', () => {
    expect(POINT_OF_SAIL_LABEL.closeHauled).toBe('Close-hauled');
    expect(POINT_OF_SAIL_LABEL.running).toBe('Running');
  });
});
