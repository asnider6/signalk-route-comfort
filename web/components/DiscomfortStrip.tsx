import { discomfortLanes } from '../chart';
import type { Departure } from '../view';

export interface DiscomfortStripProps {
  readonly segments: Departure['segments'];
}

const WIDTH = 600;
const LANE_HEIGHT = 16;
const LEVELS = ['none', 'low', 'moderate', 'high', 'unknown'] as const;

const levelText = (level: string): string => (level === 'unknown' ? 'unknown (no forecast)' : level);

/** One lane per discomfort kind across the passage, with a tick for each hazard. Colour never carries a level alone. */
export function DiscomfortStrip({ segments }: DiscomfortStripProps) {
  const { lanes, hazards } = discomfortLanes(segments, WIDTH);
  return (
    <figure class="strip" aria-label="Discomfort over time">
      <svg width="0" height="0" aria-hidden="true" focusable="false" class="defs">
        <defs>
          <pattern id="hatch-unknown" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" class="hatch-base" />
            <line x1="0" y1="0" x2="0" y2="6" class="hatch-line" />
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
            aria-label={`${lane.label} by segment`}
            viewBox={`0 0 ${WIDTH} ${LANE_HEIGHT}`}
            preserveAspectRatio="none"
          >
            {lane.cells.map((c, i) => (
              <g key={i} class={`level-${c.level}`}>
                <rect class="cell" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />
                {c.level === 'high' && <rect class="cell-high" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />}
                <title>{`${lane.label}: ${levelText(c.level)}`}</title>
              </g>
            ))}
          </svg>
        </div>
      ))}
      <div class="lane-row">
        <span class="lane-label">Hazards</span>
        <svg class="hazard-lane" role="img" aria-label="Hazards by segment" viewBox={`0 0 ${WIDTH} ${LANE_HEIGHT}`} preserveAspectRatio="none">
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
          {LEVELS.map((l) => (
            <li key={l} class={`level-${l}`}>
              <span class="swatch" aria-hidden="true" /> {l}
            </li>
          ))}
        </ul>
        Discomfort by kind over the passage. Hatched means unknown: no forecast. A tick marks a safety hazard.
      </figcaption>
    </figure>
  );
}
