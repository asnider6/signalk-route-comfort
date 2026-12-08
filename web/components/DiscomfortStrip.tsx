import { discomfortLanes, sailLane, STRIP_WIDTH } from "../chart";
import type { Departure } from "../view";

export interface DiscomfortStripProps {
  readonly departure: Departure;
}

const WIDTH = STRIP_WIDTH;
const LANE_HEIGHT = 16;
const LOW_MARK_HEIGHT = 3;
const SAIL_MARK_HEIGHT = 3;
/** The sail lane's patterns in words: depth is shown by pattern as well as colour. */
const SAIL_PATTERN_COUNT = 6;
const SAIL_PATTERN: Readonly<Record<string, string>> = {
  "sail-0": "plain",
  "sail-1": "bottom line",
  "sail-2": "stripes",
  "sail-3": "grid",
  "sail-4": "stripes and bottom line",
  "sail-5": "solid dark",
};
/** Each level and its pattern in words: colour is never the only difference. */
const LEGEND = [
  ["none", "none"],
  ["low", "low (top line)"],
  ["moderate", "moderate (diagonal lines)"],
  ["high", "high (dots)"],
  ["unknown", "unknown (crosshatch)"],
] as const;

/**
 * One lane per discomfort kind across the passage, with a tick for each hazard. Patterns carry the levels as well as
 * colour: low a top line, moderate diagonal lines, high dots, unknown a crosshatch. Over a forecast gap the hazard lane
 * is crosshatched too, so it never reads as checked and clear.
 */
export function DiscomfortStrip({ departure }: DiscomfortStripProps) {
  const { lanes, hazards, gaps } = discomfortLanes(departure.segments, WIDTH);
  const sail = sailLane(departure, WIDTH);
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
          <pattern id="stripes-sail" width="5" height="8" patternUnits="userSpaceOnUse">
            <line x1="1.5" y1="0" x2="1.5" y2="8" class="sail-stripe" />
          </pattern>
          <pattern id="grid-sail" width="5" height="5" patternUnits="userSpaceOnUse">
            <line x1="1.5" y1="0" x2="1.5" y2="5" class="sail-stripe" />
            <line x1="0" y1="1.5" x2="5" y2="1.5" class="sail-stripe" />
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
                {c.level === "low" && <rect class="cell-low" x={c.x} y={0} width={c.width} height={LOW_MARK_HEIGHT} />}
                {c.level === "moderate" && <rect class="cell-moderate" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />}
                {c.level === "high" && <rect class="cell-high" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />}
                <title>{`${lane.label}: ${c.level}`}</title>
              </g>
            ))}
          </svg>
        </div>
      ))}
      <div class="lane-row">
        <span class="lane-label">{sail.label}</span>
        <svg class="lane sail-lane" role="img" aria-label={sail.summary} viewBox={`0 0 ${WIDTH} ${LANE_HEIGHT}`} preserveAspectRatio="none">
          {sail.cells.map((c, i) => (
            <g key={i} class={c.className}>
              <rect class="cell" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />
              {c.className === "sail-1" && (
                <rect class="cell-sail-1" x={c.x} y={LANE_HEIGHT - SAIL_MARK_HEIGHT} width={c.width} height={SAIL_MARK_HEIGHT} />
              )}
              {c.className === "sail-2" && <rect class="cell-sail-stripes" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />}
              {c.className === "sail-3" && <rect class="cell-sail-grid" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />}
              {c.className === "sail-4" && <rect class="cell-sail-stripes" x={c.x} y={0} width={c.width} height={LANE_HEIGHT} />}
              {c.className === "sail-4" && (
                <rect class="cell-sail-1" x={c.x} y={LANE_HEIGHT - SAIL_MARK_HEIGHT} width={c.width} height={SAIL_MARK_HEIGHT} />
              )}
              <title>{`${sail.label}: ${c.label}`}</title>
            </g>
          ))}
        </svg>
      </div>
      <ul class="legend" aria-label="Sail steps">
        {/* Keyed by position: steps past the sixth reuse a class. */}
        {sail.steps.map((s, i) => (
          <li key={i} class={s.className}>
            <span class="swatch" aria-hidden="true" /> {s.name} ({SAIL_PATTERN[s.className] ?? "solid"})
          </li>
        ))}
        <li class="sail-motoring">
          <span class="swatch" aria-hidden="true" /> motoring (empty)
        </li>
        {sail.steps.length > SAIL_PATTERN_COUNT && <li class="legend-note">Patterns repeat past the sixth step.</li>}
      </ul>
      <div class="lane-row">
        <span class="lane-label">Hazards</span>
        <svg
          class="hazard-lane"
          role="img"
          aria-label="Hazards by segment"
          viewBox={`0 0 ${WIDTH} ${LANE_HEIGHT}`}
          preserveAspectRatio="none"
        >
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
