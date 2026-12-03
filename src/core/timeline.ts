/**
 * The ETA chain along a route (design §8.1, §15.4, §15.5, §15.8, §15.9, §15.11).
 * Each segment starts when the previous one ends; how fast it goes depends on the wind there and then.
 */
import { angleDiffRad, wrap2Pi, wrapPi } from './angles';
import { bestVmg, speedAt, type Polar } from './polar';
import type { Segment } from './segment';
import type { ConditionsLookup, PointConditions } from './types';
import { mpsToKn } from './units';

export interface SailingParams {
  polar: Polar | null;
  fallbackSpeedMps: number;
  minSailSpeedMps: number;
}

export type SegmentMode = 'direct' | 'tacking' | 'gybing' | 'motoring' | 'noForecast';

export interface SailedOption {
  tack: 'port' | 'starboard' | 'direct';
  headingRad: number;
  /** Signed TWA: positive = wind on the starboard side. */
  twaRad: number;
  boatSpeedMps: number;
  /** The tack whose heading is closer to the leg, i.e. the one sailed longer (starboard on a tie). */
  longerTack: boolean;
}

export interface TimedSegment {
  segment: Segment;
  startMs: number;
  endMs: number;
  /** The time the conditions were looked up for (the estimated midpoint time when available). */
  lookupMs: number;
  conditions: PointConditions | undefined;
  mode: SegmentMode;
  alongLegSpeedMps: number;
  options: SailedOption[];
  notes: string[];
}

interface Plan {
  mode: SegmentMode;
  alongLegSpeedMps: number;
  options: SailedOption[];
  notes: string[];
}

const kn = (mps: number): string => `${mpsToKn(mps).toFixed(1)} kn`;

function motoring(bearingRad: number, twaRad: number, params: SailingParams, note: string): Plan {
  return {
    mode: 'motoring',
    alongLegSpeedMps: params.fallbackSpeedMps,
    options: [{ tack: 'direct', headingRad: bearingRad, twaRad, boatSpeedMps: params.fallbackSpeedMps, longerTack: true }],
    notes: [note],
  };
}

/** Two tacks (or gybes) at the best VMG angle θ*; made-good speed along the leg is Vs·cos θ* / cos |TWA|. */
function split(
  mode: 'tacking' | 'gybing',
  twdRad: number,
  bearingRad: number,
  twaAbs: number,
  thetaRad: number,
  boatSpeedMps: number,
): Plan {
  // Upwind both angles are measured from the wind; downwind from dead downwind (supplementary angles).
  const along =
    mode === 'tacking'
      ? (boatSpeedMps * Math.cos(thetaRad)) / Math.cos(twaAbs)
      : (boatSpeedMps * Math.cos(Math.PI - thetaRad)) / Math.cos(Math.PI - twaAbs);
  const starboardHeading = wrap2Pi(twdRad - thetaRad);
  const portHeading = wrap2Pi(twdRad + thetaRad);
  const offStarboard = Math.abs(angleDiffRad(starboardHeading, bearingRad));
  const offPort = Math.abs(angleDiffRad(portHeading, bearingRad));
  const starboardLonger = offStarboard <= offPort;
  return {
    mode,
    alongLegSpeedMps: along,
    options: [
      { tack: 'starboard', headingRad: starboardHeading, twaRad: thetaRad, boatSpeedMps, longerTack: starboardLonger },
      { tack: 'port', headingRad: portHeading, twaRad: -thetaRad, boatSpeedMps, longerTack: !starboardLonger },
    ],
    notes: [],
  };
}

function planSegment(segment: Segment, c: PointConditions, params: SailingParams): Plan {
  const bearing = segment.bearingRad;
  const fixed = kn(params.fallbackSpeedMps);
  if (c.twsMps === null || c.twdRad === null) {
    return motoring(bearing, 0, params, `No wind data: motoring at ${fixed} assumed`);
  }
  const twa = wrapPi(c.twdRad - bearing);
  if (params.polar === null) return motoring(bearing, twa, params, `No polar: fixed ${fixed}`);

  const lightWind = `Light wind (${kn(c.twsMps)}): motoring at ${fixed} assumed`;
  const twaAbs = Math.abs(twa);
  const up = bestVmg(params.polar, c.twsMps, 'up');
  const down = bestVmg(params.polar, c.twsMps, 'down');

  if (twaAbs < up.angleRad || twaAbs > down.angleRad) {
    const mode = twaAbs < up.angleRad ? 'tacking' : 'gybing';
    const best = mode === 'tacking' ? up : down;
    if (best.boatSpeedMps < params.minSailSpeedMps) return motoring(bearing, twa, params, lightWind);
    return split(mode, c.twdRad, bearing, twaAbs, best.angleRad, best.boatSpeedMps);
  }

  const speed = speedAt(params.polar, c.twsMps, twa);
  if (speed < params.minSailSpeedMps) return motoring(bearing, twa, params, lightWind);
  return {
    mode: 'direct',
    alongLegSpeedMps: speed,
    options: [{ tack: 'direct', headingRad: bearing, twaRad: twa, boatSpeedMps: speed, longerTack: true }],
    notes: [],
  };
}

export function buildTimeline(
  segments: Segment[],
  departureMs: number,
  lookup: ConditionsLookup,
  params: SailingParams,
): TimedSegment[] {
  const out: TimedSegment[] = [];
  let startMs = departureMs;
  for (const segment of segments) {
    const durationMs = (speedMps: number): number => (segment.distanceM / speedMps) * 1000;
    const atStart = lookup(segment.mid, startMs);

    let conditions: PointConditions | undefined;
    let lookupMs = startMs;
    let plan: Plan;
    if (atStart === undefined) {
      plan = {
        mode: 'noForecast',
        alongLegSpeedMps: params.fallbackSpeedMps,
        options: [],
        notes: ['No forecast for this time'],
      };
    } else {
      // One fixed-point pass: estimate the speed, then re-read the forecast at the midpoint time.
      const estimate = planSegment(segment, atStart, params);
      const midMs = startMs + durationMs(estimate.alongLegSpeedMps) / 2;
      const atMid = lookup(segment.mid, midMs);
      if (atMid === undefined) {
        conditions = atStart;
        plan = estimate;
      } else {
        conditions = atMid;
        lookupMs = midMs;
        plan = planSegment(segment, atMid, params);
      }
    }

    const endMs = startMs + durationMs(plan.alongLegSpeedMps);
    out.push({ segment, startMs, endMs, lookupMs, conditions, ...plan });
    startMs = endMs;
  }
  return out;
}
