import { describe, expect, it } from 'vitest';
import { createApi } from '../../web/api';
import { assessment } from '../helpers/assessment';

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(status: number, body: unknown): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init });
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  };
  return { fetch: fetchFn, calls };
}

describe('createApi', () => {
  it('lists Signal K routes by name, falling back to the id for an unnamed one', async () => {
    const { fetch, calls } = fakeFetch(200, {
      zz: { feature: {} },
      a: { name: 'Shilshole to Neah Bay', feature: {} },
      b: { name: 'Neah Bay to Newport', feature: {} },
    });
    await expect(createApi(fetch).listRoutes()).resolves.toEqual([
      { id: 'b', name: 'Neah Bay to Newport' },
      { id: 'a', name: 'Shilshole to Neah Bay' },
      { id: 'zz', name: 'zz' },
    ]);
    expect(calls[0]?.url).toBe('/signalk/v2/api/resources/routes');
  });

  it('posts an assessment request as JSON and returns the assessment', async () => {
    const a = assessment();
    const { fetch, calls } = fakeFetch(200, { assessmentId: a.id, assessment: a });
    await expect(createApi(fetch).assess({ routeId: 'r1', departures: ['2026-12-03T14:00:00.000Z'] })).resolves.toEqual(a);
    expect(calls[0]?.url).toBe('/plugins/signalk-route-comfort/assess');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ routeId: 'r1', departures: ['2026-12-03T14:00:00.000Z'] });
  });

  it("rejects with the plugin's own error message", async () => {
    const { fetch } = fakeFetch(400, { error: 'Route r1 has fewer than two distinct points' });
    await expect(createApi(fetch).assess({ routeId: 'r1' })).rejects.toThrow('Route r1 has fewer than two distinct points');
  });

  it('explains a refusal for want of sign-in rather than showing a bare status', async () => {
    const { fetch } = fakeFetch(401, {});
    await expect(createApi(fetch).assess({ routeId: 'r1' })).rejects.toThrow(
      'Sign in to the Signal K server with read/write access to run an assessment.',
    );
  });

  it('falls back to the HTTP status when the server gives no message', async () => {
    const { fetch } = fakeFetch(502, {});
    await expect(createApi(fetch).getAssessment('x')).rejects.toThrow('The server answered 502');
  });
});
