import { describe, expect, it } from 'vitest';
import { comfortBand, comfortScore, PENALTY, recommendTack, safetyLevel, type ScoredOption } from '../../src/core/score';
import type { SailedOption } from '../../src/core/timeline';
import type { Category, Finding, Severity } from '../../src/core/types';

const f = (severity: Severity, category: Category = 'comfort'): Finding => ({
  rule: 'steepSea',
  severity,
  category,
  reason: `steepness 0.07 (${severity})`,
});

describe('comfortScore (design §8.4, §15.1)', () => {
  it('uses the §8.4 penalties', () => {
    expect(PENALTY).toEqual({ info: 5, caution: 15, warning: 35 });
  });

  it('[info, caution] → 80, easy', () => {
    const s = comfortScore([f('info'), f('caution')]);
    expect(s).toBe(80);
    expect(comfortBand(s)).toBe('easy');
  });

  it('three cautions → 55, rough', () => {
    const s = comfortScore([f('caution'), f('caution'), f('caution')]);
    expect(s).toBe(55);
    expect(comfortBand(s)).toBe('rough');
  });

  it('three warnings → 0 (floored), severe', () => {
    const s = comfortScore([f('warning'), f('warning'), f('warning')]);
    expect(s).toBe(0);
    expect(comfortBand(s)).toBe('severe');
  });

  it('penalizes safety findings too', () => {
    expect(comfortScore([f('warning', 'safety')])).toBe(65);
  });

  it('does not penalize the no-wave-data note', () => {
    expect(comfortScore([{ rule: 'noWaveData', severity: 'info', category: 'comfort', reason: 'rated on wind only' }])).toBe(
      100,
    );
  });

  it.each([
    [100, 'easy'],
    [80, 'easy'],
    [79, 'moderate'],
    [60, 'moderate'],
    [59, 'rough'],
    [35, 'rough'],
    [34, 'severe'],
    [0, 'severe'],
  ] as const)('band of %i is %s', (score, band) => {
    expect(comfortBand(score)).toBe(band);
  });
});

describe('safetyLevel', () => {
  it('is none with no safety findings', () => {
    expect(safetyLevel([f('warning', 'comfort')])).toBe('none');
  });

  it('is the worst safety severity, ignoring comfort findings', () => {
    expect(safetyLevel([f('warning', 'comfort'), f('caution', 'safety'), f('info', 'safety')])).toBe('caution');
  });
});

describe('recommendTack (design §8.4, §15.5)', () => {
  const opt = (tack: 'port' | 'starboard', longerTack: boolean): SailedOption => ({
    tack,
    headingRad: 0,
    twaRad: tack === 'starboard' ? 0.8 : -0.8,
    boatSpeedMps: 3,
    longerTack,
  });
  const scored = (
    tack: 'port' | 'starboard',
    comfort: number,
    safety: Severity | 'none',
    longerTack = false,
  ): ScoredOption => ({
    option: opt(tack, longerTack),
    waves: [],
    findings: [],
    comfort,
    band: comfortBand(comfort),
    safety,
  });

  it('picks the only option', () => {
    expect(recommendTack([scored('starboard', 50, 'warning')])).toBe(0);
  });

  it('picks the more comfortable tack', () => {
    expect(recommendTack([scored('starboard', 70, 'none', true), scored('port', 85, 'none')])).toBe(1);
  });

  it('does not pick a more comfortable tack with a worse safety level', () => {
    expect(recommendTack([scored('starboard', 70, 'caution'), scored('port', 85, 'warning')])).toBe(0);
  });

  it('picks a safer tack even when it is less comfortable', () => {
    expect(recommendTack([scored('starboard', 90, 'caution'), scored('port', 40, 'none')])).toBe(1);
  });

  it('breaks a comfort and safety tie with the longer tack', () => {
    expect(recommendTack([scored('starboard', 70, 'none'), scored('port', 70, 'none', true)])).toBe(1);
  });

  it('then prefers starboard', () => {
    expect(recommendTack([scored('port', 70, 'none'), scored('starboard', 70, 'none')])).toBe(1);
  });
});
