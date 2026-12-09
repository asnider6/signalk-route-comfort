import { describe, expect, it } from "vitest";
import { M_PER_NM } from "../../src/core/units";
import { fromHereHeading } from "../../web/fromHere";
import { calm, T0, TZ, assessmentOf } from "../helpers/web";

const built = (runTime: string | null) => {
  const a = assessmentOf([{ startMs: T0, specs: [calm(), calm()] }]);
  const withRun = { ...a, forecast: { ...a.forecast, runTime } };
  const d = withRun.departures[0];
  if (d === undefined) throw new Error("no departure");
  return { a: withRun, d: { ...d, segments: d.segments.map((s) => ({ ...s, distanceM: 5 * M_PER_NM })) } };
};

describe("fromHereHeading", () => {
  it("gives the clock, the distance to go and the forecast run", () => {
    const { a, d } = built("2026-06-01T06:00:00.000Z");
    expect(fromHereHeading(a, d, TZ)).toBe("From here · 12:00 · 10.0 nm to go · forecast run 2026-06-01 06:00 UTC");
  });

  it("says the run is unknown when the forecast does not name one", () => {
    const { a, d } = built(null);
    expect(fromHereHeading(a, d, TZ)).toBe("From here · 12:00 · 10.0 nm to go · forecast run unknown");
  });
});
