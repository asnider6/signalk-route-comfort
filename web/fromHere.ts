/** The From here heading as text. Pure. */
import { mToNm } from "../src/core/units";
import type { Assessment } from "../src/plugin/store";
import { formatClock, type Departure } from "./view";

/** "2026-12-03T06:00:00.000Z" → "2026-12-03 06:00 UTC". */
const runText = (iso: string | null): string => (iso === null ? "unknown" : `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`);

/** "From here · 14:20 · 12.3 nm to go · forecast run 2026-12-03 06:00 UTC" */
export const fromHereHeading = (a: Pick<Assessment, "forecast">, d: Departure, timeZone: string): string =>
  [
    "From here",
    formatClock(d.summary.departure, timeZone),
    `${mToNm(d.segments.reduce((sum, s) => sum + s.distanceM, 0)).toFixed(1)} nm to go`,
    `forecast run ${runText(a.forecast.runTime)}`,
  ].join(" · ");
