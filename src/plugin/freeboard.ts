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
  write(a: Assessment): Promise<void>;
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

export function createFreeboardWriter(resources: FreeboardResources, state: FreeboardState): FreeboardWriter {
  return {
    async write(a) {
      const all = await state.load();

      // Clear what the last assessment of this route drew. Something already deleted by hand is fine.
      for (const ref of all[a.routeId] ?? []) {
        const [type, id] = ref.split('/') as [FreeboardType, string];
        await resources.delete(type, id).catch(() => undefined);
      }

      const best = a.ranking.find((r) => r.rank === 1)?.departure;
      const departure = a.departures.find((d) => d.summary.departure === best);
      const written: string[] = [];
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
        await resources.set('notes', noteId, {
          name,
          description,
          position: { latitude: s.mid.lat, longitude: s.mid.lon },
          href: `/resources/regions/${regionId}`,
        });
        written.push(`notes/${noteId}`);
      }
      await state.save({ ...all, [a.routeId]: written });
    },
  };
}
