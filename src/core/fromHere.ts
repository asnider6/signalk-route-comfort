import { distanceM } from "./geo";
import type { LatLon } from "./types";

/** Within this distance of a waypoint the boat counts as being on it. */
export const AT_WAYPOINT_M = 10;

export type JoinRule =
  | { readonly kind: "nextPoint"; readonly nextPoint: LatLon; readonly reverse: boolean }
  | { readonly kind: "nearest" }
  | { readonly kind: "index"; readonly routePointIndex: number; readonly reverse: boolean };

/** routePointIndex counts in the route's stored order, whatever the direction. */
export interface Join {
  readonly routePointIndex: number;
  readonly reverse: boolean;
}

export interface FromHereRoute {
  readonly points: readonly LatLon[];
  readonly join: Join;
}

/** Index of the point nearest target; the lowest index wins a tie. */
const nearestIndex = (points: readonly LatLon[], target: LatLon): number =>
  points.reduce((best, p, i) => (distanceM(p, target) < best.distanceM ? { index: i, distanceM: distanceM(p, target) } : best), {
    index: 0,
    distanceM: Infinity,
  }).index;

const checkedIndex = (routePointIndex: number, count: number): number => {
  if (!Number.isInteger(routePointIndex) || routePointIndex < 0 || routePointIndex >= count) {
    throw new RangeError(`Route point ${routePointIndex} is outside the route (${count} points)`);
  }
  return routePointIndex;
};

const resolveJoin = (position: LatLon, routePoints: readonly LatLon[], rule: JoinRule): Join => {
  if (rule.kind === "nextPoint") return { routePointIndex: nearestIndex(routePoints, rule.nextPoint), reverse: rule.reverse };
  if (rule.kind === "nearest") return { routePointIndex: nearestIndex(routePoints, position), reverse: false };
  return { routePointIndex: checkedIndex(rule.routePointIndex, routePoints.length), reverse: rule.reverse };
};

/** The rest of a route from the boat's position: the boat, then the route points from the join onward. */
export function routeFromHere(position: LatLon, routePoints: readonly LatLon[], rule: JoinRule): FromHereRoute {
  if (routePoints.length === 0) throw new RangeError("The route has no points");
  const join = resolveJoin(position, routePoints, rule);
  const onward = join.reverse ? routePoints.slice(0, join.routePointIndex + 1).reverse() : routePoints.slice(join.routePointIndex);
  const [first] = onward;
  const points = first !== undefined && distanceM(position, first) <= AT_WAYPOINT_M ? onward : [position, ...onward];
  const [a, b] = points;
  if (a === undefined || b === undefined || distanceM(a, b) <= AT_WAYPOINT_M) {
    throw new RangeError("Already at the end of the route");
  }
  return { points, join };
}
