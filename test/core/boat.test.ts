import { describe, expect, it } from 'vitest';
import {
  capsizeScreening,
  estimatedFields,
  imoRollPeriodS,
  resolveBoat,
  surfRidingSpeedMps,
  type BoatInput,
} from '../../src/core/boat';
import { degToRad } from '../../src/core/units';

const PS37: BoatInput = {
  loaM: 11.25,
  lwlM: 8.46,
  beamM: 3.3,
  draftM: 1.68,
  displacementKg: 7257,
  designCategory: 'A',
  assumedGmM: 1,
};

describe('boat formulas', () => {
  it('computes the IMO roll period', () => {
    expect(imoRollPeriodS(3.3, 1.68, 8.46, 1)).toBeCloseTo(2.736, 3);
  });

  it('computes the capsize screening formula', () => {
    expect(capsizeScreening(3.3, 7257)).toBeCloseTo(1.719, 3);
  });

  it('computes surf-riding speed, only for following seas', () => {
    const astern = surfRidingSpeedMps(8.46, Math.PI);
    expect(astern).toBeCloseTo(2.6934, 4);
    expect(surfRidingSpeedMps(8.46, degToRad(120))).toBeNull();
    expect(surfRidingSpeedMps(8.46, degToRad(150))).toBeCloseTo(
      (astern as number) / Math.cos(degToRad(30)),
      6,
    );
  });
});

describe('resolveBoat', () => {
  it('keeps entered values and estimates only the roll period', () => {
    const b = resolveBoat(PS37);
    expect(b.loaM.provenance.kind).toBe('entered');
    expect(b.lwlM.provenance.kind).toBe('entered');
    expect(b.beamM.provenance.kind).toBe('entered');
    expect(b.draftM.provenance.kind).toBe('entered');
    expect(b.displacementKg.provenance.kind).toBe('entered');
    expect(b.designCategory.provenance.kind).toBe('entered');
    expect(b.rollPeriodS.value).toBeCloseTo(2.736, 3);
    const p = b.rollPeriodS.provenance;
    expect(p.kind).toBe('estimated');
    const from = p.kind === 'estimated' ? p.from : '';
    expect(from).toContain('IMO A.562');
    expect(from).toContain('assumed GM of 1 m');
    expect(from).toContain('time it at the dock');
    expect(estimatedFields(b)).toEqual(['roll period']);
  });

  it('estimates everything from LOA alone', () => {
    const b = resolveBoat({ loaM: 11.25, assumedGmM: 1 });
    expect(b.lwlM.value).toBeCloseTo(9.5625, 4);
    expect(b.beamM.value).toBeCloseTo(3.7125, 4);
    expect(b.draftM.value).toBeCloseTo(1.9125, 4);
    expect(b.displacementKg.value).toBeCloseTo(7843.7, 1);
    expect(b.csf).toBeCloseTo(1.884, 3);
    expect(b.designCategory.value).toBe('B');
    const cat = b.designCategory.provenance;
    const catFrom = cat.kind === 'estimated' ? cat.from : '';
    expect(catFrom).toContain('capsize screening');
    expect(catFrom).toContain('coarse');
    expect(b.rollPeriodS.value).toBeCloseTo(3.07, 3);
    const lwl = b.lwlM.provenance;
    const lwlFrom = lwl.kind === 'estimated' ? lwl.from : '';
    expect(lwlFrom).toContain('0.85 × LOA');
    expect(lwlFrom).toContain('typical for a cruising monohull');
    expect(estimatedFields(b)).toEqual([
      'waterline length',
      'beam',
      'draft',
      'displacement',
      'design category',
      'roll period',
    ]);
  });

  it('assumes category C when the screening value is above 2', () => {
    const { designCategory: _omitted, ...noCategory } = PS37;
    const b = resolveBoat({ ...noCategory, beamM: 4.5 });
    expect(b.designCategory.value).toBe('C');
  });

  it('rejects non-positive LOA and GM', () => {
    expect(() => resolveBoat({ loaM: 0, assumedGmM: 1 })).toThrow(/loaM/);
    expect(() => resolveBoat({ loaM: 11, assumedGmM: 0 })).toThrow(/assumedGmM/);
    expect(() => resolveBoat({ loaM: 0, assumedGmM: 1 })).toThrow(RangeError);
  });
});
