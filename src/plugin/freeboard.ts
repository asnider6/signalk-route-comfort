/**
 * Optional Freeboard notes and regions for flagged segments (design §10), drawn only when asked for and
 * only if writeFreeboard is set. One departure is drawn at a time; drawing a route again replaces its notes.
 * Only `notes` and `regions` are ever written: never routes, waypoints or anything on the course.
 */
import { randomUUID } from 'node:crypto';
import { destinationPoint, initialBearingRad } from '../core/geo';
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, LEVEL_RANK } from '../core/discomfort';
import { HAZARD_LABEL, SEVERITY_RANK } from '../core/hazards';
import type { SegmentReport } from '../core/report';
import type { LatLon } from '../core/types';
import { M_PER_NM } from '../core/units';
import type { Assessment } from './store';

export interface FreeboardWriter {
  /** Replace the route's flags with those of this assessment's departure. */
  write(a: Assessment, departureIso: string): Promise<void>;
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

/** "2026-12-03T06:00:00.000Z" → "2026-12-03 06:00 UTC". */
const utc = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

const recommendedOf = (s: SegmentReport): SegmentReport['options'][number] | undefined => s.options[s.recommended];

const isHigh = (level: string): boolean => level === 'high';

/** A segment is drawn when the recommended option has any hazard, or any kind of discomfort at high. */
const isFlagged = (s: SegmentReport): boolean => {
  const o = recommendedOf(s);
  return o !== undefined && (o.hazards.length > 0 || DISCOMFORT_KINDS.some((k) => isHigh(o.discomfort[k].level)));
};

/**
 * A gap: no forecast for the segment, or nothing known about its discomfort and no hazard found. A chart with
 * no mark over a gap reads as calm.
 */
const isGap = (s: SegmentReport): boolean => {
  const o = recommendedOf(s);
  return o === undefined || (o.hazards.length === 0 && DISCOMFORT_KINDS.every((k) => o.discomfort[k].level === 'unknown'));
};

const HOUR_MS = 3_600_000;

/** Whole hours, or "under 1 h" when it rounds to 0: the same rule as the headline's unknown-hours text. */
const hoursPhrase = (hours: number): string => (Math.round(hours) >= 1 ? `${Math.round(hours)} h` : 'under 1 h');

/** Runs of consecutive gap segments, in order. */
const gapRuns = (segments: readonly SegmentReport[]): readonly (readonly SegmentReport[])[] =>
  segments.reduce<readonly (readonly SegmentReport[])[]>((runs, s, i) => {
    if (!isGap(s)) return runs;
    const previous = segments[i - 1];
    const last = runs[runs.length - 1];
    return previous !== undefined && isGap(previous) && last !== undefined
      ? [...runs.slice(0, -1), [...last, s]]
      : [...runs, [s]];
  }, []);

const gapDescription = (a: Assessment, departureIso: string, run: readonly SegmentReport[]): string => {
  const hours = run.reduce((sum, s) => sum + (Date.parse(s.endTime) - Date.parse(s.startTime)) / HOUR_MS, 0);
  const first = (run[0]?.index ?? 0) + 1;
  const last = (run[run.length - 1]?.index ?? 0) + 1;
  const where = first === last ? `segment ${first}` : `segments ${first}\u2013${last}`;
  return `${a.routeName ?? 'Route'}, departure ${utc(departureIso)}. No forecast for ${hoursPhrase(hours)}, ${where}.`;
};

/** "Safety warning: strong wind, breaking seas", or else "Discomfort high: heel". */
function label(s: SegmentReport): string {
  const o = recommendedOf(s);
  if (o === undefined) return '';
  const worst = o.hazards.reduce<'caution' | 'warning'>(
    (w, h) => (SEVERITY_RANK[h.severity] > SEVERITY_RANK[w] ? h.severity : w),
    'caution',
  );
  const high = DISCOMFORT_KINDS.filter((k) => isHigh(o.discomfort[k].level)).map((k) => DISCOMFORT_LABEL[k]);
  return o.hazards.length > 0
    ? `Safety ${worst}: ${o.hazards.map((h) => HAZARD_LABEL[h.kind]).join(', ')}`
    : `Discomfort high: ${high.join(', ')}`;
}

function describe(a: Assessment, departureIso: string, s: SegmentReport): string {
  const o = recommendedOf(s);
  const hazards = (o?.hazards ?? []).map((h) => `${h.severity}: ${h.reason}`);
  const discomfort = DISCOMFORT_KINDS.filter((k) => LEVEL_RANK[o?.discomfort[k].level ?? 'none'] >= LEVEL_RANK.moderate).map(
    (k) => `${DISCOMFORT_LABEL[k]} ${o?.discomfort[k].level ?? ''}`,
  );
  const parts = [
    `${a.routeName ?? 'Route'}, departure ${utc(departureIso)}, segment ${s.index + 1}, ETA ${utc(s.startTime)}.`,
    o?.onBoard ?? '',
    hazards.length > 0 ? `Hazards: ${hazards.join('; ')}.` : '',
    discomfort.length > 0 ? `Discomfort: ${discomfort.join(', ')}.` : '',
  ];
  return parts.filter((p) => p !== '').join(' ');
}

const lonLat = (p: LatLon): [number, number] => [p.lon, p.lat];

/** A closed ring CORRIDOR_HALF_WIDTH_M either side of the segment, square to its course at each end. */
function corridor(s: SegmentReport): [number, number][] {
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
    write: (a, departureIso) =>
      exclusive(async () => {
        const wanted = Date.parse(departureIso);
        const departure = a.departures.find((d) => Date.parse(d.summary.departure) === wanted);
        // Checked first, so a bad request leaves the chart as it was.
        if (departure === undefined) throw new Error(`Assessment has no departure at ${departureIso}`);
        const when = departure.summary.departure;
        const all = await state.load();
        const written = await remove(all[a.routeId] ?? []);
        try {
          for (const run of gapRuns(departure.segments)) {
            const first = run[0];
            if (first === undefined) continue;
            const noteId = randomUUID();
            await resources.set('notes', noteId, {
              title: `Forecast unknown (departure ${utc(when)})`,
              name: 'Forecast unknown',
              description: gapDescription(a, when, run),
              position: { latitude: first.mid.lat, longitude: first.mid.lon },
            });
            written.push(`notes/${noteId}`);
          }
          for (const s of departure.segments.filter(isFlagged)) {
            const name = label(s);
            const description = describe(a, when, s);
            const noteId = randomUUID();
            const regionId = randomUUID();
            await resources.set('regions', regionId, {
              name,
              description,
              feature: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [corridor(s)] }, properties: {} },
            });
            written.push(`regions/${regionId}`);
            // The server's note schema uses title; older clients read name. The title says which departure.
            await resources.set('notes', noteId, {
              title: `${name} (departure ${utc(when)})`,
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
