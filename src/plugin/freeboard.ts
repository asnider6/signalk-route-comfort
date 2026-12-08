/**
 * Optional Freeboard notes and regions for flagged segments, drawn only when asked for and
 * only if writeFreeboard is set. One departure is drawn at a time; drawing a route again replaces its notes.
 * Only `notes` and `regions` are ever written: never routes, waypoints or anything on the course.
 */
import { randomUUID } from "node:crypto";
import { destinationPoint, initialBearingRad } from "../core/geo";
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, LEVEL_RANK } from "../core/discomfort";
import { HAZARD_LABEL, SEVERITY_RANK, SEVERITY_TITLE } from "../core/hazards";
import { asSentence, hoursPhrase } from "../core/format";
import { forecastCoverage, segmentHazards, type ForecastGap, type SegmentReport } from "../core/report";
import type { SailChange, SailSchedule } from "../core/sailSchedule";
import type { LatLon } from "../core/types";
import { M_PER_NM } from "../core/units";
import type { Assessment } from "./store";

export interface FreeboardWriter {
  /** Replace the route's flags with those of this assessment's departure. */
  write(a: Assessment, departureIso: string): Promise<void>;
  /** Remove the route's flags. */
  clear(routeId: string): Promise<void>;
}

type FreeboardType = "notes" | "regions";

/** What is written to the server's notes resource. */
export type FreeboardNote = {
  readonly title: string;
  readonly name: string;
  readonly description: string;
  readonly position: { readonly latitude: number; readonly longitude: number };
  /** A link to the region the note belongs to. */
  readonly href?: string;
};

/** What is written to the server's regions resource: a corridor around a flagged segment. */
export type FreeboardRegion = {
  readonly name: string;
  readonly description: string;
  readonly feature: {
    readonly type: "Feature";
    readonly geometry: { readonly type: "Polygon"; readonly coordinates: readonly (readonly (readonly [number, number])[])[] };
    readonly properties: Readonly<Record<string, never>>;
  };
};

export interface FreeboardResources {
  set(type: FreeboardType, id: string, value: FreeboardNote | FreeboardRegion): Promise<void>;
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

const recommendedOf = (s: SegmentReport): SegmentReport["options"][number] | undefined => s.options[s.recommended];

const isHigh = (level: string): boolean => level === "high";

/** A segment is drawn when either tack has any hazard, or the recommended option has any kind of discomfort at high. */
const isFlagged = (s: SegmentReport): boolean => {
  const o = recommendedOf(s);
  return segmentHazards(s).length > 0 || (o !== undefined && DISCOMFORT_KINDS.some((k) => isHigh(o.discomfort[k].level)));
};

const HOUR_MS = 3_600_000;

interface GapRun {
  readonly gap: ForecastGap;
  readonly segments: readonly SegmentReport[];
}

/** Runs of consecutive segments with the same kind of forecast gap (the shared gap rule), in order. */
const gapRuns = (segments: readonly SegmentReport[]): readonly GapRun[] =>
  segments.reduce<readonly GapRun[]>((runs, s, i) => {
    const gap = forecastCoverage(s);
    if (gap === "complete") return runs;
    const previous = segments[i - 1];
    const last = runs[runs.length - 1];
    return previous !== undefined && forecastCoverage(previous) === gap && last !== undefined
      ? [...runs.slice(0, -1), { gap, segments: [...last.segments, s] }]
      : [...runs, { gap, segments: [s] }];
  }, []);

/** The note's name for each kind of gap. */
const GAP_NAME: Readonly<Record<ForecastGap, string>> = {
  missing: "Forecast unknown",
  noSeaState: "Sea state unknown",
  noWaveDirections: "Wave directions unknown",
};

const GAP_NOTE: Readonly<Record<ForecastGap, (hours: string, where: string) => string>> = {
  missing: (h, w) => `No forecast for ${h}, ${w}.`,
  noSeaState: (h, w) => `Sea state unknown for ${h}, ${w}: only the wind checks ran.`,
  noWaveDirections: (h, w) => `Wave directions unknown for ${h}, ${w}: only the wind and sea height checks ran.`,
};

const gapDescription = (a: Assessment, departureIso: string, run: GapRun): string => {
  const hours = run.segments.reduce((sum, s) => sum + (Date.parse(s.endTime) - Date.parse(s.startTime)) / HOUR_MS, 0);
  const first = (run.segments[0]?.index ?? 0) + 1;
  const last = (run.segments[run.segments.length - 1]?.index ?? 0) + 1;
  const where = first === last ? `segment ${first}` : `segments ${first}\u2013${last}`;
  return `${a.routeName ?? "Route"}, departure ${utc(departureIso)}. ${GAP_NOTE[run.gap](hoursPhrase(hours), where)}`;
};

/** "Safety warning: strong wind, breaking seas", or else "Discomfort high: heel". */
function label(s: SegmentReport): string {
  const o = recommendedOf(s);
  if (o === undefined) return "";
  const hazards = segmentHazards(s);
  const worst = hazards.reduce<"caution" | "warning">((w, h) => (SEVERITY_RANK[h.severity] > SEVERITY_RANK[w] ? h.severity : w), "caution");
  const high = DISCOMFORT_KINDS.filter((k) => isHigh(o.discomfort[k].level)).map((k) => DISCOMFORT_LABEL[k]);
  return hazards.length > 0
    ? `${SEVERITY_TITLE[worst]}: ${hazards.map((h) => HAZARD_LABEL[h.kind]).join(", ")}`
    : `Discomfort high: ${high.join(", ")}`;
}

function describe(a: Assessment, departureIso: string, s: SegmentReport): string {
  const o = recommendedOf(s);
  const hazards = segmentHazards(s).map((h) => `${h.otherTackOnly ? "on the other tack, " : ""}${h.severity}: ${h.reason}`);
  const discomfort = DISCOMFORT_KINDS.filter((k) => LEVEL_RANK[o?.discomfort[k].level ?? "none"] >= LEVEL_RANK.moderate).map(
    (k) => `${DISCOMFORT_LABEL[k]} ${o?.discomfort[k].level ?? ""}`,
  );
  const parts = [
    `${a.routeName ?? "Route"}, departure ${utc(departureIso)}, segment ${s.index + 1}, ETA ${utc(s.startTime)}.`,
    o?.onBoard ?? "",
    hazards.length > 0 ? asSentence(`Hazards: ${hazards.join("; ")}`) : "",
    discomfort.length > 0 ? `Discomfort: ${discomfort.join(", ")}.` : "",
  ];
  return parts.filter((p) => p !== "").join(" ");
}

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** One note per sail change: which departure and segment, time (UTC), reason, flags with their numbers, and the earlier time suggested before dusk if any. */
function sailChangeNote(a: Assessment, departureIso: string, plan: SailSchedule, change: SailChange, s: SegmentReport): FreeboardNote {
  const stepName = plan.steps[change.toStep]?.name ?? `step ${change.toStep + 1}`;
  const title = `${change.kind === "reef" ? "Reef" : "Shake out"}: ${stepName}`;
  const parts = [
    `${a.routeName ?? "Route"}, departure ${utc(departureIso)}, segment ${s.index + 1}.`,
    `${utc(change.atIso)}.`,
    asSentence(change.reason),
    change.flags.length > 0 ? asSentence(capitalized(change.flags.map((f) => f.text).join("; "))) : "",
    change.suggestedAtIso !== null ? `Suggested earlier, at ${utc(change.suggestedAtIso)}, before dusk.` : "",
  ];
  return {
    title,
    name: title,
    description: parts.filter((p) => p !== "").join(" "),
    position: { latitude: s.mid.lat, longitude: s.mid.lon },
  };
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
  const m = typeof ref === "string" ? REF.exec(ref) : null;
  return m === null ? null : [m[1] as FreeboardType, m[2] ?? ""];
}

const isGone = (e: unknown): boolean =>
  (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "ENOENT") ||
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
            const first = run.segments[0];
            if (first === undefined) continue;
            const noteId = randomUUID();
            await resources.set("notes", noteId, {
              title: `${GAP_NAME[run.gap]} (departure ${utc(when)})`,
              name: GAP_NAME[run.gap],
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
            await resources.set("regions", regionId, {
              name,
              description,
              feature: { type: "Feature", geometry: { type: "Polygon", coordinates: [corridor(s)] }, properties: {} },
            });
            written.push(`regions/${regionId}`);
            // The server's note schema uses title; older clients read name. The title says which departure.
            await resources.set("notes", noteId, {
              title: `${name} (departure ${utc(when)})`,
              name,
              description,
              position: { latitude: s.mid.lat, longitude: s.mid.lon },
              href: `/resources/regions/${regionId}`,
            });
            written.push(`notes/${noteId}`);
          }
          for (const change of departure.sailPlan.changes) {
            const s = departure.segments.find((seg) => seg.index === change.segmentIndex);
            if (s === undefined) continue;
            const noteId = randomUUID();
            await resources.set("notes", noteId, sailChangeNote(a, when, departure.sailPlan, change, s));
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
