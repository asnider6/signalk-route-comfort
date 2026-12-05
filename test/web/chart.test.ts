import { describe, expect, it } from 'vitest';
import { DISCOMFORT_KINDS } from '../../src/core/discomfort';
import { discomfortLanes } from '../../web/chart';
import { hazard } from '../helpers/reports';
import { calm, rated, run, T0 } from '../helpers/web';

const lane = (lanes: ReturnType<typeof discomfortLanes>['lanes'], kind: string) => lanes.find((l) => l.kind === kind);

describe('discomfortLanes', () => {
  it('makes one lane per kind, in kind order, labelled', () => {
    const { lanes } = discomfortLanes(run(T0, [calm()]), 600);
    expect(lanes.map((l) => l.kind)).toEqual([...DISCOMFORT_KINDS]);
    expect(lanes.map((l) => l.label)).toEqual(['Seasickness', 'Slamming', 'Rolling', 'Heel', 'Confused sea']);
  });

  it('maps time linearly across the width: two equal segments make cells at 0 and width/2, with the data levels', () => {
    const { lanes } = discomfortLanes(run(T0, [rated({ heel: 'moderate' }), rated({ heel: 'high' })]), 400);
    expect(lane(lanes, 'heel')?.cells).toEqual([
      { x: 0, width: 200, level: 'moderate' },
      { x: 200, width: 200, level: 'high' },
    ]);
    expect(lane(lanes, 'slamming')?.cells.map((c) => c.level)).toEqual(['none', 'none']);
  });

  it('gives a longer segment a proportionally wider cell', () => {
    const segs = run(T0, [calm(), calm()]).map((s, i) => (i === 1 ? { ...s, endTime: new Date(T0 + 3 * 3600_000).toISOString() } : s));
    expect(lane(discomfortLanes(segs, 300).lanes, 'heel')?.cells).toEqual([
      { x: 0, width: 100, level: 'none' },
      { x: 100, width: 200, level: 'none' },
    ]);
  });

  it('gives a segment with no forecast the level unknown in every lane, never none', () => {
    const { lanes } = discomfortLanes(run(T0, [calm(), 'noForecast']), 100);
    expect(lanes.map((l) => l.cells[1]?.level)).toEqual(['unknown', 'unknown', 'unknown', 'unknown', 'unknown']);
    expect(lanes.map((l) => l.cells[0]?.level)).not.toContain('unknown');
  });

  it('puts a hazard mark at the start of its segment with its severity and reason', () => {
    const strong = { ...hazard('warning', 'broaching'), reason: 'Following 3.1 m sea at 6.2 s, surf-riding speed 8.4 kn' };
    const { hazards } = discomfortLanes(run(T0, [calm(), rated({ hazards: [strong] })]), 400);
    expect(hazards).toHaveLength(1);
    expect(hazards[0]).toMatchObject({ x: 200, severity: 'warning' });
    expect(hazards[0]?.title).toContain('broaching');
    expect(hazards[0]?.title).toContain('Following 3.1 m sea at 6.2 s, surf-riding speed 8.4 kn');
  });

  it('returns the forecast gaps as spans, merging neighbours, so the hazard lane can say unknown over them', () => {
    const allUnknown = rated({ levels: { seasickness: 'unknown', slamming: 'unknown', roll: 'unknown', heel: 'unknown', confusedSea: 'unknown' } });
    const { gaps, hazards } = discomfortLanes(run(T0, [calm(), 'noForecast', allUnknown, rated({ hazards: [hazard('caution')] }), 'noForecast']), 500);
    expect(gaps).toEqual([
      { x: 100, width: 200 },
      { x: 400, width: 100 },
    ]);
    // A gap beside a hazard tick: the tick is at its own segment, not inside a gap.
    expect(hazards.map((h) => h.x)).toEqual([300]);
  });

  it('has no gaps when every segment has a forecast', () => {
    expect(discomfortLanes(run(T0, [calm(), calm()]), 100).gaps).toEqual([]);
  });

  it('summarises each lane in words by segment number, merging runs of one level', () => {
    const segs = run(T0, [rated({ heel: 'low' }), rated({ heel: 'low' }), rated({ heel: 'high' }), 'noForecast', rated({ heel: 'high' })]);
    const { lanes } = discomfortLanes(segs, 100);
    expect(lane(lanes, 'heel')?.summary).toBe('Heel by segment: segments 1–2 low, 3 high, 4 unknown, 5 high');
    expect(lane(lanes, 'slamming')?.summary).toBe('Slamming by segment: segments 1–3 none, 4 unknown, 5 none');
    expect(discomfortLanes([], 100).lanes[0]?.summary).toBe('Seasickness by segment: no segments');
  });

  it('has no cells and no marks for no segments, and does not divide by zero', () => {
    expect(discomfortLanes([], 100).lanes.every((l) => l.cells.length === 0)).toBe(true);
    expect(discomfortLanes([], 100).hazards).toEqual([]);
  });
});
