// @vitest-environment happy-dom
// preact/debug reports duplicate keys; it is loaded only in this file so the other component tests stay quiet.
import "preact/debug";
import { cleanup, render } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiscomfortStrip } from "../../web/components/DiscomfortStrip";
import type { Departure } from "../../web/view";
import { assessmentOf, calm, run, T0 } from "../helpers/web";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DiscomfortStrip sail legend", () => {
  it("lists every step of a plan deeper than four steps, under keys of their own, each with a pattern unlike the step before", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const segments = run(T0, [calm()]);
    const d = assessmentOf([{ startMs: T0, specs: [calm()] }]).departures[0] as Departure;
    const names = ["Full", "One", "Two", "Three", "Four", "Five"];
    const sailPlan = { ...d.sailPlan, steps: names.map((n, i) => ({ name: n, areaFraction: 1 - i * 0.1 })), carried: [0] };
    const { container } = render(<DiscomfortStrip departure={{ ...d, segments, sailPlan }} />);
    const legend = [...container.querySelectorAll('.legend[aria-label="Sail steps"] li')].map((li) => li.textContent.trim());
    expect(legend).toEqual([
      "Full (plain)",
      "One (bottom line)",
      "Two (stripes)",
      "Three (grid)",
      "Four (bottom line)",
      "Five (stripes)",
      "motoring (empty)",
    ]);
    expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => /same key/i.test(m))).toEqual([]);
  });
});
