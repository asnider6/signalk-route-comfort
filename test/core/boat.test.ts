import { describe, expect, it } from "vitest";
import {
  capsizeScreening,
  estimatedFields,
  imoRollPeriodS,
  mapSignalKKeel,
  resolveBoat,
  surfRidingSpeedMps,
  type BoatFields,
  type BoatSources,
} from "../../src/core/boat";
import type { Valued } from "../../src/core/provenance";
import { degToRad } from "../../src/core/units";

const PS37: BoatFields = {
  loaM: 11.25,
  lwlM: 8.46,
  beamM: 3.3,
  draftM: 1.68,
  displacementKg: 7257,
  ballastKg: 2812,
  designYear: 1978,
  keelType: "fin",
  designCategory: "A",
};

const sources = (settings: BoatFields, rest: Partial<BoatSources> = {}): BoatSources => ({
  settings,
  signalK: {},
  model: null,
  assumedGmM: 1,
  ...rest,
});

const estimatedFrom = (v: Valued<unknown>): string => (v.provenance.kind === "estimated" ? v.provenance.from : "");

describe("boat formulas", () => {
  it("computes the IMO roll period", () => {
    expect(imoRollPeriodS(3.3, 1.68, 8.46, 1)).toBeCloseTo(2.736, 3);
  });

  it("computes the capsize screening formula", () => {
    expect(capsizeScreening(3.3, 7257)).toBeCloseTo(1.719, 3);
  });

  it("computes surf-riding speed, only for following seas", () => {
    const astern = surfRidingSpeedMps(8.46, Math.PI);
    expect(astern).toBeCloseTo(2.6934, 4);
    expect(surfRidingSpeedMps(8.46, degToRad(120))).toBeNull();
    expect(surfRidingSpeedMps(8.46, degToRad(150))).toBeCloseTo((astern as number) / Math.cos(degToRad(30)), 6);
  });
});

describe("resolveBoat from settings only", () => {
  it("keeps entered values and estimates only the roll period", () => {
    const b = resolveBoat(sources(PS37));
    expect(b.loaM.provenance.kind).toBe("entered");
    expect(b.lwlM.provenance.kind).toBe("entered");
    expect(b.beamM.provenance.kind).toBe("entered");
    expect(b.draftM.provenance.kind).toBe("entered");
    expect(b.displacementKg.provenance.kind).toBe("entered");
    expect(b.designCategory.provenance.kind).toBe("entered");
    expect(b.rollPeriodS.value).toBeCloseTo(2.736, 3);
    const from = estimatedFrom(b.rollPeriodS);
    expect(from).toContain("IMO A.562");
    expect(from).toContain("assumed GM of 1 m");
    expect(from).toContain("time it at the dock");
    expect(from).not.toContain("from estimated");
    expect(estimatedFields(b)).toEqual(["roll period"]);
    expect(b.conflicts).toEqual([]);
  });

  it("estimates from LOA alone, never from another estimate", () => {
    const b = resolveBoat(sources({ loaM: 11.25 }));
    expect(b.lwlM.value).toBeCloseTo(9.231, 2);
    expect(b.beamM.value).toBeCloseTo(3.546, 2);
    expect(b.draftM.value).toBeCloseTo(1.751, 2);
    expect(b.displacementKg.value).toBeCloseTo(6315, -1);
    expect(estimatedFrom(b.lwlM)).toBe("estimated 9.23 m (typically ±7.6%), from LOA, fitted to 515 production boats");
    const pattern = /^estimated \d+(\.\d+)? (m|kg) \(typically ±\d+\.\d%\), from LOA, fitted to \d+ production boats$/;
    expect(estimatedFrom(b.beamM)).toMatch(pattern);
    expect(estimatedFrom(b.draftM)).toMatch(pattern);
    expect(estimatedFrom(b.displacementKg)).toMatch(pattern);
    expect(estimatedFrom(b.draftM)).not.toContain("keel down");
    expect(estimatedFields(b)).toContain("displacement");
  });

  it("uses design year when it is known", () => {
    const loaOnly = resolveBoat(sources({ loaM: 11.25 }));
    const withYear = resolveBoat(sources({ loaM: 11.25, designYear: 1978 }));
    expect(estimatedFrom(withYear.lwlM)).toContain("from LOA and design year");
    expect(withYear.lwlM.value).toBeLessThan(loaOnly.lwlM.value);
  });

  it("uses a sourced waterline for beam but not an estimated one", () => {
    const b = resolveBoat(sources({ loaM: 11.25, lwlM: 8.46 }));
    expect(estimatedFrom(b.beamM)).toContain("from LOA and waterline length");
  });

  it('lists the inputs with commas and "and"', () => {
    const b = resolveBoat(sources({ loaM: 11.25, ballastKg: 2812, designYear: 1978, keelType: "fin" }));
    expect(estimatedFrom(b.displacementKg)).toContain("from LOA, ballast, design year and keel type");
  });

  it("flags a lifting keel draft as keel down", () => {
    const b = resolveBoat(sources({ loaM: 11.25, keelType: "lifting" }));
    expect(estimatedFrom(b.draftM)).toContain("keel down");
  });

  it("throws when LOA is missing everywhere", () => {
    expect(() => resolveBoat(sources({ beamM: 3 }))).toThrow(
      new RangeError(
        "Boat length overall (LOA) is not set: enter it in the plugin settings, pick your boat model, or set design.length.overall in Signal K",
      ),
    );
  });

  it("rejects non-positive LOA and GM", () => {
    expect(() => resolveBoat(sources({ loaM: 0 }))).toThrow(/loaM/);
    expect(() => resolveBoat(sources({ loaM: 11 }, { assumedGmM: 0 }))).toThrow(/assumedGmM/);
  });

  it.each(["lwlM", "beamM", "draftM", "displacementKg", "ballastKg", "rollPeriodS"] as const)("rejects a zero %s", (field) => {
    expect(() => resolveBoat(sources({ ...PS37, [field]: 0 }))).toThrow(new RegExp(field));
  });

  it("rejects a negative or non-finite entered figure", () => {
    expect(() => resolveBoat(sources({ ...PS37, draftM: -1 }))).toThrow(/draftM/);
    expect(() => resolveBoat(sources({ ...PS37, beamM: Number.NaN }))).toThrow(/beamM/);
  });

  it("never gives an infinite or NaN roll period", () => {
    const b = resolveBoat(sources({ loaM: 11.25 }));
    expect(Number.isFinite(b.rollPeriodS.value)).toBe(true);
    expect(() => imoRollPeriodS(3.3, 0, 8.46, 1)).toThrow(/draftM/);
  });

  it("estimates the design category from the capsize screening rule", () => {
    const { designCategory: _omitted, ...noCategory } = PS37;
    const b = resolveBoat(sources(noCategory));
    expect(b.designCategory.value).toBe("B");
    expect(b.csf).toBeCloseTo(1.72, 2);
    expect(estimatedFrom(b.designCategory)).toContain("capsize screening");
    expect(estimatedFrom(b.designCategory)).toContain("coarse");
    expect(resolveBoat(sources({ ...noCategory, beamM: 4.5 })).designCategory.value).toBe("C");
  });

  it('says "from estimated" when a roll period input was estimated', () => {
    const b = resolveBoat(sources({ loaM: 11.25 }));
    expect(estimatedFrom(b.rollPeriodS)).toContain("from estimated");
    expect(estimatedFrom(b.designCategory)).toContain("from estimated");
  });
});

describe("resolveBoat across sources", () => {
  it("prefers settings and records the conflict", () => {
    const b = resolveBoat(sources(PS37, { signalK: { lwlM: { value: 8.9, path: "design.length.waterline" } } }));
    expect(b.lwlM.value).toBe(8.46);
    expect(b.lwlM.provenance.kind).toBe("entered");
    expect(b.conflicts).toEqual([
      {
        field: "lwlM",
        values: [
          { source: "settings", value: 8.46 },
          { source: "Signal K design.length.waterline", value: 8.9 },
        ],
      },
    ]);
  });

  it("reads Signal K draft with its path", () => {
    const b = resolveBoat(sources({ loaM: 11.25 }, { signalK: { draftM: { value: 1.7, path: "design.draft.maximum" } } }));
    expect(b.draftM.value).toBe(1.7);
    expect(b.draftM.provenance).toEqual({ kind: "signalK", path: "design.draft.maximum" });
  });

  it("takes the rest from the model when settings are empty", () => {
    const { designCategory: _omitted, ...noCategory } = PS37;
    const model = { name: "Crealock 37", fields: { ...noCategory, loaM: 11.3 } };
    const b = resolveBoat(sources({}, { signalK: { loaM: { value: 11.25, path: "design.length.overall" } }, model }));
    expect(b.loaM.provenance).toEqual({ kind: "signalK", path: "design.length.overall" });
    expect(b.lwlM.provenance).toEqual({ kind: "model", model: "Crealock 37" });
    expect(b.displacementKg.provenance).toEqual({ kind: "model", model: "Crealock 37" });
    expect(b.conflicts).toEqual([]);
  });

  it("ignores a difference under the conflict fraction", () => {
    const b = resolveBoat(sources({ ...PS37, beamM: 3.3 }, { model: { name: "PS37", fields: { beamM: 3.298 } } }));
    expect(b.conflicts).toEqual([]);
  });
});

describe("mapSignalKKeel", () => {
  it("maps Signal K keel types", () => {
    expect(mapSignalKKeel("centerboard")).toBe("lifting");
    expect(mapSignalKKeel("daggerboard")).toBe("lifting");
    expect(mapSignalKKeel("lifting")).toBe("lifting");
    expect(mapSignalKKeel("kanting")).toBe("fin");
    expect(mapSignalKKeel("flare")).toBe("wing");
    expect(mapSignalKKeel("fin")).toBe("fin");
    expect(mapSignalKKeel("catamaran")).toBeNull();
  });
});
