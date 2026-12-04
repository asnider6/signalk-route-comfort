/**
 * The page (design §10): pick a route and departures, run, then compare departures and read each segment.
 * All state lives here and flows down as props; what to show comes from the pure view model.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Assessment } from '../../src/plugin/store';
import type { Api, RouteChoice } from '../api';
import {
  DEFAULT_OFFSETS_HOURS,
  defaultDepartureInputs,
  departureCards,
  requestDepartures,
  resultHeading,
  segmentRows,
  type TackSelection,
} from '../view';
import { AdvisoryBanner } from './AdvisoryBanner';
import { ComfortTimeline } from './ComfortTimeline';
import { Credit } from './Credit';
import { DepartureCards } from './DepartureCards';
import { RoutePicker } from './RoutePicker';
import { SegmentTable } from './SegmentTable';

export interface AppProps {
  readonly api: Api;
  /** When the page opened; the departure inputs start from here. */
  readonly nowMs: number;
  readonly timeZone: string;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function App({ api, nowMs, timeZone }: AppProps) {
  const [routes, setRoutes] = useState<readonly RouteChoice[]>([]);
  const [routeId, setRouteId] = useState('');
  const [inputs, setInputs] = useState(() => defaultDepartureInputs(nowMs, DEFAULT_OFFSETS_HOURS, timeZone));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Assessment | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [tacks, setTacks] = useState<TackSelection>({});

  useEffect(() => {
    let live = true;
    api.listRoutes().then(
      (list) => {
        if (!live) return;
        setRoutes(list);
        setRouteId((current) => (current === '' ? (list[0]?.id ?? '') : current));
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
      setSelected(a.ranking[0]?.departure ?? null);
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
  const departure = result?.departures.find((d) => d.summary.departure === selected);
  const rows = useMemo(
    () => (departure === undefined ? [] : segmentRows(departure, tacks, timeZone)),
    [departure, tacks, timeZone],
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
          <AdvisoryBanner advisory={result.advisory} warnings={result.warnings} />
          <DepartureCards cards={cards} selected={selected} onSelect={select} />
          {departure !== undefined && (
            <>
              <ComfortTimeline segments={departure.segments} />
              <SegmentTable rows={rows} onChooseTack={(index, option) => setTacks((t) => ({ ...t, [index]: option }))} />
            </>
          )}
          <Credit models={result.forecast.models} />
        </>
      )}
    </main>
  );
}
