/**
 * The view model (design §10, §15.21): turns a stored assessment into what the page shows.
 * Pure and framework-free: no Preact, no DOM, no clock. Components only render what this returns.
 */
import { comfortBand, comfortScore, safetyLevel, type ComfortBand, type SafetyLevel } from '../src/core/score';
import type { SegmentResult } from '../src/core/summary';
import { mpsToKn, radToDeg } from '../src/core/units';
import type { Assessment } from '../src/plugin/store';

export type Departure = Assessment['departures'][number];

/** Segment index → chosen option index. Segments missing here show the recommended option. */
export type TackSelection = Readonly<Record<number, number>>;

export interface DepartureCard {
  readonly departureIso: string;
  readonly departure: string;
  readonly rank: number;
  readonly rankLabel: string;
  readonly totalLabel: string;
  readonly costLabel: string;
  readonly worstLabel: string;
  readonly roughLabel: string;
  readonly nightLabel: string;
  readonly warnings: number;
  readonly complete: boolean;
  /** "Whole passage", or how many segments are past the forecast. */
  readonly forecastLabel: string;
}

export interface SegmentRow {
  readonly index: number;
  /** 1-based, as in Freeboard notes. */
  readonly number: number;
  readonly eta: string;
  readonly legLabel: string;
  readonly mode: SegmentResult['mode'];
  readonly headingDeg: number | null;
  /** Signed: positive = wind on the starboard side. */
  readonly twaDeg: number | null;
  readonly twsKn: number | null;
  readonly comfort: number | null;
  readonly band: ComfortBand | null;
  readonly bandClass: string;
  readonly safety: SafetyLevel | null;
  readonly reasons: readonly string[];
  readonly hasTackChoice: boolean;
  /** Index of the option shown; -1 when there is none. */
  readonly chosen: number;
  /** The option a "switch tack" control moves to; null when there is no choice. */
  readonly alternative: number | null;
  readonly tackLabel: string;
  readonly headingLabel: string;
  readonly twaLabel: string;
  readonly twsLabel: string;
  readonly comfortLabel: string;
  readonly safetyLabel: string;
}

const MINUTES_PER_HOUR = 60;

/** "13 h 20 min"; "45 min" under an hour. */
export function formatDuration(hours: number): string {
  const total = Math.round(hours * MINUTES_PER_HOUR);
  const h = Math.floor(total / MINUTES_PER_HOUR);
  const m = total % MINUTES_PER_HOUR;
  return h === 0 ? `${m} min` : `${h} h ${String(m).padStart(2, '0')} min`;
}

export const bandClass = (band: ComfortBand | null): string => `band-${band ?? 'none'}`;

const formatTime = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));

const NONE = '—';
const PART_ONLY = ' (forecast part only)';
const NONE_IN_PART = 'None in the forecast part';

/** For a departure past the forecast, a figure covers the forecast part only and must say so (§15.9). */
const partial = (label: string | null, complete: boolean): string => {
  if (complete) return label ?? 'None';
  return label === null ? NONE_IN_PART : `${label}${PART_ONLY}`;
};

const durationOrNull = (hours: number): string | null =>
  Math.round(hours * MINUTES_PER_HOUR) === 0 ? null : formatDuration(hours);

function costLabel(timeCostHours: number | null): string {
  if (timeCostHours === null) return 'forecast incomplete';
  return Math.round(timeCostHours * MINUTES_PER_HOUR) === 0 ? 'fastest' : `+${formatDuration(timeCostHours)}`;
}

function worstLabel(s: Departure['summary']): string | null {
  if (s.worstSegment === null) return null;
  const level = s.worstSafety === 'none' ? '' : ` (${s.worstSafety})`;
  return `Segment ${s.worstSegment + 1}${level}`;
}

function forecastLabel(d: Departure): string {
  const past = d.segments.filter((s) => s.mode === 'noForecast').length;
  return d.summary.complete ? 'Whole passage' : `${past} of ${d.segments.length} segments without a forecast`;
}

/** "Shilshole to Neah Bay, assessed Wed, Dec 2, 16:00": which route and run the page is showing. */
export const resultHeading = (a: Readonly<Assessment>, timeZone: string): string =>
  `${a.routeName ?? a.routeId}, assessed ${formatTime(a.createdAt, timeZone)}`;

/** One card per ranked departure, best first. */
export function departureCards(a: Readonly<Assessment>, timeZone: string): readonly DepartureCard[] {
  return a.ranking.flatMap((r) => {
    const d = a.departures.find((x) => x.summary.departure === r.departure);
    if (d === undefined) return [];
    const s = d.summary;
    return [
          {
            departureIso: s.departure,
            departure: formatTime(s.departure, timeZone),
            rank: r.rank,
            rankLabel: `#${r.rank}`,
            totalLabel: formatDuration(s.totalHours),
            costLabel: costLabel(r.timeCostHours),
            worstLabel: partial(worstLabel(s), s.complete),
            roughLabel: partial(durationOrNull(s.roughHours), s.complete),
            nightLabel: partial(durationOrNull(s.nightRoughHours), s.complete),
            warnings: s.warnings,
            complete: s.complete,
            forecastLabel: forecastLabel(d),
          },
        ];
  });
}

const toDeg = (rad: number): number => Math.round(radToDeg(rad));
const toBearingDeg = (rad: number): number => ((toDeg(rad) % 360) + 360) % 360;
const orNone = <T,>(v: T | null, f: (x: T) => string): string => (v === null ? NONE : f(v));
/** Signed TWA: negative is wind on the port side; dead ahead or astern has no side. */
const twaText = (d: number): string => (Math.abs(d) % 180 === 0 ? `${Math.abs(d)}°` : `${Math.abs(d)}° ${d < 0 ? 'port' : 'stbd'}`);
const SAFETY_LABEL: Readonly<Record<SafetyLevel, string>> = { none: 'None', info: 'Info', caution: 'Caution', warning: 'Warning' };

function tackLabel(s: SegmentResult, chosen: number): string {
  const tack = s.options[chosen]?.option.tack;
  if (s.mode === 'noForecast' || tack === undefined) return 'No forecast';
  if (s.mode === 'motoring') return 'Motoring';
  if (tack === 'direct') return 'Direct';
  const side = tack === 'port' ? 'Port' : 'Starboard';
  const manoeuvre = s.mode === 'gybing' ? 'gybe' : 'tack';
  return `${side} ${manoeuvre}${chosen === s.recommended ? ' (recommended)' : ''}`;
}

const chosenOption = (s: SegmentResult, selection: TackSelection): number => {
  const pick = selection[s.index];
  return pick !== undefined && s.options[pick] !== undefined ? pick : s.recommended;
};

function segmentRow(s: SegmentResult, selection: TackSelection, timeZone: string): SegmentRow {
  const chosen = chosenOption(s, selection);
  const picked = s.options[chosen];
  // Score the shown option exactly as the core scores the recommended one: wind findings plus the option's.
  const findings = picked === undefined ? [] : [...s.windFindings, ...picked.findings];
  const comfort = picked === undefined ? null : comfortScore(findings);
  const band = comfort === null ? null : comfortBand(comfort);
  const headingDeg = picked === undefined ? null : toBearingDeg(picked.option.headingRad);
  const twaDeg = picked === undefined ? null : toDeg(picked.option.twaRad);
  const twsKn = s.twsMps === null ? null : Math.round(mpsToKn(s.twsMps));
  const safety = picked === undefined ? null : safetyLevel(findings);
  return {
    index: s.index,
    number: s.index + 1,
    eta: formatTime(s.startTime, timeZone),
    legLabel: `Leg ${s.legIndex + 1}`,
    mode: s.mode,
    headingDeg,
    twaDeg,
    twsKn,
    comfort,
    band,
    bandClass: bandClass(band),
    safety,
    reasons: [...findings.map((f) => f.reason), ...s.notes],
    hasTackChoice: s.options.length > 1,
    chosen: picked === undefined ? -1 : chosen,
    alternative: s.options.length > 1 ? (chosen + 1) % s.options.length : null,
    tackLabel: tackLabel(s, chosen),
    headingLabel: orNone(headingDeg, (d) => `${d}°`),
    twaLabel: orNone(twaDeg, twaText),
    twsLabel: orNone(twsKn, (k) => `${k} kn`),
    comfortLabel: orNone(comfort, (c) => `${c} ${comfortBand(c)}`),
    safetyLabel: orNone(safety, (l) => SAFETY_LABEL[l]),
  };
}

/** One row per segment, showing the chosen tack where there is a choice, else the recommended one. */
export function segmentRows(d: Readonly<Departure>, selection: TackSelection, timeZone: string): readonly SegmentRow[] {
  return d.segments.map((s) => segmentRow(s, selection, timeZone));
}

const HOUR_MS = 3600_000;

/** The plugin's default departure offsets (DEFAULT_SETTINGS); a test keeps the two in step. */
export const DEFAULT_OFFSETS_HOURS: readonly number[] = [0, 6, 12, 24];

/** How far the zone's wall clock is ahead of UTC at this instant, in ms. */
function zoneOffsetMs(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)?.value);
  const wallAsUtc = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
  return wallAsUtc - Math.floor(ms / 1000) * 1000;
}

/** A wall-clock time held in UTC fields, as a datetime-local value ("2026-12-03T07:00"). */
const wallToInput = (wallMs: number): string => new Date(wallMs).toISOString().slice(0, 16);

/** The departure inputs a new page starts with: the next whole local hour, plus each offset. */
export function defaultDepartureInputs(nowMs: number, offsetsHours: readonly number[], timeZone: string): readonly string[] {
  const nextHour = Math.ceil((nowMs + zoneOffsetMs(nowMs, timeZone)) / HOUR_MS) * HOUR_MS;
  return offsetsHours.map((h) => wallToInput(nextHour + h * HOUR_MS));
}

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** A datetime-local value read as a time in `timeZone`, as ISO 8601 UTC; null when it isn't one. */
export function localInputToIso(value: string, timeZone: string): string | null {
  const m = LOCAL_INPUT.exec(value.trim());
  if (m === null) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const wallAsUtc = Date.UTC(y, mo - 1, d, h, mi);
  // Two passes, because the offset to use is the one at the answer, which may differ across a DST change.
  const first = wallAsUtc - zoneOffsetMs(wallAsUtc, timeZone);
  return new Date(wallAsUtc - zoneOffsetMs(first, timeZone)).toISOString();
}

/** The departures to send; undefined when none are filled in, so the plugin uses its configured offsets. */
export function requestDepartures(inputs: readonly string[], timeZone: string): readonly string[] | undefined {
  const isos = inputs.flatMap((v) => {
    const iso = localInputToIso(v, timeZone);
    return iso === null ? [] : [iso];
  });
  return isos.length === 0 ? undefined : isos;
}

/** Who runs each forecast model, by model-name prefix (Open-Meteo's naming). */
const PROVIDERS: readonly (readonly [RegExp, string])[] = [
  [/^meteofrance/, 'Météo-France'],
  [/^(gfs|ncep|hrrr)/, 'NOAA'],
  [/^ecmwf/, 'ECMWF'],
  [/^(icon|dwd)/, 'DWD'],
  [/^gem/, 'Environment and Climate Change Canada'],
  [/^(ukmo|metoffice)/, 'Met Office'],
  [/^jma/, 'JMA'],
];

const modelCredit = (model: string): string => {
  const provider = PROVIDERS.find(([re]) => re.test(model))?.[1];
  return provider === undefined ? model : `${provider} (${model})`;
};

export interface CreditParts {
  readonly before: string;
  readonly link: string;
  readonly href: string;
  readonly after: string;
}

/** The CC BY 4.0 credit the data's licence requires (design §9.1), in parts so the page can link Open-Meteo. */
export const creditParts = (models: readonly string[]): CreditParts => ({
  before: 'Forecast data from ',
  link: 'Open-Meteo.com',
  href: 'https://open-meteo.com/',
  after: `, CC BY 4.0, free for non-commercial use only. Models: ${models.map(modelCredit).join(', ')}.`,
});

export const creditLine = (models: readonly string[]): string => {
  const p = creditParts(models);
  return `${p.before}${p.link}${p.after}`;
};
