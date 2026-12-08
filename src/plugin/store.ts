/**
 * Saved assessments: one JSON file per assessment, named by its UUID, newest `maxKept` kept.
 * Small enough for a Raspberry Pi: at most a few dozen files, read on demand.
 */
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RouteAssessment } from "../core/assess";
import type { BoatProfile } from "../core/boat";
import type { DiscomfortKind } from "../core/discomfort";
import type { HazardKind } from "../core/hazards";
import type { Preset, Thresholds } from "../core/thresholds";
import type { ForecastMeta } from "../sources/SeaStateSource";
import { SCHEMA_VERSION } from "./schemaVersion";
import type { PluginSettings } from "./settings";

export { SCHEMA_VERSION };

export interface Assessment {
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  routeId: string;
  routeName: string | null;
  createdAt: string;
  inputs: {
    departures: string[];
    preset: Preset;
    /** SI, as the rules used them. */
    overrides: Partial<Thresholds>;
    boat: PluginSettings["boat"];
  };
  forecast: ForecastMeta;
  advisory: string;
  warnings: string[];
  /** The boat as resolved for this assessment: every figure with where it came from. */
  boat: BoatProfile;
  /** Where each hazard and discomfort rule comes from, once for the whole assessment rather than on every rating. */
  sources: {
    hazards: Record<HazardKind, string>;
    discomfort: Record<DiscomfortKind, string>;
  };
  departures: RouteAssessment["departures"];
}

export interface AssessmentStore {
  /** Saves, then drops the oldest beyond maxKept. */
  save(a: Assessment): Promise<void>;
  get(id: string): Promise<Assessment | undefined>;
  /** Newest first. */
  list(filter?: { routeId?: string }): Promise<Assessment[]>;
  /** False when there was nothing to delete. */
  delete(id: string): Promise<boolean>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only a UUID ever becomes a file name, so an id can't reach outside the directory. */
export const isAssessmentId = (id: string): boolean => UUID.test(id);

const isMissing = (e: unknown): boolean => typeof e === "object" && e !== null && (e as { code?: unknown }).code === "ENOENT";

/** Enough of a shape check that one stray file can't break listing, sorting or pruning. */
function looksLikeAssessment(doc: unknown): doc is Assessment {
  if (typeof doc !== "object" || doc === null) return false;
  const d = doc as Record<string, unknown>;
  return d.schemaVersion === SCHEMA_VERSION && typeof d.id === "string" && typeof d.routeId === "string" && typeof d.createdAt === "string";
}

/**
 * Saved by an earlier version: no schema version at all (the first format) or a lower one. A higher one is a newer
 * plugin's file, which this version cannot read but must not delete.
 */
const savedByOlderVersion = (doc: unknown): boolean => {
  if (typeof doc !== "object" || doc === null) return false;
  const v = (doc as Record<string, unknown>).schemaVersion;
  return v === undefined || (typeof v === "number" && v < SCHEMA_VERSION);
};

export function createStore(dir: string, maxKept = 50, debug: (message: string) => void = () => undefined): AssessmentStore {
  const file = (id: string): string => join(dir, `${id}.json`);

  async function read(id: string): Promise<Assessment | undefined> {
    try {
      const doc: unknown = JSON.parse(await readFile(file(id), "utf8"));
      return looksLikeAssessment(doc) ? doc : undefined;
    } catch (e) {
      if (isMissing(e) || e instanceof SyntaxError) return undefined;
      throw e;
    }
  }

  async function ids(): Promise<string[]> {
    try {
      return (await readdir(dir))
        .filter((f) => f.endsWith(".json"))
        .map((f) => f.slice(0, -5))
        .filter(isAssessmentId);
    } catch (e) {
      if (isMissing(e)) return [];
      throw e;
    }
  }

  async function list(filter: { routeId?: string } = {}): Promise<Assessment[]> {
    const all = (await Promise.all((await ids()).map(read))).filter((a): a is Assessment => a !== undefined);
    return all
      .filter((a) => filter.routeId === undefined || a.routeId === filter.routeId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }

  /**
   * Files saved by an older version, which parse but which nothing can read: removed on save so they don't pile up.
   * Files from a newer version are left alone.
   */
  async function removeOtherSchemas(): Promise<void> {
    const parsed = await Promise.all(
      (await ids()).map(async (id) => {
        try {
          return { id, doc: JSON.parse(await readFile(file(id), "utf8")) as unknown };
        } catch (e) {
          // Damaged or already gone: not ours to judge. Anything else is a real failure.
          if (isMissing(e) || e instanceof SyntaxError) return undefined;
          throw e;
        }
      }),
    );
    const stale = parsed.flatMap((p) => (p !== undefined && savedByOlderVersion(p.doc) ? [p.id] : []));
    await Promise.all(stale.map(remove));
    if (stale.length > 0) debug(`removed ${stale.length} ${stale.length === 1 ? "assessment" : "assessments"} saved by an older version`);
  }

  async function remove(id: string): Promise<boolean> {
    if (!isAssessmentId(id)) return false;
    try {
      await unlink(file(id));
      return true;
    } catch (e) {
      if (isMissing(e)) return false;
      throw e;
    }
  }

  return {
    async save(a) {
      if (!isAssessmentId(a.id)) throw new Error(`"${a.id}" is not a valid assessment id`);
      await mkdir(dir, { recursive: true });
      // Write then rename, so a power cut never leaves a half-written assessment.
      const tmp = `${file(a.id)}.tmp`;
      await writeFile(tmp, JSON.stringify(a));
      await rename(tmp, file(a.id));
      await removeOtherSchemas();
      const kept = await list();
      for (const old of kept.slice(maxKept)) await remove(old.id);
    },
    get: (id) => (isAssessmentId(id) ? read(id) : Promise.resolve(undefined)),
    list,
    delete: remove,
  };
}
