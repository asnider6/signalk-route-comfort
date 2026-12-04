import { describe, expect, it } from "vitest";
import { LARGEST_WAVE_FACTOR } from "../../src/core/conditions";
import { degToRad, knToMps } from "../../src/core/units";
import type { WaveSystem } from "../../src/core/types";
import { PS37_CAT_B, record } from "../helpers/records";

const swell = (
  heightM: number,
  periodS: number,
  fromDeg: number,
): WaveSystem => ({
  kind: "primarySwell",
  heightM,
  periodS,
  fromRad: degToRad(fromDeg),
});

const first = <T>(xs: readonly T[] | null): T => {
  if (xs === null || xs[0] === undefined)
    throw new Error("expected a first item");
  return xs[0];
};

/** JSON.stringify turns NaN and Infinity into null, so reject them by name instead. */
const stringifyFinite = (value: unknown): string =>
  JSON.stringify(value, (key, v: unknown) => {
    if (typeof v === "number" && !Number.isFinite(v))
      throw new Error(`non-finite number at "${key}"`);
    return v;
  });

describe("buildConditions waves", () => {
  it("derives length, largest wave and down-wave speed for a head sea", () => {
    const w = first(record({ waves: [swell(2.73, 10.3, 0)] }).waves);
    expect(LARGEST_WAVE_FACTOR).toBe(1.86);
    expect(w.lambdaOverLwl).toBeCloseTo(165.6 / 8.46, 1);
    expect(w.largestWaveM).toBeCloseTo(5.078, 3);
    expect(w.largestOverLoa).toBeCloseTo(5.078 / 11.25, 3);
    expect(w.surfRidingSpeedMps).toBeNull();
    expect(w.downWaveSpeedMps).toBeCloseTo(-2.5, 6);
    expect(w.teOverRoll).toBeCloseTo((w.encounterPeriodS ?? NaN) / 2.736, 2);
  });

  it("gives the surf-riding speed for a stern sea", () => {
    const w = first(record({ waves: [swell(2.73, 10.3, 180)] }).waves);
    expect(w.surfRidingSpeedMps).toBeCloseTo(2.6934, 4);
    expect(w.downWaveSpeedMps).toBeCloseTo(2.5, 6);
  });

  it("totals systems as the root of the sum of squares", () => {
    const r = record({ waves: [swell(3, 9, 0), swell(4, 9, 90)] });
    expect(r.totalHsM).toBeCloseTo(5, 9);
    expect(r.envelope.hsRatio).toBeNull();
    expect(
      record({ waves: [swell(3, 9, 0), swell(4, 9, 90)], boat: PS37_CAT_B })
        .envelope.hsRatio,
    ).toBeCloseTo(1.25, 9);
  });

  it("leaves out a system below the minimum but counts it in the total", () => {
    const r = record({ waves: [swell(3, 9, 0), swell(0.2, 5, 90)] });
    expect(r.waves).toHaveLength(1);
    expect(r.totalHsM).toBeCloseTo(Math.sqrt(9 + 0.04), 9);
  });

  it("uses the combined height when there is no breakdown", () => {
    const r = record({ waves: null, combinedHsM: 2.1 });
    expect(r.waves).toBeNull();
    expect(r.combinedOnly).toEqual({ hsM: 2.1, source: null });
    expect(r.totalHsM).toBe(2.1);
  });

  it("has no wave data at all", () => {
    const r = record({ waves: null, combinedHsM: null });
    expect(r.totalHsM).toBeNull();
    expect(r.combinedOnly).toBeNull();
    expect(r.envelope.hsRatio).toBeNull();
  });

  it("the finite check fails on a NaN", () => {
    const r = record({ waves: [swell(2, 10.3, 0)] });
    expect(() => stringifyFinite({ ...r, totalHsM: NaN })).toThrow(
      'non-finite number at "totalHsM"',
    );
  });

  it("has null encounter period and ratio when riding with the wave, and serialises without NaN", () => {
    const r = record({
      waves: [swell(2, 10.3, 180)],
      option: { boatSpeedMps: (9.80665 * 10.3) / (2 * Math.PI) },
    });
    const w = first(r.waves);
    expect(w.encounterPeriodS).toBeNull();
    expect(w.teOverRoll).toBeNull();
    expect(() => stringifyFinite(r)).not.toThrow();
    expect(Number.isFinite(w.downWaveSpeedMps)).toBe(true);
  });
});

describe("buildConditions wind", () => {
  it("computes force, point of sail and apparent wind", () => {
    const r = record({
      wind: { twsMps: knToMps(26), twdRad: degToRad(40) },
      option: { twaRad: degToRad(40) },
      boat: PS37_CAT_B,
    });
    expect(r.wind?.beaufort).toBe(6);
    expect(r.wind?.pointOfSail).toBe("closeHauled");
    expect(r.wind?.twaRad).toBeCloseTo(degToRad(40), 9);
    expect(r.wind?.awsMps).toBeGreaterThan(r.wind?.twsMps ?? Infinity);
    expect(r.envelope.beaufortMargin).toBe(2);
  });

  it("is null without wind", () => {
    const r = record({ wind: { twsMps: null }, boat: PS37_CAT_B });
    expect(r.wind).toBeNull();
    expect(r.envelope.beaufortMargin).toBeNull();
  });

  it("keeps a null gust inside the wind", () => {
    expect(record().wind?.gustMps).toBeNull();
  });
});
