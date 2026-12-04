// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { Api, AssessBody, RouteChoice } from '../../web/api';
import { App } from '../../web/components/App';
import type { Assessment } from '../../src/plugin/store';
import { assessment } from '../helpers/assessment';
import { finding, H, option, segment, summary, T0, TZ } from '../helpers/web';

afterEach(cleanup);

const NOW = Date.parse('2026-12-03T14:20:00Z'); // 06:20 in Seattle
const ADVISORY =
  'Advisory only. Based on the Open-Meteo forecast: meteofrance_wave run 2026-12-03 00:00 UTC, ' +
  'gfs_seamless run about 2026-12-03 06:00 UTC. Thresholds are provisional rules of thumb.';
const HEAD_SEAS = 'Head seas: 1.8 m wind sea 25° off the bow';
const BEAM_SEAS = 'Beam seas: 1.6 m primary swell on the beam';

function result(): Assessment {
  const tacking = segment({
    index: 1,
    mode: 'tacking',
    startTime: new Date(T0 + H / 2).toISOString(),
    endTime: new Date(T0 + H).toISOString(),
    windFindings: [finding('Wind 20 kn', 'info')],
    options: [
      option('port', 290, -45, [finding(HEAD_SEAS)]),
      option('starboard', 20, 45, [finding(BEAM_SEAS, 'warning', 'safety')]),
    ],
    recommended: 0,
    comfort: 80,
    band: 'easy',
  });
  const later = T0 + 6 * H;
  return assessment({
    advisory: ADVISORY,
    warnings: ['Polar file could not be used: no header row. Using the fallback speed of 5 kn.'],
    // Stored in departure order; the later one ranks first.
    departures: [
      { summary: summary(T0, 2), segments: [segment(), tacking] },
      { summary: summary(later, 1, { roughHours: 0 }), segments: [segment({ startTime: new Date(later).toISOString() })] },
    ],
    ranking: [
      { departure: new Date(later).toISOString(), rank: 1, timeCostHours: 0 },
      { departure: new Date(T0).toISOString(), rank: 2, timeCostHours: 1 },
    ],
  });
}

const ROUTES: RouteChoice[] = [
  { id: 'r1', name: 'Shilshole to Neah Bay' },
  { id: 'r2', name: 'Neah Bay to Newport' },
];

function fakeApi(over: Partial<Api> = {}): { api: Api; calls: AssessBody[] } {
  const calls: AssessBody[] = [];
  const api: Api = {
    listRoutes: () => Promise.resolve(ROUTES),
    assess: (body) => {
      calls.push(body);
      return Promise.resolve(result());
    },
    getAssessment: () => Promise.reject(new Error('not used')),
    ...over,
  };
  return { api, calls };
}

async function runAssessment(api: Api): Promise<void> {
  render(<App api={api} nowMs={NOW} timeZone={TZ} />);
  await screen.findByRole('option', { name: 'Shilshole to Neah Bay' });
  fireEvent.click(screen.getByRole('button', { name: 'Run assessment' }));
  await screen.findByRole('list', { name: 'Departures' });
}

describe('App', () => {
  it('runs the chosen route with the prefilled departures, from the next whole hour', async () => {
    const { api, calls } = fakeApi();
    await runAssessment(api);
    expect(calls).toEqual([
      {
        routeId: 'r1',
        departures: ['2026-12-03T15:00:00.000Z', '2026-12-03T21:00:00.000Z', '2026-12-04T03:00:00.000Z', '2026-12-04T15:00:00.000Z'],
      },
    ]);
  });

  it('shows the advisory with the forecast models and run times, and any warnings', async () => {
    await runAssessment(fakeApi().api);
    const banner = screen.getByRole('region', { name: 'Advisory' });
    expect(banner.textContent).toContain('meteofrance_wave run 2026-12-03 00:00 UTC');
    expect(banner.textContent).toContain('gfs_seamless run about 2026-12-03 06:00 UTC');
    expect(banner.textContent).toContain('Polar file could not be used');
  });

  it('shows the departure cards in rank order, the best selected', async () => {
    await runAssessment(fakeApi().api);
    const cards = within(screen.getByRole('list', { name: 'Departures' })).getAllByRole('button');
    expect(cards.map((c) => c.textContent.slice(0, 2))).toEqual(['#1', '#2']);
    expect(cards[0]?.textContent).toContain('Thu, Dec 3, 12:00');
    expect(cards[0]?.textContent).toContain('fastest');
    expect(cards[0]?.textContent).toContain('Whole passage');
    expect(cards[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(within(screen.getByRole('table', { name: 'Segments' })).getAllByRole('row')).toHaveLength(2); // header + 1
  });

  it("toggling a row's tack shows the other tack's heading and reasons", async () => {
    await runAssessment(fakeApi().api);
    fireEvent.click(screen.getByRole('button', { name: /#2/ }));
    const table = screen.getByRole('table', { name: 'Segments' });

    fireEvent.click(within(table).getByRole('button', { name: 'Reasons for segment 2' }));
    expect(within(table).getByText('Port tack (recommended)')).toBeTruthy();
    expect(within(table).getByText('290°')).toBeTruthy();
    expect(within(table).getByText(HEAD_SEAS)).toBeTruthy();

    fireEvent.click(within(table).getByRole('button', { name: 'Switch tack on segment 2' }));
    expect(within(table).getByText('Starboard tack')).toBeTruthy();
    expect(within(table).getByText('20°')).toBeTruthy();
    expect(within(table).getByText(BEAM_SEAS)).toBeTruthy();
    expect(within(table).queryByText(HEAD_SEAS)).toBeNull();
  });

  it('names the route and run the results belong to', async () => {
    await runAssessment(fakeApi().api);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Shilshole to Neah Bay, assessed Wed, Dec 2, 16:00');
  });

  it("shows each segment's safety level without opening its reasons", async () => {
    await runAssessment(fakeApi().api);
    fireEvent.click(screen.getByRole('button', { name: /#2/ }));
    const table = screen.getByRole('table', { name: 'Segments' });
    fireEvent.click(within(table).getByRole('button', { name: 'Switch tack on segment 2' }));
    expect(within(table).getByRole('columnheader', { name: 'Safety' })).toBeTruthy();
    expect(within(table).getByText('Warning')).toBeTruthy();
  });

  it('does not leave an earlier result on screen when a re-run fails', async () => {
    const { api } = fakeApi();
    await runAssessment(api);
    api.assess = () => Promise.reject(new Error('Forecast unavailable'));
    fireEvent.click(screen.getByRole('button', { name: 'Run assessment' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('list', { name: 'Departures' })).toBeNull();
    expect(screen.queryByRole('table', { name: 'Segments' })).toBeNull();
  });

  it('hides the old result when another route is chosen', async () => {
    await runAssessment(fakeApi().api);
    fireEvent.change(screen.getByRole('combobox', { name: 'Route' }), { target: { value: 'r2' } });
    expect(screen.queryByRole('list', { name: 'Departures' })).toBeNull();
  });

  it('credits Open-Meteo and the model providers, with a link', async () => {
    await runAssessment(fakeApi().api);
    const credit = screen.getByRole('contentinfo');
    expect(credit.textContent).toContain('CC BY 4.0');
    expect(credit.textContent).toContain('Météo-France (meteofrance_wave)');
    expect(within(credit).getByRole('link', { name: 'Open-Meteo.com' }).getAttribute('href')).toBe('https://open-meteo.com/');
  });

  it('draws the comfort timeline for the selected departure', async () => {
    await runAssessment(fakeApi().api);
    const chart = screen.getByRole('img', { name: 'Comfort over time' });
    expect(chart.querySelector('path.timeline-line')?.getAttribute('d')).toMatch(/^M/);
  });

  it('shows an error from the plugin to the user instead of swallowing it', async () => {
    const { api } = fakeApi({ assess: () => Promise.reject(new Error('Route r1 has fewer than two distinct points')) });
    render(<App api={api} nowMs={NOW} timeZone={TZ} />);
    await screen.findByRole('option', { name: 'Shilshole to Neah Bay' });
    fireEvent.click(screen.getByRole('button', { name: 'Run assessment' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Route r1 has fewer than two distinct points');
    expect(screen.getByRole('button', { name: 'Run assessment' }).hasAttribute('disabled')).toBe(false);
  });

  it('shows an error when the routes cannot be loaded', async () => {
    render(<App api={fakeApi({ listRoutes: () => Promise.reject(new Error('The server answered 500')) }).api} nowMs={NOW} timeZone={TZ} />);
    expect((await screen.findByRole('alert')).textContent).toContain('The server answered 500');
  });

  it('sends no departures when all are removed, so the plugin uses its own offsets', async () => {
    const { api, calls } = fakeApi();
    render(<App api={api} nowMs={NOW} timeZone={TZ} />);
    await screen.findByRole('option', { name: 'Shilshole to Neah Bay' });
    const removeButtons = (): HTMLElement[] => screen.queryAllByRole('button', { name: /Remove departure/ });
    while (removeButtons().length > 0) fireEvent.click(removeButtons()[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Run assessment' }));
    await screen.findByRole('list', { name: 'Departures' });
    expect(calls).toEqual([{ routeId: 'r1' }]);
  });
});
