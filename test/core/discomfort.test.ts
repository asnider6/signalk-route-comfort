import { describe, expect, it } from "vitest";
import {
  DISCOMFORT_KINDS,
  DISCOMFORT_LABEL,
  LEVEL_RANK,
  evaluateDiscomfort,
  type Discomfort,
  type DiscomfortKind,
} from "../../src/core/discomfort";
import { SEASICK_SOURCE } from "../../src/core/seasickness";
import { MODERATE } from "../../src/core/thresholds";
import type { WaveKind, WaveSystem } from "../../src/core/types";
import { degToRad, knToMps } from "../../src/core/units";
import { PS37_PROFILE, record, type RecordOverrides } from "../helpers/records";

const wave = (
  heightM: number,
  periodS: number,
  fromDeg: number,
  kind: WaveKind = "primarySwell",
): WaveSystem => ({ kind, heightM, periodS, fromRad: degToRad(fromDeg) });

/** Heading is 0, so 0° is ahead, 90° the beam, 180° astern. Wind from ahead by default. */
const of = (kind: DiscomfortKind, over: RecordOverrides = {}): Discomfort =>
  evaluateDiscomfort(record(over), MODERATE)[kind];

const ROLL_S = PS37_PROFILE.rollPeriodS.value;
const RUNNING: RecordOverrides["wind"] = { twsMps: 8, twdRad: Math.PI };

describe("evaluateDiscomfort: shape", () => {
  it("has the five kinds in order, with labels and level ranks", () => {
    expect(DISCOMFORT_KINDS).toEqual([
      "seasickness",
      "slamming",
      "roll",
      "heel",
      "confusedSea",
    ]);
    expect(DISCOMFORT_LABEL.roll).toBe("rolling");
    expect(DISCOMFORT_LABEL.confusedSea).toBe("confused sea");
    expect(LEVEL_RANK).toEqual({
      unknown: 0,
      none: 0,
      low: 1,
      moderate: 2,
      high: 3,
    });
    const set = evaluateDiscomfort(record(), MODERATE);
    expect(DISCOMFORT_KINDS.map((k) => set[k].kind)).toEqual([
      ...DISCOMFORT_KINDS,
    ]);
  });

  it("gives every rated level a reason with numbers", () => {
    const set = evaluateDiscomfort(
      record({
        wind: { twsMps: knToMps(25), twdRad: 0 },
        waves: [wave(4, 7, 0), wave(1.6, 9, 90, "windSea")],
      }),
      MODERATE,
    );
    const rated = DISCOMFORT_KINDS.map((k) => set[k]).filter(
      (d) => d.level !== "none" && d.level !== "unknown",
    );
    expect(rated.length).toBeGreaterThanOrEqual(3);
    rated.forEach((d) => {
      expect(d.reason).toMatch(/\d/);
    });
  });
});

describe("seasickness", () => {
  it("reproduces the checked values: low, moderate, high", () => {
    const low = of("seasickness", { waves: [wave(2.73, 10.3, 0)] });
    const mod = of("seasickness", { waves: [wave(4, 10.3, 0)] });
    const high = of("seasickness", { waves: [wave(4, 7, 0)] });
    expect(low.pct).toBeCloseTo(7.748, 2);
    expect(low.level).toBe("low");
    expect(mod.pct).toBeCloseTo(11.353, 2);
    expect(mod.level).toBe("moderate");
    expect(high.pct).toBeCloseTo(34.902, 2);
    expect(high.level).toBe("high");
    expect(low.source).toBe(SEASICK_SOURCE);
    expect(low.judgement).toBe(false);
  });

  it("names the largest contributor with its numbers", () => {
    const d = of("seasickness", { waves: [wave(2.73, 10.3, 0)] });
    expect(d.reason).toMatch(
      /^About 8% of an unadapted crew seasick within 2 h/,
    );
    expect(d.reason).toContain("2.7 m primary swell");
    expect(d.reason).toContain("Hz");
    expect(d.reason).toContain("m/s²");
  });

  it("is none, with the percentage, below the low threshold", () => {
    // 4 m at 10.3 s is 11%; 1 m is about 2.8%, so shrink until below 2%.
    const d = of("seasickness", { waves: [wave(0.6, 10.3, 0)] });
    expect(d.pct).toBeLessThan(MODERATE.seasickLowPct);
    expect(d.level).toBe("none");
    expect(d.reason).toContain("below");
  });

  it("ignores a system shorter than 2 x LWL", () => {
    const d = of("seasickness", { waves: [wave(1, 3, 0)] });
    expect(d.level).toBe("none");
    expect(d.pct).toBeUndefined();
    expect(d.reason).toContain("No waves long enough to move the whole boat");
  });

  it("is none, not unknown, when every system is below the minimum height", () => {
    expect(of("seasickness", { waves: [wave(0.2, 10, 0)] }).level).toBe("none");
    expect(of("seasickness", { waves: [] }).level).toBe("unknown");
  });

  it("takes a value equal to a threshold into the higher band", () => {
    const set = evaluateDiscomfort(record({ waves: [wave(2.73, 10.3, 0)] }), {
      ...MODERATE,
      seasickLowPct: 100,
      seasickModeratePct: 100,
      seasickHighPct: 100,
    });
    expect(set.seasickness.level).toBe("none");
    const pct = of("seasickness", { waves: [wave(2.73, 10.3, 0)] }).pct ?? 0;
    const exact = evaluateDiscomfort(record({ waves: [wave(2.73, 10.3, 0)] }), {
      ...MODERATE,
      seasickLowPct: pct,
      seasickModeratePct: 1000,
      seasickHighPct: 1000,
    });
    expect(exact.seasickness.level).toBe("low");
  });

  it("takes a value equal to the moderate or high threshold into that band", () => {
    const swell = [wave(2.73, 10.3, 0)];
    const pct = of("seasickness", { waves: swell }).pct ?? 0;
    const at = (over: Partial<typeof MODERATE>) =>
      evaluateDiscomfort(record({ waves: swell }), { ...MODERATE, ...over })
        .seasickness.level;
    expect(at({ seasickModeratePct: pct, seasickHighPct: 1000 })).toBe(
      "moderate",
    );
    expect(at({ seasickHighPct: pct })).toBe("high");
  });

  it("combines systems: more than either alone, less than their sum", () => {
    const a = wave(2.73, 10.3, 0);
    const b = wave(2.5, 8, 20, "secondarySwell");
    const pa = of("seasickness", { waves: [a] }).pct ?? 0;
    const pb = of("seasickness", { waves: [b] }).pct ?? 0;
    const both = of("seasickness", { waves: [a, b] }).pct ?? 0;
    expect(both).toBeGreaterThan(Math.max(pa, pb));
    expect(both).toBeLessThan(pa + pb);
  });

  it("never shows or stores more than 100% of the crew, and keeps the level", () => {
    // An 8 m head sea at 6 s, met at 4 m/s: the dose model runs past 100% (about 113%).
    const d = evaluateDiscomfort(record({ waves: [wave(8, 6, 0)], option: { boatSpeedMps: 4 } }), MODERATE).seasickness;
    expect(d.level).toBe("high");
    expect(d.pct).toBe(100);
    expect(d.reason).toMatch(/^About 100% of an unadapted crew/);
  });

  it("says when every system rides with the boat, with its numbers, not that no wave is long enough", () => {
    const celerity = (9.80665 * 6) / (2 * Math.PI);
    const d = evaluateDiscomfort(record({ waves: [wave(1.5, 6, 180)], option: { boatSpeedMps: celerity } }), MODERATE).seasickness;
    expect(d.level).toBe("none");
    expect(d.reason).not.toContain("long enough");
    expect(d.reason).toBe("1.5 m primary swell at 6 s is riding with the boat, so it does not lift and drop it");
  });

  it("says when no system reaches the minimum height, with that height", () => {
    const d = of("seasickness", { waves: [wave(0.2, 10, 0)] });
    expect(d.reason).toBe(`No wave system of ${MODERATE.minSystemHsM} m or more`);
  });

  it("is unknown without a breakdown", () => {
    const none = of("seasickness", { waves: null });
    expect(none.level).toBe("unknown");
    expect(none.reason).toBe("No wave forecast here");
    expect(none.pct).toBeUndefined();
    const combined = of("seasickness", { waves: null, combinedHsM: 2.4 });
    expect(combined.level).toBe("unknown");
    expect(combined.reason).toBe(
      "2.4 m combined sea, direction and period unknown",
    );
  });
});

describe("slamming", () => {
  it("is none when the sea is too long to slam", () => {
    const d = of("slamming", { waves: [wave(1.4, 4, 0)] });
    expect(d.level).toBe("none");
  });

  it("is moderate at r = 0.83, high above r = 1", () => {
    const m = of("slamming", { waves: [wave(1.4, 3.2, 0)] });
    expect(m.level).toBe("moderate");
    expect(m.reason).toContain("0.83");
    expect(m.reason).toContain("estimated as half the draft");
    expect(of("slamming", { waves: [wave(1.8, 3.2, 0)] }).level).toBe("high");
  });

  it("is low between the low and moderate ratios", () => {
    expect(of("slamming", { waves: [wave(1, 3.2, 0)] }).level).toBe("low");
  });

  it("counts bow seas but not beam seas", () => {
    expect(of("slamming", { waves: [wave(1.4, 3.2, 55)] }).level).toBe(
      "moderate",
    );
    const beam = of("slamming", { waves: [wave(1.8, 3.2, 90)] });
    expect(beam.level).toBe("none");
    expect(beam.reason).toBe(
      "No head or bow seas of a length that makes the bow slam",
    );
  });

  it("uses the worst system", () => {
    const d = of("slamming", {
      waves: [wave(1, 3.2, 0), wave(1.8, 3.2, 20, "windSea")],
    });
    expect(d.level).toBe("high");
    expect(d.reason).toContain("wind sea");
  });

  it("is none for a head sea shorter than half the waterline length", () => {
    // 1.4 s is 3 m long, 0.36 x LWL.
    expect(of("slamming", { waves: [wave(1, 1.4, 0)] }).level).toBe("none");
  });

  it("is unknown without a breakdown", () => {
    expect(of("slamming", { waves: null }).level).toBe("unknown");
  });
});

describe("roll", () => {
  const beam = (te: number) => wave(1, te, 90);

  it("is high when a beam sea is at the roll period", () => {
    const d = of("roll", { waves: [beam(ROLL_S)] });
    expect(d.level).toBe("high");
    expect(d.reason).toContain("estimated");
    expect(d.judgement).toBe(false);
  });

  it("is moderate at 1.3 x the roll period, none at 2 x", () => {
    expect(of("roll", { waves: [beam(1.3 * ROLL_S)] }).level).toBe("moderate");
    expect(of("roll", { waves: [beam(1.5 * ROLL_S)] }).level).toBe("none");
    const far = of("roll", { waves: [beam(2 * ROLL_S)] });
    expect(far.level).toBe("none");
    expect(far.reason).toContain(
      "No beam or quarter seas near the roll period",
    );
  });

  it("ignores a head sea whose encounter period is the roll period", () => {
    // Head sea at 2.5 m/s: Te = T^2 / (T + 1.603); T = 3.87 s gives Te = the roll period.
    const waves = [wave(1, 3.87, 0)];
    const te = record({ waves }).waves?.[0]?.teOverRoll ?? 0;
    expect(te).toBeCloseTo(1, 1);
    expect(of("roll", { waves }).level).toBe("none");
  });

  it("is moderate, as judgement, for a big quarter swell on a run", () => {
    // 135 degrees off the bow is a quarter sea.
    const w = [wave(3, 10, 135)];
    expect(record({ waves: w }).waves?.[0]?.angleClass).toBe("quarter");
    const d = of("roll", { wind: RUNNING, waves: w });
    expect(d.level).toBe("moderate");
    expect(d.judgement).toBe(true);
    expect(d.reason).toContain("rolly downwind");
  });

  it("is moderate, as judgement, for a big following swell on a run", () => {
    const d = of("roll", { wind: RUNNING, waves: [wave(3, 10, 180)] });
    expect(d.level).toBe("moderate");
    expect(d.judgement).toBe(true);
  });

  it("is unknown, not none, for a big following sea with no wind forecast", () => {
    const d = of("roll", {
      wind: { twsMps: null, twdRad: null },
      waves: [wave(3, 10, 180)],
    });
    expect(d.level).toBe("unknown");
    expect(d.reason).toBe(
      "3 m primary swell astern; no wind forecast, so point of sail unknown",
    );
  });

  it("is none with no wind forecast when no big following sea could matter", () => {
    expect(
      of("roll", {
        wind: { twsMps: null, twdRad: null },
        waves: [wave(1.5, 10, 180)],
      }).level,
    ).toBe("none");
  });

  it("is none for the same swell when not on a run, or when small", () => {
    expect(of("roll", { waves: [wave(3, 10, 180)] }).level).toBe("none");
    expect(
      of("roll", { wind: RUNNING, waves: [wave(1.5, 10, 180)] }).level,
    ).toBe("none");
  });

  it("does not call a big beam sea rolly downwind", () => {
    expect(of("roll", { wind: RUNNING, waves: [wave(3, 10, 90)] }).level).toBe(
      "none",
    );
  });

  it("is unknown without a breakdown", () => {
    expect(of("roll", { waves: null }).level).toBe("unknown");
  });
});

describe("heel", () => {
  const closeHauled = (kn: number): RecordOverrides => ({
    wind: { twsMps: knToMps(kn), twdRad: degToRad(45) },
    option: { boatSpeedMps: 0 },
  });

  it("is high above the high AWS, with 'reef likely'", () => {
    const d = of("heel", closeHauled(27));
    expect(d.level).toBe("high");
    expect(d.reason).toContain("reef likely");
    expect(d.reason).toMatch(/\d/);
  });

  it("is moderate between the limits", () => {
    expect(of("heel", closeHauled(20)).level).toBe("moderate");
  });

  it("is none in light wind close-hauled", () => {
    const d = of("heel", closeHauled(10));
    expect(d.level).toBe("none");
    expect(d.reason).toContain("10 kn");
  });

  it("is none when running, however strong", () => {
    const d = of("heel", { wind: { twsMps: knToMps(27), twdRad: Math.PI } });
    expect(d.level).toBe("none");
    expect(d.reason).toContain("Not close-hauled or close reaching");
  });

  it("is always judgement, and unknown with no wind", () => {
    expect(of("heel", closeHauled(27)).judgement).toBe(true);
    expect(of("heel", closeHauled(10)).judgement).toBe(true);
    const u = of("heel", { wind: { twsMps: null, twdRad: null } });
    expect(u.level).toBe("unknown");
    expect(u.reason).toBe("No wind forecast here");
    expect(u.judgement).toBe(true);
  });

  it("does not depend on waves", () => {
    expect(of("heel", { ...closeHauled(27), waves: null }).level).toBe("high");
  });
});

describe("confused sea", () => {
  it("is moderate for two systems of at least 1 m, 90 degrees apart", () => {
    const d = of("confusedSea", {
      waves: [wave(1.2, 8, 0), wave(1.1, 6, 90, "windSea")],
    });
    expect(d.level).toBe("moderate");
    expect(d.judgement).toBe(true);
    expect(d.reason).toContain("90°");
  });

  it("is high when both are at least 1.5 x the minimum", () => {
    expect(
      of("confusedSea", {
        waves: [wave(1.6, 8, 0), wave(1.5, 6, 90, "windSea")],
      }).level,
    ).toBe("high");
  });

  it("is none when the directions are 30 degrees apart or one is small", () => {
    const close = of("confusedSea", {
      waves: [wave(1.6, 8, 0), wave(1.5, 6, 30, "windSea")],
    });
    expect(close.level).toBe("none");
    expect(close.reason).toContain("No two wave systems crossing");
    expect(
      of("confusedSea", { waves: [wave(1.6, 8, 0), wave(0.8, 6, 90)] }).level,
    ).toBe("none");
  });

  it("is unknown without a breakdown", () => {
    expect(of("confusedSea", { waves: null }).level).toBe("unknown");
  });
});
