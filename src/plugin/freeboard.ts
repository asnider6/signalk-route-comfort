/**
 * Optional Freeboard notes and regions for flagged segments (design §10), off unless writeFreeboard is set.
 * Only the best-ranked departure is drawn. Each assessment of a route replaces the previous set for it.
 * Only `notes` and `regions` are ever written: never routes, waypoints or anything on the course.
 */
import { randomUUID } from 'node:crypto';
import { destinationPoint, initialBearingRad } from '../core/geo';
import { segmentFindings, type SegmentResult } from '../core/summary';
import type { LatLon } from '../core/types';
import { M_PER_NM } from '../core/units';
import type { Assessment } from './store';

export interface FreeboardWriter {
  /** Replace the route's flags with this assessment's. */
  write(a: Assessment): Promise<void>;
  /** Remove the route's flags. */
  clear(routeId: string): Promise<void>;
}

type FreeboardType = 'notes' | 'regions';

export interface FreeboardResources {
  set(type: FreeboardType, id: string, value: Record<string, unknown>): Promise<void>;
  delete(type: FreeboardType, id: string): Promise<void>;
}

/** What was written, per route, as "notes/<id>" and "regions/<id>", so it can be removed next time. */
export interface FreeboardState {
  load(): Promise<Record<string, string[]>>;
  save(v: Record<string, string[]>): Promise<void>;
}

export const CORRIDOR_HALF_WIDTH_M = 0.5 * M_PER_NM;

const isFlagged = (s: SegmentResult): boolean =>
  s.safety === 'caution' || s.safety === 'warning' || s.band === 'rough' || s.band === 'severe';

function label(s: SegmentResult): string {
  if (s.safety === 'caution' || s.safety === 'warning') return `Safety: ${s.safety}`;
  return `Comfort: ${s.band ?? 'unknown'}`;
}

function describe(a: Assessment, s: SegmentResult): string {
  const eta = `${s.startTime.slice(0, 10)} ${s.startTime.slice(11, 16)} UTC`;
  const reasons = segmentFindings(s).map((f) => f.reason);
  return `${a.routeName ?? 'Route'}, segment ${s.index + 1}, ETA ${eta}. ${reasons.join('; ')}`;
}

const lonLat = (p: LatLon): [number, number] => [p.lon, p.lat];

/** A closed ring CORRIDOR_HALF_WIDTH_M either side of the segment, square to its course at each end. */
function corridor(s: SegmentResult): [number, number][] {
  const bearing = initialBearingRad(s.start, s.end);
  // The final bearing at the end: the reverse of the initial bearing from the end back to the start.
  const endBearing = initialBearingRad(s.end, s.start) + Math.PI;
  const side = (p: LatLon, b: number, dir: 1 | -1): LatLon => destinationPoint(p, b + (dir * Math.PI) / 2, CORRIDOR_HALF_WIDTH_M);
  const ring = [side(s.start, bearing, -1), side(s.end, endBearing, -1), side(s.end, endBearing, 1), side(s.start, bearing, 1)];
  const coords = ring.map(lonLat);
  return [...coords, lonLat(ring[0] ?? s.start)];
}

const REF = /^(notes|regions)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** A saved ref, only if it names a note or region by UUID: a damaged state file can never point anywhere else. */
function parseRef(ref: unknown): [FreeboardType, string] | null {
  const m = typeof ref === 'string' ? REF.exec(ref) : null;
  return m === null ? null : [m[1] as FreeboardType, m[2] ?? ''];
}

const isGone = (e: unknown): boolean =>
  (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ENOENT') ||
  /not found/i.test(e instanceof Error ? e.message : String(e));

export function createFreeboardWriter(resources: FreeboardResources, state: FreeboardState): FreeboardWriter {
  // One write or clear at a time: each loads, changes and saves the whole state, so overlapping runs
  // would lose each other's refs and leave flags on the chart that nothing removes.
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => undefined);
    return run;
  };

  /** Delete a route's refs; returns those that couldn't be deleted for a reason other than "already gone". */
  async function remove(refs: readonly unknown[]): Promise<string[]> {
    const kept: string[] = [];
    for (const ref of refs) {
      const parsed = parseRef(ref);
      if (parsed === null) continue;
      try {
        await resources.delete(...parsed);
      } catch (e) {
        if (!isGone(e)) kept.push(`${parsed[0]}/${parsed[1]}`);
      }
    }
    return kept;
  }

  return {
    write: (a) =>
      exclusive(async () => {
        const all = await state.load();
        const written = await remove(all[a.routeId] ?? []);
        try {
          const best = a.ranking.find((r) => r.rank === 1)?.departure;
          const departure = a.departures.find((d) => d.summary.departure === best);
          for (const s of departure?.segments ?? []) {
            if (!isFlagged(s)) continue;
            const name = label(s);
            const description = describe(a, s);
            const noteId = randomUUID();
            const regionId = randomUUID();
            await resources.set('regions', regionId, {
              name,
              description,
              feature: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [corridor(s)] }, properties: {} },
            });
            written.push(`regions/${regionId}`);
            // The server's note schema uses title; older clients read name.
            await resources.set('notes', noteId, {
              title: name,
              name,
              description,
              position: { latitude: s.mid.lat, longitude: s.mid.lon },
              href: `/resources/regions/${regionId}`,
            });
            written.push(`notes/${noteId}`);
          }
        } finally {
          // Whatever was written, even before a failure, is recorded so the next run removes it.
          await state.save({ ...all, [a.routeId]: written });
        }
      }),

    clear: (routeId) =>
      exclusive(async () => {
        const all = await state.load();
        const kept = await remove(all[routeId] ?? []);
        const { [routeId]: _, ...rest } = all;
        await state.save(kept.length > 0 ? { ...rest, [routeId]: kept } : rest);
      }),
  };
}
