import { timelinePath, timelinePoints } from '../chart';
import type { Departure } from '../view';

export interface ComfortTimelineProps {
  readonly segments: Departure['segments'];
}

const WIDTH = 600;
const HEIGHT = 120;
/** Gridlines at these comfort scores. */
const GRID = [0, 50, 100] as const;

export function ComfortTimeline({ segments }: ComfortTimelineProps) {
  const d = timelinePath(timelinePoints(segments), WIDTH, HEIGHT);
  return (
    <figure class="timeline">
      <svg role="img" aria-label="Comfort over time" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
        {GRID.map((c) => {
          const y = HEIGHT - (c / 100) * HEIGHT;
          return <line key={c} class="grid" x1={0} x2={WIDTH} y1={y} y2={y} />;
        })}
        <path class="timeline-line" d={d} fill="none" vector-effect="non-scaling-stroke" />
      </svg>
      <figcaption>Comfort score, 0 to 100, over the passage. Gaps are past the end of the forecast.</figcaption>
    </figure>
  );
}
