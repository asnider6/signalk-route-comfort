import { describe, expect, it } from 'vitest';
import { MODERATE, resolveThresholds, type Thresholds } from '../../src/core/thresholds';
import { settingsSchema } from '../../src/plugin/settings';
import { THRESHOLD_NOTES, thresholdDescription } from '../../src/plugin/thresholdNotes';

const KEYS = Object.keys(MODERATE) as (keyof Thresholds)[];

describe('thresholdDescription', () => {
  it('says what a scaled limit means, what each preset sets it to and where it comes from', () => {
    expect(thresholdDescription('heelHighAwsMps')).toBe(
      "Close-hauled or close reaching in apparent wind above this, heel is high and a reef is likely. Presets: conservative 18.75 · moderate 25 · bold 31.25. Judgement: tune it to your boat's stiffness; heeling force grows with the square of the apparent wind. Leave blank to use your preset.",
    );
  });

  it('says a limit the presets leave alone is the same in every preset, and that it is a published limit', () => {
    const text = thresholdDescription('knockdownLoaRatio');
    expect(text).toContain('0.3 in every preset');
    expect(text).toContain('Published limit');
    expect(text.endsWith('Leave blank to use it.')).toBe(true);
  });

  it('shows each preset in user units, rounded to two decimals', () => {
    expect(thresholdDescription('seasickHighPct')).toContain('conservative 22.5 · moderate 30 · bold 37.5');
    expect(thresholdDescription('crossSeaMinAngleRad')).toContain('60 in every preset');
    expect(thresholdDescription('breakingSteepness')).toContain('0.08 in every preset');
  });

  it('calls the breaking steepness derived, not a published limit (review I7)', () => {
    expect(THRESHOLD_NOTES.breakingSteepness.basis).toBe(
      'Derived from the 1:7 breaking limit, applied to the largest likely wave (1.86 × the significant height) over the mean-period wavelength',
    );
  });

  it('is computed from the thresholds: a changed preset value changes the text', () => {
    const changed = thresholdDescription('wetMinHsM', (preset) => resolveThresholds(preset, { wetMinHsM: 1.4 }));
    expect(changed).toContain('moderate 1.4');
    expect(thresholdDescription('wetMinHsM')).toContain('moderate 1 ');
  });

  it('has a note for every threshold, each saying what kind of limit it is', () => {
    expect(Object.keys(THRESHOLD_NOTES).sort()).toEqual([...KEYS].sort());
    for (const key of KEYS) {
      expect(THRESHOLD_NOTES[key].basis).toMatch(
        /^(Judgement|Published limit|Derived from|The prediction is|A data filter|A numerical cut-off)/,
      );
      // The computed part only: the wording itself may say "undefined" (the riding-with-waves note does).
      const computed = thresholdDescription(key)
        .replace(THRESHOLD_NOTES[key].meaning, '')
        .replace(THRESHOLD_NOTES[key].basis, '');
      expect(computed).not.toMatch(/NaN|undefined/);
    }
  });
});

const SCHEMA = settingsSchema([]);

describe('settingsSchema descriptions', () => {
  const tolerance = SCHEMA.properties.tolerance.properties;

  it('gives every override a description that says how to use the preset', () => {
    const overrides = Object.values(tolerance.overrides.properties) as { description: string }[];
    expect(overrides).toHaveLength(KEYS.length);
    for (const o of overrides) expect(o.description).toMatch(/Leave blank to use (your preset|it)\.$/);
  });

  it('says in the preset description that published limits stay the same', () => {
    expect(tolerance.preset.description).toBe(
      'Conservative flags earlier (×0.75), bold later (×1.25). Published safety limits and modelling constants stay the same in every preset; each limit below says which it is.',
    );
  });
});
