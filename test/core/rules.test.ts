import { afterAll, describe, expect, it } from 'vitest';
import { evaluateOption, evaluateWind } from '../../src/core/rules';
import { MODERATE } from '../../src/core/thresholds';
import type { Finding, PointConditions, RuleId, WaveKind, WaveSystem } from '../../src/core/types';
import { degToRad, knToMps } from '../../src/core/units';
import { analyzeWave, celerityMps, type WaveAnalysis } from '../../src/core/waves';

const t = MODERATE;
const seen: Finding[] = [];

const sys = (kind: WaveKind, heightM: number, periodS: number, fromDeg: number): WaveSystem => ({
  kind,
  heightM,
  periodS,
  fromRad: degToRad(fromDeg),
});

/** Evaluate systems for a boat heading due north (0°) at speedMps. */
function option(systems: WaveSystem[], speedMps = 3, rollPeriodS: number | null = null): Finding[] {
  const waves = systems.map((s) => analyzeWave(s, 0, speedMps, t.ridingWithWavesEpsilon));
  const out = evaluateOption(waves, systems, { speedMps, rollPeriodS }, t);
  seen.push(...out);
  return out;
}

function wind(c: Partial<PointConditions>): Finding[] {
  const out = evaluateWind({ twsMps: null, twdRad: null, gustMps: null, combinedHsM: null, waves: null, ...c }, t);
  seen.push(...out);
  return out;
}

const byRule = (fs: Finding[], rule: RuleId): Finding[] => fs.filter((f) => f.rule === rule);
const one = (fs: Finding[], rule: RuleId): Finding | undefined => {
  const hits = byRule(fs, rule);
  expect(hits).toHaveLength(1);
  return hits[0];
};

describe('head and bow seas', () => {
  it('warns (safety) above 2.5 m', () => {
    expect(one(option([sys('primarySwell', 2.6, 8, 0)]), 'headSeas')).toMatchObject({
      severity: 'warning',
      category: 'safety',
    });
  });

  it('cautions (comfort) at 1.8 m / 5 s, steepness 0.046', () => {
    expect(one(option([sys('windSea', 1.8, 5, 0)]), 'headSeas')).toMatchObject({
      severity: 'caution',
      category: 'comfort',
    });
  });

  it('is quiet for a long 1.8 m / 9 s head swell', () => {
    expect(byRule(option([sys('primarySwell', 1.8, 9, 0)]), 'headSeas')).toEqual([]);
  });

  it('applies to bow seas too', () => {
    expect(one(option([sys('primarySwell', 2.6, 8, 60)]), 'headSeas')?.severity).toBe('warning');
  });
});

describe('beam seas', () => {
  it('cautions (comfort) with the design example reason', () => {
    expect(one(option([sys('primarySwell', 2.4, 6, 90)]), 'beamSeas')).toEqual({
      rule: 'beamSeas',
      severity: 'caution',
      category: 'comfort',
      reason: '2.4 m primary swell at 6 s on the starboard beam (steepness 0.043)',
      wave: 'primarySwell',
    });
  });

  it('warns (safety) above 3 m', () => {
    expect(one(option([sys('primarySwell', 3.2, 8, 270)]), 'beamSeas')).toMatchObject({
      severity: 'warning',
      category: 'safety',
    });
  });
});

describe('steep sea', () => {
  it('keeps one finding per rule, at the worse severity', () => {
    const fs = option([sys('windSea', 0.9, 3, 90), sys('primarySwell', 1.2, 3, 270)]);
    expect(one(fs, 'steepSea')).toMatchObject({ severity: 'warning', category: 'safety', wave: 'primarySwell' });
  });

  it('names the steeper system when both are at the same severity', () => {
    const fs = option([sys('windSea', 0.9, 3, 90), sys('primarySwell', 1.0, 3, 270)]);
    const f = one(fs, 'steepSea');
    expect(f).toMatchObject({ severity: 'caution', category: 'comfort', wave: 'primarySwell' });
    expect(f?.reason).toContain('0.071');
  });
});

describe('quarter and following seas', () => {
  const sea = sys('windSea', 2, 4, 180);

  it('does not flag surfing at 3 m/s (0.6·c ≈ 3.7 m/s)', () => {
    expect(byRule(option([sea], 3), 'followingSeas')).toEqual([]);
  });

  it('cautions (safety) on surfing at 4 m/s', () => {
    expect(one(option([sea], 4), 'followingSeas')).toMatchObject({ severity: 'caution', category: 'safety' });
  });

  it('warns when riding with the waves', () => {
    const f = one(option([sys('windSea', 1, 3, 180)], celerityMps(3)), 'followingSeas');
    expect(f).toMatchObject({ severity: 'warning', category: 'safety' });
    expect(f?.reason).toContain('riding with the waves: surfing risk');
  });

  it('does not warn when riding with a gentle sea (design §15.17)', () => {
    // 0.35 m at 3 s: steepness 0.025, below surfCautionSteepness.
    expect(byRule(option([sys('windSea', 0.35, 3, 180)], 0.92 * celerityMps(3)), 'followingSeas')).toEqual([]);
  });

  it('warns on big steep following seas', () => {
    expect(one(option([sys('primarySwell', 3.5, 6, 180)], 1), 'followingSeas')?.severity).toBe('warning');
  });
});

describe('cross sea', () => {
  it('cautions (comfort) for 1.2 m from 270° and 1.1 m from 200°', () => {
    const f = one(option([sys('primarySwell', 1.2, 10, 270), sys('windSea', 1.1, 10, 200)]), 'crossSea');
    expect(f).toMatchObject({ severity: 'caution', category: 'comfort' });
  });

  it('is quiet when they are only 40° apart', () => {
    expect(byRule(option([sys('primarySwell', 1.2, 10, 270), sys('windSea', 1.1, 10, 230)]), 'crossSea')).toEqual([]);
  });

  it('ignores a system below crossSeaMinHs', () => {
    expect(byRule(option([sys('primarySwell', 1.2, 10, 270), sys('windSea', 0.9, 10, 180)]), 'crossSea')).toEqual([]);
  });

  it('counts systems exactly 60° apart across north', () => {
    expect(byRule(option([sys('primarySwell', 1.2, 10, 330), sys('windSea', 1.1, 10, 30)]), 'crossSea')).toHaveLength(1);
  });
});

describe('seasickness', () => {
  it('flags info (comfort) at Te 5 s (0.2 Hz) and 1.6 m', () => {
    expect(one(option([sys('windSea', 1.6, 5, 90)]), 'seasickness')).toMatchObject({
      severity: 'info',
      category: 'comfort',
    });
  });

  it('is quiet at 1.4 m', () => {
    expect(byRule(option([sys('windSea', 1.4, 5, 90)]), 'seasickness')).toEqual([]);
  });
});

describe('roll resonance', () => {
  it('warns on synchronous roll: Tr 4 s, beam Te 4.5 s', () => {
    const f = one(option([sys('windSea', 1, 4.5, 90)], 3, 4), 'rollResonance');
    expect(f).toMatchObject({ severity: 'warning', category: 'safety' });
    expect(f?.reason).toMatch(/\(extrapolated from IMO MSC\.1\/Circ\.1228\)$/);
  });

  it('warns on parametric roll: Tr 4 s, head-sea Te ≈ 2 s', () => {
    // T 3 s from ahead at half the wave speed: Te = 3 / 1.5 = 2 s = Tr/2.
    const f = one(option([sys('windSea', 0.5, 3, 0)], celerityMps(3) / 2, 4), 'rollResonance');
    expect(f?.reason).toMatch(/parametric/i);
  });

  it('never fires without a roll period', () => {
    expect(byRule(option([sys('windSea', 1, 4.5, 90)], 3, null), 'rollResonance')).toEqual([]);
  });

  it('does not fire for synchronous periods with head seas', () => {
    expect(byRule(option([sys('windSea', 1, 4, 0)], 0, 4), 'rollResonance')).toEqual([]);
  });
});

describe('ignored systems', () => {
  it('ignores systems below minSystemHs', () => {
    expect(option([sys('windSea', 0.2, 2, 0)])).toEqual([]);
  });

  it('ignores invalid systems (zero period)', () => {
    expect(option([sys('windSea', 2, 0, 0)])).toEqual([]);
  });
});

describe('no wave data (Review Focus 2)', () => {
  it('gives one info finding that says the segment is rated on wind only', () => {
    const fs = evaluateOption(null, null, { speedMps: 3, rollPeriodS: 4 }, t);
    expect(fs).toHaveLength(1);
    expect(fs[0]).toMatchObject({ rule: 'noWaveData', severity: 'info', category: 'comfort' });
    expect(fs[0]?.reason).toContain('rated on wind only');
  });
});

describe('combined wave height without a breakdown (design §15.19)', () => {
  const boat = { speedMps: 3, rollPeriodS: null };

  it('notes a combined height when no wave system is usable', () => {
    const bad = [{ kind: 'swell', heightM: 2, periodS: NaN, fromRad: 0 } as unknown as WaveSystem];
    const cases: [WaveAnalysis[] | null, WaveSystem[] | null][] = [
      [[], []],
      [null, null],
      [null, bad],
    ];
    for (const [waves, all] of cases) {
      const fs = evaluateOption(waves, all, boat, t, 1.2);
      seen.push(...fs);
      expect(fs.map((f) => f.rule)).toEqual(['noWaveData']);
      expect(fs[0]?.reason).toContain('1.2 m combined sea');
    }
  });

  it('names where the combined height came from (design §15.20)', () => {
    const fs = evaluateOption(null, null, boat, t, 0.9, 'ECMWF WAM');
    seen.push(...fs);
    expect(fs[0]?.reason).toBe('0.9 m combined sea (ECMWF WAM) with no breakdown by wave system: wave rules not applied');
  });

  it('cautions on a combined sea above the smallest wave-height caution threshold (design §15.23)', () => {
    const fs = evaluateOption(null, null, boat, t, 1.8, 'ECMWF WAM');
    seen.push(...fs);
    expect(fs).toHaveLength(1);
    expect(fs[0]).toMatchObject({ rule: 'combinedSea', severity: 'caution', category: 'safety' });
    expect(fs[0]?.reason).toBe(
      '1.8 m combined sea (ECMWF WAM), direction and period unknown: could be head or beam seas; wave rules not applied',
    );
  });

  it('warns on a combined sea above the smallest wave-height warning threshold, so it never reads as easy', () => {
    const fs = evaluateOption([], [], boat, t, 4);
    seen.push(...fs);
    expect(fs[0]).toMatchObject({ rule: 'combinedSea', severity: 'warning', category: 'safety' });
    expect(fs[0]?.reason).toContain('4 m combined sea, direction and period unknown');
  });

  it('stays quiet when the systems are just small', () => {
    expect(option([sys('windSea', 0.1, 2, 0)])).toEqual([]);
  });
});

describe('evaluateWind', () => {
  it('cautions (safety) at 27 kn', () => {
    const f = one(wind({ twsMps: knToMps(27) }), 'wind');
    expect(f).toMatchObject({ severity: 'caution', category: 'safety' });
    expect(f?.reason).toContain('27.0 kn');
  });

  it('shows enough precision that a reason never contradicts its threshold (M4 review)', () => {
    expect(one(wind({ twsMps: knToMps(25.4) }), 'wind')?.reason).toBe('Wind 25.4 kn (caution above 25.0 kn)');
  });

  it('warns at 31 kn', () => {
    expect(one(wind({ twsMps: knToMps(31) }), 'wind')?.severity).toBe('warning');
  });

  it('warns on 36 kn gusts', () => {
    expect(one(wind({ twsMps: knToMps(20), gustMps: knToMps(36) }), 'gust')).toMatchObject({
      severity: 'warning',
      category: 'safety',
    });
  });

  it('is quiet in 20 kn', () => {
    expect(wind({ twsMps: knToMps(20), gustMps: knToMps(28) })).toEqual([]);
  });

  it('gives nothing when there is no wind data', () => {
    expect(wind({})).toEqual([]);
  });
});

afterAll(() => {
  // Every flag needs a reason with the actual numbers.
  expect(seen.length).toBeGreaterThan(10);
  for (const f of seen) {
    expect(f.reason, f.rule).toMatch(/\d/);
  }
});
