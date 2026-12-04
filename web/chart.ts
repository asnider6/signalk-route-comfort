/** The comfort-over-time chart as an SVG path (design §10). Pure: no DOM. */

export interface TimelinePoint {
  readonly timeMs: number;
  /** 0–100; null where there is no score (past the forecast). */
  readonly comfort: number | null;
}

const MAX_COMFORT = 100;
const oneDp = (n: number): number => Math.round(n * 10) / 10;

/**
 * Time runs left to right across `width`; comfort 100 is the top and 0 the bottom of `height`.
 * A null breaks the line: the next point starts a new subpath with M, so a gap is never drawn as a slope.
 */
export function timelinePath(points: readonly TimelinePoint[], width: number, height: number): string {
  const times = points.map((p) => p.timeMs);
  const t0 = Math.min(...times);
  const span = Math.max(...times) - t0;
  const x = (t: number): number => (span > 0 ? oneDp(((t - t0) / span) * width) : 0);
  const y = (c: number): number => oneDp(height - (c / MAX_COMFORT) * height);

  return points
    .map((p, i) => {
      if (p.comfort === null) return '';
      const command = i > 0 && points[i - 1]?.comfort !== null ? 'L' : 'M';
      return `${command}${x(p.timeMs)} ${y(p.comfort)}`;
    })
    .filter((part) => part !== '')
    .join(' ');
}

/** One point per segment, at its middle in time, scored as stored (the recommended option). */
export function timelinePoints(
  segments: readonly { readonly startTime: string; readonly endTime: string; readonly comfort: number | null }[],
): readonly TimelinePoint[] {
  return segments.map((s) => ({
    timeMs: (Date.parse(s.startTime) + Date.parse(s.endTime)) / 2,
    comfort: s.comfort,
  }));
}
