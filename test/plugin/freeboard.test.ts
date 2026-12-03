import { describe, expect, it } from 'vitest';
import { distanceM, initialBearingRad } from '../../src/core/geo';
import type { ComfortBand, SafetyLevel } from '../../src/core/score';
import type { DepartureSummary, SegmentResult } from '../../src/core/summary';
import type { Finding, LatLon } from '../../src/core/types';
import { radToDeg } from '../../src/core/units';
import { createFreeboardWriter, CORRIDOR_HALF_WIDTH_M } from '../../src/plugin/freeboard';
import type { Assessment } from '../../src/plugin/store';
import { assessment } from '../helpers/assessment';

const D1 = '2026-12-03T00:00:00.000Z';
const D2 = '2026-12-03T06:00:00.000Z';

function seg(index: number, safety: SafetyLevel, band: ComfortBand, reasons: string[] = []): SegmentResult {
  const start: LatLon = { lat: 48.1 + index * 0.05, lon: -123.4 };
  const end: LatLon = { lat: 48.15 + index * 0.05, lon: -123.4 };
  const windFindings: Finding[] = reasons.map((reason) => ({
    rule: 'wind',
    severity: safety === 'none' ? 'info' : safety,
    category: 'safety',
    reason,
  }));
  return {
    index,
    legIndex: 0,
    start,
    end,
    mid: { lat: (start.lat + end.lat) / 2, lon: -123.4 },
    distanceM: distanceM(start, end),
    startTime: D1,
    endTime: D1,
    mode: 'direct',
    twsMps: 10,
    twdRad: 0,
    gustMps: null,
    notes: [],
    windFindings,
    options: [],
    recommended: -1,
    comfort: 50,
    band,
    safety,
  };
}

function summary(departure: string): DepartureSummary {
  return {
    departure,
    arrival: departure,
    totalHours: 1,
    complete: true,
    worstSegment: null,
    worstSafety: 'none',
    roughHours: 0,
    nightRoughHours: 0,
    warnings: 0,
    legTacks: [],
  };
}

function withSegments(routeId: string, best: SegmentResult[], other: SegmentResult[] = []): Assessment {
  return assessment({
    routeId,
    departures: [
      { summary: summary(D1), segments: other },
      { summary: summary(D2), segments: best },
    ],
    // D2 ranks first.
    ranking: [
      { departure: D2, rank: 1, timeCostHours: 0 },
      { departure: D1, rank: 2, timeCostHours: 0 },
    ],
  });
}

interface Call {
  op: 'set' | 'delete';
  type: string;
  id: string;
  value?: Record<string, unknown>;
}

function fakes() {
  const calls: Call[] = [];
  let saved: Record<string, string[]> = {};
  const resources = {
    set: (type: string, id: string, value: Record<string, unknown>) => Promise.resolve(void calls.push({ op: 'set', type, id, value })),
    delete: (type: string, id: string) => Promise.resolve(void calls.push({ op: 'delete', type, id })),
  };
  const state = {
    load: () => Promise.resolve(saved),
    save: (v: Record<string, string[]>) => Promise.resolve(void (saved = v)),
  };
  return { calls, resources, state, saved: () => saved };
}

const flagged = (): SegmentResult[] => [
  seg(0, 'warning', 'severe', ['Wind 31.0 kn (warning above 30.0 kn)']),
  seg(1, 'none', 'easy'),
  seg(2, 'none', 'rough', ['2.4 m primary swell at 6 s on the starboard beam (steepness 0.043)']),
];

describe('createFreeboardWriter', () => {
  it('writes a note and a region for each flagged segment of the best-ranked departure', async () => {
    const f = fakes();
    await createFreeboardWriter(f.resources, f.state).write(withSegments('r1', flagged(), [seg(0, 'warning', 'severe', ['other'])]));
    const notes = f.calls.filter((c) => c.type === 'notes');
    const regions = f.calls.filter((c) => c.type === 'regions');
    expect(notes).toHaveLength(2);
    expect(regions).toHaveLength(2);
    expect(notes.map((n) => n.value?.name)).toEqual(['Safety: warning', 'Comfort: rough']);
    expect(String(notes[0]?.value?.description)).toContain('Wind 31.0 kn (warning above 30.0 kn)');
    expect(String(notes[1]?.value?.description)).toContain('2.4 m primary swell at 6 s');
    expect(String(regions[0]?.value?.description)).toContain('Wind 31.0 kn');
    expect(JSON.stringify(f.calls)).not.toContain('"other"');
  });

  it('puts the note at the segment midpoint', async () => {
    const f = fakes();
    const segs = flagged();
    await createFreeboardWriter(f.resources, f.state).write(withSegments('r1', segs));
    const note = f.calls.find((c) => c.type === 'notes');
    expect(note?.value?.position).toEqual({ latitude: segs[0]?.mid.lat, longitude: segs[0]?.mid.lon });
  });

  it('draws a closed corridor ±0.5 nm either side of the segment', async () => {
    const f = fakes();
    const s = flagged()[0];
    await createFreeboardWriter(f.resources, f.state).write(withSegments('r1', flagged()));
    const region = f.calls.find((c) => c.type === 'regions')?.value as {
      feature: { type: string; geometry: { type: string; coordinates: [number, number][][] } };
    };
    expect(region.feature.type).toBe('Feature');
    expect(region.feature.geometry.type).toBe('Polygon');
    const ring = region.feature.geometry.coordinates[0] ?? [];
    expect(ring).toHaveLength(5);
    expect(ring[4]).toEqual(ring[0]);
    const corner = { lat: ring[0]?.[1] ?? NaN, lon: ring[0]?.[0] ?? NaN };
    const start = s?.start ?? { lat: NaN, lon: NaN };
    expect(CORRIDOR_HALF_WIDTH_M).toBeCloseTo(926, 0);
    expect(distanceM(start, corner)).toBeCloseTo(CORRIDOR_HALF_WIDTH_M, 3);
    // Square to a northbound segment: due west or east.
    expect(Math.abs(radToDeg(initialBearingRad(start, corner)) - 270) % 180).toBeCloseTo(0, 3);
  });

  it('deletes what it wrote for the same route before writing again, and leaves other routes alone', async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await w.write(withSegments('r1', flagged()));
    await w.write(withSegments('r2', flagged()));
    const first = f.calls.filter((c) => c.op === 'set').slice(0, 4);
    f.calls.length = 0;
    await w.write(withSegments('r1', flagged()));
    const deleted = f.calls.filter((c) => c.op === 'delete');
    expect(deleted.map((c) => `${c.type}/${c.id}`).sort()).toEqual(first.map((c) => `${c.type}/${c.id}`).sort());
    const lastDelete = Math.max(...f.calls.map((c, i) => (c.op === 'delete' ? i : -1)));
    expect(f.calls.findIndex((c) => c.op === 'set')).toBeGreaterThan(lastDelete);
    expect(f.saved().r2).toHaveLength(4);
    expect(f.saved().r1).toHaveLength(4);
  });

  it('writes nothing when nothing is flagged, but still clears the old set', async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await w.write(withSegments('r1', flagged()));
    f.calls.length = 0;
    await w.write(withSegments('r1', [seg(0, 'info', 'moderate'), seg(1, 'none', 'easy')]));
    expect(f.calls.filter((c) => c.op === 'set')).toEqual([]);
    expect(f.calls.filter((c) => c.op === 'delete')).toHaveLength(4);
    expect(f.saved().r1).toEqual([]);
  });

  it('ignores a segment with no forecast', async () => {
    const f = fakes();
    const unscored = { ...seg(0, 'none', 'easy'), band: null, safety: null, comfort: null };
    await createFreeboardWriter(f.resources, f.state).write(withSegments('r1', [unscored]));
    expect(f.calls).toEqual([]);
  });

  it('carries on when an old resource is already gone', async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await w.write(withSegments('r1', flagged()));
    f.resources.delete = () => Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' }));
    await w.write(withSegments('r1', flagged()));
    expect(f.calls.filter((c) => c.op === 'set')).toHaveLength(8);
  });

  it('only ever touches notes and regions', async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await w.write(withSegments('r1', flagged()));
    await w.write(withSegments('r1', flagged()));
    expect(new Set(f.calls.map((c) => c.type))).toEqual(new Set(['notes', 'regions']));
  });

  // ---- M6 review fixes ----

  it('titles notes the way the server schema and Freeboard read them', async () => {
    const f = fakes();
    await createFreeboardWriter(f.resources, f.state).write(withSegments('r1', flagged()));
    const note = f.calls.find((c) => c.type === 'notes');
    expect(note?.value).toMatchObject({ title: 'Safety: warning', name: 'Safety: warning' });
  });

  it('keeps track of every set when two assessments run at once', async () => {
    const f = fakes();
    // Slow resources, so two writes interleave.
    const slow = f.resources.set;
    f.resources.set = (t, id, v) => new Promise((r) => setTimeout(r, 1)).then(() => slow(t, id, v));
    const w = createFreeboardWriter(f.resources, f.state);
    await Promise.all([w.write(withSegments('r1', flagged())), w.write(withSegments('r2', flagged()))]);
    expect(f.saved().r1).toHaveLength(4);
    expect(f.saved().r2).toHaveLength(4);
  });

  it('two writes of the same route leave only the last set', async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await Promise.all([w.write(withSegments('r1', flagged())), w.write(withSegments('r1', flagged()))]);
    const live = new Set(f.calls.filter((c) => c.op === 'set').map((c) => `${c.type}/${c.id}`));
    for (const c of f.calls.filter((x) => x.op === 'delete')) live.delete(`${c.type}/${c.id}`);
    expect([...live].sort()).toEqual([...(f.saved().r1 ?? [])].sort());
  });

  it('records what it wrote before a failure, so the next run removes it', async () => {
    const f = fakes();
    const ok = f.resources.set;
    let n = 0;
    f.resources.set = (t, id, v) => (++n === 3 ? Promise.reject(new Error('provider down')) : ok(t, id, v));
    const w = createFreeboardWriter(f.resources, f.state);
    await expect(w.write(withSegments('r1', flagged()))).rejects.toThrow('provider down');
    expect(f.saved().r1).toHaveLength(2);
  });

  it('keeps refs it could not delete for a reason other than "already gone"', async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await w.write(withSegments('r1', flagged()));
    const old = [...(f.saved().r1 ?? [])];
    f.resources.delete = () => Promise.reject(new Error('provider unavailable'));
    await w.write(withSegments('r1', flagged()));
    expect(f.saved().r1).toEqual(expect.arrayContaining(old));
    expect(f.saved().r1).toHaveLength(8);
  });

  it('never deletes anything but notes and regions, whatever the saved state says', async () => {
    const f = fakes();
    await f.state.save({ r1: ['routes/1f3c5a3e-0000-4000-8000-000000000000', 'notes/../x', 'regions'] });
    await createFreeboardWriter(f.resources, f.state).write(withSegments('r1', []));
    expect(f.calls).toEqual([]);
  });

  it('clears a route\'s flags', async () => {
    const f = fakes();
    const w = createFreeboardWriter(f.resources, f.state);
    await w.write(withSegments('r1', flagged()));
    f.calls.length = 0;
    await w.clear('r1');
    expect(f.calls.filter((c) => c.op === 'delete')).toHaveLength(4);
    expect(f.calls.filter((c) => c.op === 'set')).toEqual([]);
    expect(f.saved().r1).toBeUndefined();
  });
});
