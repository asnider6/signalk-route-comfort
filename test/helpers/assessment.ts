/** A minimal stored assessment for plugin tests. */
import { randomUUID } from 'node:crypto';
import type { Assessment } from '../../src/plugin/store';

const T0 = Date.parse('2026-12-03T00:00:00Z');

export function assessment(over: Partial<Assessment> = {}, minute = 0): Assessment {
  return {
    id: randomUUID(),
    routeId: 'route-a',
    routeName: 'Shilshole to Neah Bay',
    createdAt: new Date(T0 + minute * 60_000).toISOString(),
    inputs: { departures: [new Date(T0).toISOString()], preset: 'moderate', overrides: {}, boat: { fallbackSpeedKn: 5, minSailSpeedKn: 3 } },
    forecast: {
      provider: 'Open-Meteo',
      models: ['meteofrance_wave', 'gfs_seamless'],
      runs: [],
      runTime: null,
      fetchedAt: new Date(T0).toISOString(),
    },
    advisory: 'Advisory only.',
    warnings: [],
    departures: [],
    ranking: [],
    ...over,
  };
}

