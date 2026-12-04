import { describe, expect, it } from 'vitest';
import type { ScoredOption } from '../../src/core/score';
import type { DepartureSummary, SegmentResult } from '../../src/core/summary';
import type { Finding } from '../../src/core/types';
import { degToRad, knToMps } from '../../src/core/units';
import { bandClass, departureCards, formatDuration, segmentRows } from '../../web/view';
import { assessment } from '../helpers/assessment';

const TZ = 'America/Los_Angeles';
const H = 3600_000;
const T0 = Date.parse('2026-12-03T14:00:00Z'); // 06:00 in Seattle

const finding = (reason: string, severity: Finding['severity'] = 'caution', category: Finding['category'] = 'comfort'): Finding => ({
  rule: 'headSeas',
  severity,
  category,
  reason,
});

function option(tack: 'port' | 'starboard' | 'direct', headingDeg: number, twaDeg: number, findings: Finding[]): ScoredOption {
  return {
    option: { tack, headingRad: degToRad(headingDeg), twaRad: degToRad(twaDeg), boatSpeedMps: 3, longerTack: tack !== 'port' },
    waves: null,
    findings,
    comfort: 100,
    band: 'easy',
    safety: 'none',
  };
}

function segment(over: Partial<SegmentResult> = {}): SegmentResult {
  return {
    index: 0,
    legIndex: 0,
    start: { lat: 47.68, lon: -122.41 },
    end: { lat: 47.7, lon: -122.42 },
    mid: { lat: 47.69, lon: -122.415 },
    distanceM: 1852,
    startTime: new Date(T0).toISOString(),
    endTime: new Date(T0 + H / 2).toISOString(),
    mode: 'direct',
    twsMps: knToMps(12.6),
    twdRad: degToRad(200),
    gustMps: null,
    notes: [],
    windFindings: [],
    options: [option('direct', 340, -140, [])],
    recommended: 0,
    comfort: 100,
    band: 'easy',
    safety: 'none',
    ...over,
  };
}

function summary(departureMs: number, totalHours: number, over: Partial<DepartureSummary> = {}): DepartureSummary {
  return {
    departure: new Date(departureMs).toISOString(),
    arrival: new Date(departureMs + totalHours * H).toISOString(),
    totalHours,
    complete: true,
    worstSegment: 3,
    worstSafety: 'caution',
    roughHours: 2.5,
    nightRoughHours: 0,
    warnings: 0,
    legTacks: [],
    ...over,
  };
}

describe('formatDuration', () => {
  it('writes hours and zero-padded minutes, or minutes alone under an hour', () => {
    expect(formatDuration(13 + 20 / 60)).toBe('13 h 20 min');
    expect(formatDuration(1)).toBe('1 h 00 min');
    expect(formatDuration(0.75)).toBe('45 min');
    expect(formatDuration(0)).toBe('0 min');
  });
});

describe('bandClass', () => {
  it('maps each comfort band to its CSS class, and an unscored segment to band-none', () => {
    expect(bandClass('easy')).toBe('band-easy');
    expect(bandClass('moderate')).toBe('band-moderate');
    expect(bandClass('rough')).toBe('band-rough');
    expect(bandClass('severe')).toBe('band-severe');
    expect(bandClass(null)).toBe('band-none');
  });
});

describe('departureCards', () => {
  const dawn = T0;
  const noon = T0 + 6 * H;
  const evening = T0 + 12 * H;
  const a = assessment({
    departures: [
      { summary: summary(dawn, 14), segments: [] },
      { summary: summary(noon, 13 + 20 / 60, { roughHours: 0, worstSafety: 'none' }), segments: [] },
      { summary: summary(evening, 12, { complete: false, worstSegment: null, worstSafety: 'none' }), segments: [] },
    ],
    ranking: [
      { departure: new Date(noon).toISOString(), rank: 1, timeCostHours: 0 },
      { departure: new Date(dawn).toISOString(), rank: 2, timeCostHours: 14 - (13 + 20 / 60) },
      { departure: new Date(evening).toISOString(), rank: 3, timeCostHours: null },
    ],
  });
  const cards = departureCards(a, TZ);

  it('lists the departures in rank order', () => {
    expect(cards.map((c) => c.rankLabel)).toEqual(['#1', '#2', '#3']);
    expect(cards.map((c) => c.departureIso)).toEqual([noon, dawn, evening].map((t) => new Date(t).toISOString()));
  });

  it('shows departure times in the given time zone', () => {
    expect(cards[1]?.departure).toBe('Thu, Dec 3, 06:00');
    expect(cards[0]?.departure).toBe('Thu, Dec 3, 12:00');
  });

  it('labels the quickest complete departure "fastest" and the others by how much longer they take', () => {
    expect(cards[0]?.costLabel).toBe('fastest');
    expect(cards[1]?.costLabel).toBe('+40 min');
    expect(cards[0]?.totalLabel).toBe('13 h 20 min');
  });

  it('marks a departure that runs past the forecast as incomplete instead of giving it a time cost', () => {
    expect(cards[2]?.complete).toBe(false);
    expect(cards[2]?.costLabel).toBe('forecast incomplete');
  });

  it('names the worst segment (1-based) with its safety level, and the hours rough', () => {
    expect(cards[1]?.worstLabel).toBe('Segment 4 (caution)');
    expect(cards[0]?.worstLabel).toBe('Segment 4');
    expect(cards[2]?.worstLabel).toBe('None');
    expect(cards[1]?.roughLabel).toBe('2 h 30 min');
    expect(cards[0]?.roughLabel).toBe('None');
    expect(cards[0]?.nightLabel).toBe('None');
  });
});

describe('segmentRows', () => {
  const port = option('port', 290, -45, [finding('Head seas: 1.8 m wind sea 25° off the bow')]);
  const starboard = option('starboard', 20, 45, [finding('Beam seas: 1.6 m primary swell on the beam', 'warning', 'safety')]);
  const tacking = segment({
    index: 4,
    legIndex: 1,
    mode: 'tacking',
    windFindings: [finding('Wind 20 kn', 'info')],
    notes: ['Tacking: two tacks at 45° TWA'],
    options: [port, starboard],
    recommended: 0,
    comfort: 80,
    band: 'easy',
    safety: 'none',
  });
  const d = { summary: summary(T0, 1), segments: [segment(), tacking] };

  it('shows the recommended tack by default, with wind findings, the option findings and notes as reasons', () => {
    const row = segmentRows(d, {}, TZ)[1];
    expect(row?.hasTackChoice).toBe(true);
    expect(row?.tackLabel).toBe('Port tack (recommended)');
    expect(row?.headingDeg).toBe(290);
    expect(row?.twaDeg).toBe(-45);
    expect(row?.reasons).toEqual(['Wind 20 kn', 'Head seas: 1.8 m wind sea 25° off the bow', 'Tacking: two tacks at 45° TWA']);
    expect(row?.comfort).toBe(80);
    expect(row?.bandClass).toBe('band-easy');
    expect(row?.legLabel).toBe('Leg 2');
    expect(row?.number).toBe(5);
  });

  it("shows the other tack's heading, reasons and rating after toggling", () => {
    const row = segmentRows(d, { 4: 1 }, TZ)[1];
    expect(row?.tackLabel).toBe('Starboard tack');
    expect(row?.chosen).toBe(1);
    expect(row?.headingDeg).toBe(20);
    expect(row?.twaDeg).toBe(45);
    expect(row?.reasons).toEqual(['Wind 20 kn', 'Beam seas: 1.6 m primary swell on the beam', 'Tacking: two tacks at 45° TWA']);
    // Wind info (5) + option warning (35) = 60, as the core would score it.
    expect(row?.comfort).toBe(60);
    expect(row?.band).toBe('moderate');
    expect(row?.safety).toBe('warning');
  });

  it('falls back to the recommended tack when the chosen index does not exist', () => {
    expect(segmentRows(d, { 4: 7 }, TZ)[1]?.chosen).toBe(0);
  });

  it('rounds wind speed to whole knots and gives the ETA in local time', () => {
    const row = segmentRows(d, {}, TZ)[0];
    expect(row?.twsKn).toBe(13);
    expect(row?.eta).toBe('Thu, Dec 3, 06:00');
    expect(row?.hasTackChoice).toBe(false);
    expect(row?.tackLabel).toBe('Direct');
  });

  it('shows a segment past the forecast without numbers', () => {
    const none = segment({ mode: 'noForecast', twsMps: null, twdRad: null, options: [], recommended: -1, comfort: null, band: null, safety: null, notes: ['Past the end of the forecast'] });
    const row = segmentRows({ summary: summary(T0, 1), segments: [none] }, {}, TZ)[0];
    expect(row).toMatchObject({ headingDeg: null, twaDeg: null, twsKn: null, comfort: null, bandClass: 'band-none', tackLabel: 'No forecast' });
    expect(row?.reasons).toEqual(['Past the end of the forecast']);
  });
});
