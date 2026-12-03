import { describe, expect, it } from 'vitest';
import { fmtDeg, fmtKn, fmtM, fmtS, fmtSteep, sideLabel, waveLabel } from '../../src/core/format';
import { degToRad, knToMps } from '../../src/core/units';

describe('format', () => {
  it('formats numbers for reasons', () => {
    expect(fmtKn(knToMps(25.4))).toBe('25 kn');
    expect(fmtM(2.4)).toBe('2.4 m');
    expect(fmtM(2)).toBe('2 m');
    expect(fmtS(6)).toBe('6 s');
    expect(fmtS(4.46)).toBe('4.5 s');
    expect(fmtSteep(0.04271)).toBe('0.043');
  });

  it('formats directions as whole degrees in 0–359', () => {
    expect(fmtDeg(degToRad(270))).toBe('270°');
    expect(fmtDeg(degToRad(-10))).toBe('350°');
    expect(fmtDeg(degToRad(359.8))).toBe('0°');
  });

  it('names wave systems', () => {
    expect(waveLabel('windSea')).toBe('wind sea');
    expect(waveLabel('tertiarySwell')).toBe('tertiary swell');
  });

  it('says where the waves meet the boat', () => {
    expect(sideLabel('starboard', 'beam')).toBe('on the starboard beam');
    expect(sideLabel('port', 'bow')).toBe('on the port bow');
    expect(sideLabel('starboard', 'quarter')).toBe('on the starboard quarter');
    expect(sideLabel('ahead', 'head')).toBe('ahead');
    expect(sideLabel('port', 'head')).toBe('ahead');
    expect(sideLabel('astern', 'following')).toBe('astern');
    expect(sideLabel('starboard', 'following')).toBe('astern');
  });
});
