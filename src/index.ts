import type { Plugin, ServerAPI } from '@signalk/server-api';

export const PLUGIN_ID = 'signalk-route-comfort';

export default function createPlugin(_app: ServerAPI): Plugin {
  return {
    id: PLUGIN_ID,
    name: 'Route Comfort',
    description:
      'Predicts how rough each segment of a route will be from wind and wave forecasts, and explains why. Advisory only.',
    schema: { type: 'object', properties: {} },
    start: () => undefined,
    stop: () => undefined,
  };
}
