import { discomfortLanes } from '../chart';
import type { Departure } from '../view';

export interface DiscomfortStripProps {
  readonly segments: Departure['segments'];
}

const WIDTH = 600;
const LANE_HEIGHT = 16;
const LOW_MARK_HEIGHT = 3;
/** Each level and its pattern in words: colour is never the only difference. */
const LEGEND = [
  ['none', 'none'],
  ['low', 'low (top line)'],
  ['moderate', 'moderate (diagonal lines)'],
  ['high', 'high (dots)'],
  ['unknown', 'unknown (crosshatch)'],
] as const;

/**
 * One lane per discomfort kind across the passage, with a tick for each hazard. Patterns carry the levels as well as
 * colour: low a top line, moderate diagonal lines, high dots, unknown a crosshatch. Over a forecast gap the hazard lane
 * is crosshatched too, so it never reads as checked and clear.
 */
export function DiscomfortStrip({ segments }: DiscomfortStripProps) {
  const { lanes, hazards, gaps } = discomfortLanes(segments, WIDTH);
  return (
    <figure class="strip" aria-label="Discomfort over time">
      <svg width="0" height="0" aria-hidden="true" focusable="false" class="defs">
        <defs>
          <pattern id="hatch-unknown" width="6" height="6" patternUnits="userSpaceOnUse">
            <rect width="6" height="6" class="hatch-base" />
            <line x1="0" y1="0" x2="6" y2="6" class="hatch-line" />
            <line x1="0" y1="6" x2="6" y2="0" class="hatch-line" />
          </pattern>
          <pattern id="lines-moderate" width="8" height="8" patternUnits="userSpaceOnUse">
            <line x1="0" y1="8" x2="8" y2="0" class="moderate-line" />
          </pattern>
          <pattern id="dots-high" width="5" height="5" patternUnits="userSpaceOnUse">
            <circle cx="2.5" cy="2.5" r="1.2" class="dot" />
          </pattern>
        </defs>
      </svg>
      {lanes.map((lane) => (
        <div class="lane-row" key={lane.kind}>
          <span class="lane-label">{lane.label}</span>
          <svg
            class="lane"
            data-kind={lane.kind}
            role="img"
            aria-label={lane.summary}
            viewBox={`0 0 ${WIDTH} ${LANE_HEIGHT}`}
            preserveAspectRatio="none"
          >
            {lane.cells.map((c, i) => (
              <g key={i} class={`level-${c.level}`}>
                <rect class="cell" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />
                {c.level === 'low' && <rect class="cell-low" x={c.x} y={0} width={c.width} height={LOW_MARK_HEIGHT} />}
                {c.level === 'moderate' && <rect class="cell-moderate" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />}
                {c.level === 'high' && <rect class="cell-high" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />}
                <title>{`${lane.label}: ${c.level}`}</title>
              </g>
            ))}
          </svg>
        </div>
      ))}
      <div class="lane-row">
        <span class="lane-label">Hazards</span>
        <svg class="hazard-lane" role="img" aria-label="Hazards by segment" viewBox={`0 0 ${WIDTH} ${LANE_HEIGHT}`} preserveAspectRatio="none">
          {gaps.map((g, i) => (
            <g key={`gap-${i}`} class="hazard-gap level-unknown">
              <rect class="cell" x={g.x} y={0} width={g.width} height={LANE_HEIGHT} />
              <title>Hazards: unknown</title>
            </g>
          ))}
          {hazards.map((h, i) => (
            <g key={i} class={`hazard-mark hazard-${h.severity}`}>
              <rect x={Math.min(h.x, WIDTH - 4)} y={0} width={4} height={LANE_HEIGHT} />
              <title>{h.title}</title>
            </g>
          ))}
        </svg>
      </div>
      <figcaption>
        <ul class="legend" aria-label="Levels">
          {LEGEND.map(([level, text]) => (
            <li key={level} class={`level-${level}`}>
              <span class="swatch" aria-hidden="true" /> {text}
            </li>
          ))}
        </ul>
        Discomfort by kind over the passage. Crosshatch means unknown, in the hazard lane too. A tick marks a safety hazard.
      </figcaption>
    </figure>
  );
}
