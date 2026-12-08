/**
 * Runs one assessment end to end: route → segments → forecast for every midpoint over
 * [earliest departure, latest departure + maxPassageHours] → assessRoute → stored document.
 */
import { randomUUID } from "node:crypto";
import { assessRoute } from "../core/assess";
import { DISCOMFORT_SOURCE } from "../core/discomfort";
import { distanceM } from "../core/geo";
import { HAZARD_SOURCE } from "../core/hazards";
import { isRouteError, segmentRoute } from "../core/segment";
import { resolveThresholds, type Preset } from "../core/thresholds";
import type { LatLon } from "../core/types";
import type { ForecastMeta, SeaStateSource } from "../sources/SeaStateSource";
import type { FreeboardWriter } from "./freeboard";
import {
  MAX_DEPARTURES,
  overridesToSi,
  retiredOverrideWarnings,
  toAssessConfig,
  type BoatSourcesRead,
  type PluginSettings,
  type UserThresholds,
} from "./settings";
import { SCHEMA_VERSION, type Assessment, type AssessmentStore } from "./store";

const HOUR_MS = 3_600_000;
/** Segments per route: about 1000 nm at the default 5 nm segments, and a fair day's work for a Pi. */
export const MAX_SEGMENTS = 1000;
const PRESETS: readonly string[] = ["conservative", "moderate", "bold"];

/** An error with the HTTP status the REST layer should answer with. */
export type ServiceError = Error & { readonly name: "ServiceError"; readonly status: 400 | 404 | 429 | 500 | 502 | 503 };

export const serviceError = (status: ServiceError["status"], message: string): ServiceError =>
  Object.assign(new Error(message), { name: "ServiceError" as const, status });

export const isServiceError = (e: unknown): e is ServiceError => e instanceof Error && e.name === "ServiceError";

export interface AssessRequest {
  routeId: string;
  /** ISO 8601. Defaults to now + each of the departureOffsetsHours setting. */
  departures?: string[];
  /** Over the settings: the preset replaces theirs, the overrides (user units) are merged over theirs. */
  tolerance?: { preset?: Preset; overrides?: Partial<UserThresholds> };
}

export interface AssessmentService {
  assess(req: AssessRequest): Promise<Assessment>;
  /**
   * Draw one departure of a stored assessment on the chart, replacing that route's earlier notes.
   * The setting is checked before the lookups on purpose: with drawing off no request can succeed, and the 400
   * tells the user what to change.
   */
  showOnChart(assessmentId: string, departureIso: string): Promise<void>;
  /** Remove a route's notes from the chart. Allowed with drawing turned off, so stale notes can always go. */
  clearChart(routeId: string): Promise<void>;
}

export interface ServiceDeps {
  getRoute(id: string): Promise<{ name: string | null; points: LatLon[] } | undefined>;
  source: SeaStateSource;
  store: AssessmentStore;
  settings: () => PluginSettings;
  polarText: () => string | null;
  /** The boat's Signal K figures, chosen model and their warnings; called once per assessment. */
  boatSources: () => BoatSourcesRead;
  now: () => number;
  freeboard: FreeboardWriter;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** "2026-12-03T06:00:00.000Z" → "2026-12-03 06:00 UTC". */
const fmtRun = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

export function advisoryText(meta: ForecastMeta): string {
  const runs = meta.runs.map((r) => {
    if (r.runTime === null) return `${r.model} (run time unknown)`;
    return `${r.model} run ${r.approximate ? "about " : ""}${fmtRun(r.runTime)}`;
  });
  return `Advisory only. Based on the ${meta.provider} forecast: ${runs.join(", ")}. ` + "Thresholds are provisional rules of thumb.";
}

function departureTimes(req: AssessRequest, settings: PluginSettings, nowMs: number): number[] {
  const given: unknown = req.departures;
  if (given === undefined) return settings.departureOffsetsHours.map((h) => nowMs + h * HOUR_MS);
  if (!Array.isArray(given) || given.length === 0) {
    throw serviceError(400, "departures must be a non-empty list of ISO 8601 times");
  }
  if (given.length > MAX_DEPARTURES) {
    throw serviceError(400, `at most ${MAX_DEPARTURES} departures at a time, got ${given.length}`);
  }
  return given.map((d: unknown) => {
    const ms = typeof d === "string" ? Date.parse(d) : Number.NaN;
    if (!Number.isFinite(ms)) throw serviceError(400, `departure ${JSON.stringify(d)} is not an ISO 8601 time`);
    return ms;
  });
}

/** How many segments segmentRoute would make, without making them. */
function segmentCount(points: readonly LatLon[], maxLengthM: number): number {
  return points.slice(1).reduce((n, b, i) => {
    const a = points[i];
    return a === undefined ? n : n + Math.ceil(distanceM(a, b) / maxLengthM);
  }, 0);
}

/** Run a step, answering any error it throws with this status and the error's message. */
const failingWith = <T>(status: ServiceError["status"], step: () => T): T => {
  try {
    return step();
  } catch (e) {
    throw serviceError(status, message(e));
  }
};

const failingWithAsync = async <T>(status: ServiceError["status"], step: () => Promise<T>): Promise<T> => {
  try {
    return await step();
  } catch (e) {
    throw serviceError(status, message(e));
  }
};

/** The midpoint of each segment; a route the segmenter rejects is the request's fault. */
const midpointsOf = (points: LatLon[], maxLengthM: number): LatLon[] => {
  try {
    return segmentRoute(points, maxLengthM).map((s) => s.mid);
  } catch (e) {
    if (isRouteError(e)) throw serviceError(400, e.message);
    throw e;
  }
};

export function createService(deps: ServiceDeps): AssessmentService {
  // One assessment at a time: a Pi has one CPU to spare and Open-Meteo has rate limits. A double click or
  // a second device gets a clear answer instead of doubling the work.
  // eslint-disable-next-line functional/no-let -- plugin lifetime state
  let busy = false;

  return {
    async assess(req) {
      if (busy) throw serviceError(429, "An assessment is already running; try again when it finishes");
      busy = true;
      try {
        return await assessOne(req);
      } finally {
        busy = false;
      }
    },

    async showOnChart(assessmentId, departureIso) {
      if (!deps.settings().writeFreeboard) {
        throw serviceError(400, "Drawing on the chart is turned off in the plugin settings");
      }
      const assessment = await deps.store.get(assessmentId);
      if (assessment === undefined) throw serviceError(404, `No assessment "${assessmentId}"`);
      const wanted = Date.parse(departureIso);
      if (!Number.isFinite(wanted)) {
        throw serviceError(400, `departure ${JSON.stringify(departureIso)} is not an ISO 8601 time`);
      }
      if (!assessment.departures.some((d) => Date.parse(d.summary.departure) === wanted)) {
        throw serviceError(404, `Assessment "${assessmentId}" has no departure at ${departureIso}`);
      }
      await deps.freeboard.write(assessment, departureIso);
    },

    clearChart: (routeId) => deps.freeboard.clear(routeId),
  };

  async function assessOne(req: AssessRequest): Promise<Assessment> {
    const routeId: unknown = (req as Partial<AssessRequest> | null)?.routeId;
    if (typeof routeId !== "string" || routeId === "") throw serviceError(400, "routeId is required");

    // Settings first: if they are broken it's the server's problem, not the request's.
    const settings = deps.settings();
    const base = failingWith(500, () => toAssessConfig(settings, deps.polarText(), deps.boatSources()));

    const preset: unknown = req.tolerance?.preset ?? settings.tolerance.preset;
    if (typeof preset !== "string" || !PRESETS.includes(preset)) {
      throw serviceError(400, `tolerance.preset must be one of ${PRESETS.join(", ")}, got ${JSON.stringify(preset)}`);
    }
    const requested: unknown = req.tolerance?.overrides;
    if (requested !== undefined && (typeof requested !== "object" || requested === null || Array.isArray(requested))) {
      throw serviceError(400, `tolerance.overrides must be an object, got ${JSON.stringify(requested)}`);
    }
    const { overrides, retiredWarnings, thresholds } = failingWith(400, () => {
      const overrides = overridesToSi({ ...settings.tolerance.overrides, ...req.tolerance?.overrides });
      // Settings already warned about their own retired keys (in base.warnings); only the request's new ones are added.
      const retiredWarnings = retiredOverrideWarnings(req.tolerance?.overrides).filter((w) => !base.warnings.includes(w));
      return { overrides, retiredWarnings, thresholds: resolveThresholds(preset as Preset, overrides) };
    });
    const config = { ...base.config, thresholds };

    const nowMs = deps.now();
    const departuresMs = departureTimes(req, settings, nowMs);

    const route = await deps.getRoute(routeId);
    if (route === undefined) throw serviceError(404, `No route "${routeId}"`);

    const count = segmentCount(route.points, config.segmentMaxLengthM);
    if (count > MAX_SEGMENTS) {
      const nm = Number((config.segmentMaxLengthM / 1852).toFixed(2));
      throw serviceError(
        400,
        `Route needs ${count} segments at ${nm} nm; at most ${MAX_SEGMENTS}. ` + "Split the route, or use longer segments (segmentMaxNm).",
      );
    }

    const mids = midpointsOf(route.points, config.segmentMaxLengthM);

    const grid = await failingWithAsync(502, () =>
      deps.source.prepare(mids, {
        startMs: Math.min(...departuresMs),
        endMs: Math.max(...departuresMs) + settings.maxPassageHours * HOUR_MS,
      }),
    );

    const result = assessRoute(route.points, departuresMs, config, grid.lookup);
    const assessment: Assessment = {
      schemaVersion: SCHEMA_VERSION,
      id: randomUUID(),
      routeId,
      routeName: route.name,
      createdAt: new Date(nowMs).toISOString(),
      inputs: {
        departures: departuresMs.map((ms) => new Date(ms).toISOString()),
        preset: preset as Preset,
        overrides,
        boat: settings.boat,
      },
      forecast: grid.meta,
      advisory: advisoryText(grid.meta),
      warnings: [...base.warnings, ...retiredWarnings],
      boat: config.boat,
      sources: { hazards: { ...HAZARD_SOURCE }, discomfort: { ...DISCOMFORT_SOURCE } },
      departures: result.departures,
    };

    await deps.store.save(assessment);
    return assessment;
  }
}
