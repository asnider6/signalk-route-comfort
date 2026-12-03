/**
 * Runs one assessment end to end (design §7, §15.12): route → segments → forecast for every midpoint over
 * [earliest departure, latest departure + maxPassageHours] → assessRoute → stored document.
 */
import { randomUUID } from 'node:crypto';
import { assessRoute } from '../core/assess';
import { RouteError, segmentRoute } from '../core/segment';
import { resolveThresholds, type Preset } from '../core/thresholds';
import type { LatLon } from '../core/types';
import type { ForecastMeta, SeaStateSource } from '../sources/SeaStateSource';
import type { FreeboardWriter } from './freeboard';
import { overridesToSi, toAssessConfig, type PluginSettings, type UserThresholds } from './settings';
import type { Assessment, AssessmentStore } from './store';

const HOUR_MS = 3_600_000;
/** Each departure is a full timeline; a dozen is plenty to compare and keeps a Pi responsive. */
export const MAX_DEPARTURES = 12;
const PRESETS: readonly string[] = ['conservative', 'moderate', 'bold'];

/** An error with the HTTP status the REST layer should answer with. */
export class ServiceError extends Error {
  override name = 'ServiceError';
  constructor(
    readonly status: 400 | 404 | 500 | 502 | 503,
    message: string,
  ) {
    super(message);
  }
}

export interface AssessRequest {
  routeId: string;
  /** ISO 8601. Defaults to now + each of the departureOffsetsHours setting. */
  departures?: string[];
  /** Over the settings: the preset replaces theirs, the overrides (user units) are merged over theirs. */
  tolerance?: { preset?: Preset; overrides?: Partial<UserThresholds> };
}

export interface AssessmentService {
  assess(req: AssessRequest): Promise<Assessment>;
}

export interface ServiceDeps {
  getRoute(id: string): Promise<{ name: string | null; points: LatLon[] } | undefined>;
  source: SeaStateSource;
  store: AssessmentStore;
  settings: () => PluginSettings;
  polarText: () => string | null;
  now: () => number;
  freeboard?: FreeboardWriter;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** "2026-12-03T06:00:00.000Z" → "2026-12-03 06:00 UTC". */
const fmtRun = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

export function advisoryText(meta: ForecastMeta): string {
  const runs = meta.runs.map((r) => {
    if (r.runTime === null) return `${r.model} (run time unknown)`;
    return `${r.model} run ${r.approximate ? 'about ' : ''}${fmtRun(r.runTime)}`;
  });
  return (
    `Advisory only. Based on the ${meta.provider} forecast: ${runs.join(', ')}. ` +
    'Thresholds are provisional rules of thumb.'
  );
}

function departureTimes(req: AssessRequest, settings: PluginSettings, nowMs: number): number[] {
  const given: unknown = req.departures;
  if (given === undefined) return settings.departureOffsetsHours.map((h) => nowMs + h * HOUR_MS);
  if (!Array.isArray(given) || given.length === 0) {
    throw new ServiceError(400, 'departures must be a non-empty list of ISO 8601 times');
  }
  if (given.length > MAX_DEPARTURES) {
    throw new ServiceError(400, `at most ${MAX_DEPARTURES} departures at a time, got ${given.length}`);
  }
  return given.map((d: unknown) => {
    const ms = typeof d === 'string' ? Date.parse(d) : Number.NaN;
    if (!Number.isFinite(ms)) throw new ServiceError(400, `departure ${JSON.stringify(d)} is not an ISO 8601 time`);
    return ms;
  });
}

export function createService(deps: ServiceDeps): AssessmentService {
  return {
    async assess(req) {
      const routeId: unknown = (req as Partial<AssessRequest> | null)?.routeId;
      if (typeof routeId !== 'string' || routeId === '') throw new ServiceError(400, 'routeId is required');

      // Settings first: if they are broken it's the server's problem, not the request's.
      const settings = deps.settings();
      let base: ReturnType<typeof toAssessConfig>;
      try {
        base = toAssessConfig(settings, deps.polarText());
      } catch (e) {
        throw new ServiceError(500, message(e));
      }

      const preset: unknown = req.tolerance?.preset ?? settings.tolerance.preset;
      if (typeof preset !== 'string' || !PRESETS.includes(preset)) {
        throw new ServiceError(400, `tolerance.preset must be one of ${PRESETS.join(', ')}, got ${JSON.stringify(preset)}`);
      }
      let overrides: ReturnType<typeof overridesToSi>;
      let thresholds: ReturnType<typeof resolveThresholds>;
      try {
        overrides = overridesToSi({ ...settings.tolerance.overrides, ...req.tolerance?.overrides });
        thresholds = resolveThresholds(preset as Preset, overrides);
      } catch (e) {
        throw new ServiceError(400, message(e));
      }
      const config = { ...base.config, thresholds };

      const nowMs = deps.now();
      const departuresMs = departureTimes(req, settings, nowMs);

      const route = await deps.getRoute(routeId);
      if (route === undefined) throw new ServiceError(404, `No route "${routeId}"`);

      let mids: LatLon[];
      try {
        mids = segmentRoute(route.points, config.segmentMaxLengthM).map((s) => s.mid);
      } catch (e) {
        if (e instanceof RouteError) throw new ServiceError(400, e.message);
        throw e;
      }

      let grid: Awaited<ReturnType<SeaStateSource['prepare']>>;
      try {
        grid = await deps.source.prepare(mids, {
          startMs: Math.min(...departuresMs),
          endMs: Math.max(...departuresMs) + settings.maxPassageHours * HOUR_MS,
        });
      } catch (e) {
        throw new ServiceError(502, message(e));
      }

      const result = assessRoute(route.points, departuresMs, config, grid.lookup);
      const assessment: Assessment = {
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
        warnings: [...base.warnings],
        departures: result.departures,
        ranking: result.ranking,
      };

      if (settings.writeFreeboard && deps.freeboard !== undefined) {
        try {
          await deps.freeboard.write(assessment);
        } catch (e) {
          // Freeboard is a convenience: the assessment stands without it.
          assessment.warnings.push(`Could not write to Freeboard: ${message(e)}`);
        }
      }
      await deps.store.save(assessment);
      return assessment;
    },
  };
}
