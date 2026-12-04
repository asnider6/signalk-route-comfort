import { describe, expect, it } from 'vitest';
import {
  bandClass,
  creditLine,
  DEFAULT_OFFSETS_HOURS,
  defaultDepartureInputs,
  departureCards,
  formatDuration,
  localInputToIso,
  requestDepartures,
  resultHeading,
  segmentRows,
} from '../../web/view';
import { DEFAULT_SETTINGS } from '../../src/plugin/settings';
import { assessment } from '../helpers/assessment';
import { finding, H, option, segment, summary, T0, TZ } from '../helpers/web';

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
      {
        summary: summary(evening, 12, { complete: false, worstSegment: null, worstSafety: 'none' }),
        segments: [segment(), segment({ index: 1, mode: 'noForecast', options: [], recommended: -1, comfort: null, band: null, safety: null })],
      },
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

  it('never lets a departure past the forecast read as calm: its figures cover the forecast part only', () => {
    expect(cards[2]?.forecastLabel).toBe('1 of 2 segments without a forecast');
    expect(cards[2]?.worstLabel).toBe('None in the forecast part');
    expect(cards[2]?.roughLabel).toBe('2 h 30 min (forecast part only)');
    expect(cards[2]?.nightLabel).toBe('None in the forecast part');
    expect(cards[0]?.forecastLabel).toBe('Whole passage');
  });

  it('names the worst segment (1-based) with its safety level, and the hours rough', () => {
    expect(cards[1]?.worstLabel).toBe('Segment 4 (caution)');
    expect(cards[0]?.worstLabel).toBe('Segment 4');
    expect(cards[1]?.roughLabel).toBe('2 h 30 min');
    expect(cards[0]?.roughLabel).toBe('None');
    expect(cards[0]?.nightLabel).toBe('None');
  });
});

describe('creditLine', () => {
  it('credits Open-Meteo under CC BY 4.0 and the provider behind each model used (design §9.1)', () => {
    expect(creditLine(['meteofrance_wave', 'gfs_seamless', 'ecmwf_wam025'])).toBe(
      'Forecast data from Open-Meteo.com, CC BY 4.0, free for non-commercial use only. ' +
        'Models: Météo-France (meteofrance_wave), NOAA (gfs_seamless), ECMWF (ecmwf_wam025).',
    );
  });

  it('names an unrecognised model without guessing its provider', () => {
    expect(creditLine(['meteofrance_wave', 'mystery_model'])).toContain('Météo-France (meteofrance_wave), mystery_model.');
  });
});

describe('resultHeading', () => {
  it('names the route and when the assessment was made, in local time', () => {
    expect(resultHeading(assessment(), TZ)).toBe('Shilshole to Neah Bay, assessed Wed, Dec 2, 16:00');
    expect(resultHeading(assessment({ routeName: null, routeId: 'route-a' }), TZ)).toBe('route-a, assessed Wed, Dec 2, 16:00');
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
    expect(row).toMatchObject({ headingLabel: '290°', twaLabel: '45° port', comfortLabel: '80 easy', safetyLabel: 'None' });
    expect(row?.headingDeg).toBe(290);
    expect(row?.twaDeg).toBe(-45);
    expect(row?.reasons).toEqual(['Wind 20 kn', 'Head seas: 1.8 m wind sea 25° off the bow', 'Tacking: two tacks at 45° TWA']);
    expect(row?.comfort).toBe(80);
    expect(row?.bandClass).toBe('band-easy');
    expect(row?.legLabel).toBe('Leg 2');
    expect(row?.alternative).toBe(1);
    expect(row?.number).toBe(5);
  });

  it("shows the other tack's heading, reasons and rating after toggling", () => {
    const row = segmentRows(d, { 4: 1 }, TZ)[1];
    expect(row?.tackLabel).toBe('Starboard tack');
    expect(row).toMatchObject({ headingLabel: '20°', twaLabel: '45° stbd', comfortLabel: '60 moderate', safetyLabel: 'Warning' });
    expect(row?.chosen).toBe(1);
    expect(row?.alternative).toBe(0);
    expect(row?.headingDeg).toBe(20);
    expect(row?.twaDeg).toBe(45);
    expect(row?.reasons).toEqual(['Wind 20 kn', 'Beam seas: 1.6 m primary swell on the beam', 'Tacking: two tacks at 45° TWA']);
    // Wind info (5) + option warning (35) = 60, as the core would score it.
    expect(row?.comfort).toBe(60);
    expect(row?.band).toBe('moderate');
    expect(row?.safety).toBe('warning');
  });

  it('gives a dead-ahead or dead-astern wind no side', () => {
    const run = segment({ options: [option('direct', 20, 180, [])] });
    expect(segmentRows({ summary: summary(T0, 1), segments: [run] }, {}, TZ)[0]?.twaLabel).toBe('180°');
  });

  it('falls back to the recommended tack when the chosen index does not exist', () => {
    expect(segmentRows(d, { 4: 7 }, TZ)[1]?.chosen).toBe(0);
  });

  it('rounds wind speed to whole knots and gives the ETA in local time', () => {
    const row = segmentRows(d, {}, TZ)[0];
    expect(row?.twsKn).toBe(13);
    expect(row?.twsLabel).toBe('13 kn');
    expect(row?.eta).toBe('Thu, Dec 3, 06:00');
    expect(row?.hasTackChoice).toBe(false);
    expect(row?.tackLabel).toBe('Direct');
    expect(row?.alternative).toBeNull();
  });

  it('shows a segment past the forecast without numbers', () => {
    const none = segment({ mode: 'noForecast', twsMps: null, twdRad: null, options: [], recommended: -1, comfort: null, band: null, safety: null, notes: ['Past the end of the forecast'] });
    const row = segmentRows({ summary: summary(T0, 1), segments: [none] }, {}, TZ)[0];
    expect(row).toMatchObject({ headingDeg: null, twaDeg: null, twsKn: null, comfort: null, bandClass: 'band-none', tackLabel: 'No forecast' });
    expect(row).toMatchObject({ headingLabel: '—', twaLabel: '—', twsLabel: '—', comfortLabel: '—', safetyLabel: '—' });
    expect(row?.reasons).toEqual(['Past the end of the forecast']);
  });
});

describe('departure inputs', () => {
  it("starts from the plugin's default offsets (kept in step here so the bundle needn't import the settings)", () => {
    expect(DEFAULT_OFFSETS_HOURS).toEqual(DEFAULT_SETTINGS.departureOffsetsHours);
  });

  it('prefills from the next whole hour plus each offset, as local datetime-local values', () => {
    const now = Date.parse('2026-12-03T14:20:00Z'); // 06:20 in Seattle
    expect(defaultDepartureInputs(now, [0, 6, 12, 24], TZ)).toEqual([
      '2026-12-03T07:00',
      '2026-12-03T13:00',
      '2026-12-03T19:00',
      '2026-12-04T07:00',
    ]);
  });

  it('reads a datetime-local value as a time in the given zone, across daylight saving', () => {
    expect(localInputToIso('2026-12-03T06:00', TZ)).toBe('2026-12-03T14:00:00.000Z');
    expect(localInputToIso('2026-07-01T06:00', TZ)).toBe('2026-07-01T13:00:00.000Z');
    expect(localInputToIso('', TZ)).toBeNull();
    expect(localInputToIso('tomorrow', TZ)).toBeNull();
  });

  it('sends the filled-in departures, or none when all are blank so the plugin uses its own offsets', () => {
    expect(requestDepartures(['2026-12-03T06:00', '', '2026-12-03T12:00'], TZ)).toEqual([
      '2026-12-03T14:00:00.000Z',
      '2026-12-03T20:00:00.000Z',
    ]);
    expect(requestDepartures(['', ' '], TZ)).toBeUndefined();
  });
});
