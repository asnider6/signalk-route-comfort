/**
 * The page: pick a route and departures, run, then compare departures and read each segment.
 * All state lives here and flows down as props; what to show comes from the pure view model.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Assessment } from "../../src/plugin/store";
import type { Api, RouteChoice } from "../api";
import {
  DEFAULT_OFFSETS_HOURS,
  defaultDepartureInputs,
  boatSourcesLines,
  departureCards,
  estimatesBanner,
  requestDepartures,
  resultHeading,
  sailPlanView,
  segmentRows,
  type TackSelection,
} from "../view";
import { AdvisoryBanner } from "./AdvisoryBanner";
import { Credit } from "./Credit";
import { DepartureCards } from "./DepartureCards";
import { DiscomfortStrip } from "./DiscomfortStrip";
import { RoutePicker } from "./RoutePicker";
import { SailPlanList } from "./SailPlanList";
import { SegmentTable } from "./SegmentTable";

export interface AppProps {
  readonly api: Api;
  /** When the page opened; the departure inputs start from here. */
  readonly nowMs: number;
  readonly timeZone: string;
}

interface OnChart {
  readonly label: string;
  readonly assessmentId: string;
  readonly routeId: string;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function App({ api, nowMs, timeZone }: AppProps) {
  const [routes, setRoutes] = useState<readonly RouteChoice[]>([]);
  const [routeId, setRouteId] = useState("");
  const [inputs, setInputs] = useState(() => defaultDepartureInputs(nowMs, DEFAULT_OFFSETS_HOURS, timeZone));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Assessment | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [tacks, setTacks] = useState<TackSelection>({});
  const [chartDrawing, setChartDrawing] = useState(false);
  /**
   * What was last drawn on the chart: the departure's label, and which assessment and route it came from. A new run
   * does not undraw it, so it is kept until the chart is cleared.
   */
  const [onChart, setOnChart] = useState<OnChart | null>(null);

  // What the plugin allows: asked once. A failed call just means no chart buttons.
  useEffect(() => {
    // eslint-disable-next-line functional/no-let -- effect cancellation flag
    let live = true;
    api.capabilities().then(
      (c) => {
        if (live) setChartDrawing(c.chartDrawing);
      },
      () => {
        if (live) setChartDrawing(false);
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  useEffect(() => {
    // eslint-disable-next-line functional/no-let -- effect cancellation flag
    let live = true;
    api.listRoutes().then(
      (list) => {
        if (!live) return;
        setRoutes(list);
        setRouteId((current) => (current === "" ? (list[0]?.id ?? "") : current));
      },
      (e: unknown) => {
        if (live) setError(message(e));
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  /** Results belong to one route and one run: never leave them up under another. */
  const clearResult = (): void => {
    setResult(null);
    setSelected(null);
    setTacks({});
  };

  const chooseRoute = (id: string): void => {
    setRouteId(id);
    clearResult();
  };

  const run = async (): Promise<void> => {
    const departures = requestDepartures(inputs, timeZone);
    setBusy(true);
    setError(null);
    clearResult();
    try {
      const a = await api.assess({ routeId, ...(departures === undefined ? {} : { departures }) });
      setResult(a);
      setSelected(departureCards(a, timeZone)[0]?.departureIso ?? null);
    } catch (e) {
      setError(message(e));
    }
    setBusy(false);
  };

  const select = (departureIso: string): void => {
    setSelected(departureIso);
    setTacks({});
  };

  const cards = useMemo(() => (result === null ? [] : departureCards(result, timeZone)), [result, timeZone]);

  const showOnChart = async (departureIso: string): Promise<void> => {
    if (result === null) return;
    setError(null);
    try {
      await api.showOnChart(result.id, departureIso);
      setOnChart({
        label: cards.find((c) => c.departureIso === departureIso)?.departure ?? departureIso,
        assessmentId: result.id,
        routeId: result.routeId,
      });
    } catch (e) {
      setError(message(e));
    }
  };

  const clearChart = async (): Promise<void> => {
    if (result === null) return;
    setError(null);
    try {
      // What is on the chart may be from another route than the one now shown.
      await api.clearChart(onChart?.routeId ?? result.routeId);
      setOnChart(null);
    } catch (e) {
      setError(message(e));
    }
  };

  const departure = result?.departures.find((d) => d.summary.departure === selected);
  const boat = result?.boat;
  const rows = useMemo(
    () => (departure === undefined || boat === undefined ? [] : segmentRows(departure, tacks, timeZone, boat)),
    [departure, tacks, timeZone, boat],
  );

  return (
    <main class="route-comfort">
      <h1>Route Comfort</h1>
      <RoutePicker
        routes={routes}
        routeId={routeId}
        inputs={inputs}
        timeZone={timeZone}
        busy={busy}
        onRouteChange={chooseRoute}
        onInputsChange={setInputs}
        onRun={() => void run()}
      />
      {error !== null && (
        <p role="alert" class="error">
          {error}
        </p>
      )}
      {result !== null && (
        <>
          <h2>{resultHeading(result, timeZone)}</h2>
          <AdvisoryBanner
            advisory={result.advisory}
            warnings={result.warnings}
            estimates={estimatesBanner(result)}
            boatLines={boatSourcesLines(result)}
            boatConflict={result.boat.conflicts.length > 0}
          />
          <DepartureCards
            cards={cards}
            selected={selected}
            onSelect={select}
            chartDrawing={chartDrawing}
            onShowOnChart={(iso) => void showOnChart(iso)}
          />
          {chartDrawing && (
            <div class="chart-actions">
              <button type="button" onClick={() => void clearChart()}>
                Clear from chart
              </button>
              {onChart !== null && (
                <p role="status" class="chart-status">
                  On the chart: departure {onChart.label}
                  {onChart.assessmentId === result.id ? "." : " (from an earlier run)."}
                </p>
              )}
            </div>
          )}
          {departure !== undefined && (
            <>
              <DiscomfortStrip departure={departure} />
              <SailPlanList {...sailPlanView(departure, timeZone)} />
              <SegmentTable rows={rows} onChooseTack={(index, option) => setTacks((t) => ({ ...t, [index]: option }))} />
            </>
          )}
          <Credit models={result.forecast.models} />
        </>
      )}
    </main>
  );
}
