/** The Week ahead state: the route, the survey of its departures, and which departures are opened as full assessments. */
import { useMemo, useState } from "preact/hooks";
import type { Limits } from "../../src/core/limits";
import type { Survey } from "../../src/plugin/survey";
import type { Api, AssessBody, RouteChoice } from "../api";
import { toggleOpened, weekGrid, weekOpenBody, weekPlan, type WeekGrid, type WeekPlan } from "../week";
import type { Runner } from "./useRunner";

export interface WeekState {
  readonly routeId: string;
  setRouteId(id: string): void;
  readonly plan: WeekPlan;
  readonly survey: Survey | null;
  /** From the survey and the limits; null before a survey. */
  readonly grid: WeekGrid | null;
  /** Opened departures, in time order. */
  readonly opened: readonly string[];
  run(): Promise<void>;
  toggle(departureIso: string): Promise<void>;
  clear(): void;
}

export function useWeek(o: {
  readonly api: Api;
  readonly runner: Runner;
  readonly limits: Limits;
  readonly routes: readonly RouteChoice[];
  readonly defaultRouteId: string;
  readonly speedMps: number | null;
  readonly timeZone: string;
  readonly nowMs: number;
  readonly runAssess: (body: AssessBody) => Promise<void>;
  readonly clearResult: () => void;
}): WeekState {
  const { api, runner, limits, routes, defaultRouteId, speedMps, timeZone, nowMs, runAssess, clearResult } = o;
  const [chosen, setChosen] = useState<string | null>(null);
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [opened, setOpened] = useState<readonly string[]>([]);

  const routeId = chosen ?? defaultRouteId;
  const lengthM = routes.find((r) => r.id === routeId)?.lengthM ?? null;
  const plan = useMemo(() => weekPlan({ nowMs, timeZone, lengthM, speedMps }), [nowMs, timeZone, lengthM, speedMps]);
  const grid = useMemo(() => (survey === null ? null : weekGrid(survey, limits, timeZone)), [survey, limits, timeZone]);

  const clear = (): void => {
    setSurvey(null);
    setOpened([]);
  };

  return {
    routeId,
    setRouteId: (id) => {
      setChosen(id);
      clear();
      clearResult();
    },
    plan,
    survey,
    grid,
    opened,
    run: () =>
      runner.run(async () => {
        setSurvey(await api.survey({ routeIds: [routeId], from: { departures: plan.departures } }));
      }),
    toggle: async (departureIso) => {
      const next = toggleOpened(opened, departureIso);
      if (next === opened) return;
      setOpened(next);
      if (next.length === 0) clearResult();
      else await runAssess(weekOpenBody(routeId, next));
    },
    clear,
  };
}
