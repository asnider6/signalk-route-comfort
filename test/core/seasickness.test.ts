import { describe, expect, it } from "vitest";
import { seasickPct, verticalAccelRmsMps2, wfWeight } from "../../src/core/seasickness";

describe("wfWeight (ISO 2631-1 Wf, tabulated factors)", () => {
  it.each([
    [0.1, 0.695],
    [0.125, 0.895],
    [0.16, 1.006],
    [0.2, 0.992],
    [0.25, 0.854],
    [0.315, 0.619],
    [0.4, 0.384],
    [0.5, 0.224],
  ])("at %f Hz is %f", (fHz, expected) => {
    expect(wfWeight(fHz)).toBeCloseTo(expected, 2);
  });
});

describe("verticalAccelRmsMps2", () => {
  it("computes (2πf)² · Hs/4", () => {
    expect(verticalAccelRmsMps2(2.73, 0.1122)).toBeCloseTo(0.339, 3);
  });
});

describe("seasickPct", () => {
  it("gives 10% for an MSDV of 30 m/s^1.5 over 2 h", () => {
    expect(seasickPct(30 / Math.sqrt(7200))).toBeCloseTo(10, 6);
  });

  it("is 0 when there is no motion", () => {
    expect(seasickPct(0)).toBe(0);
  });
});
