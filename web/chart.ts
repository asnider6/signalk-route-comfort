/**
 * The discomfort strip's geometry (design 2026-12-03 §12): one lane per discomfort kind, a cell per segment,
 * and a tick per hazard. Pure: no DOM, no Preact.
 */
import { DISCOMFORT_KINDS, DISCOMFORT_LABEL, type DiscomfortKind, type Level } from '../src/core/discomfort';
import { HAZARD_LABEL, type HazardSeverity } from '../src/core/hazards';
import type { SegmentReport } from '../src/core/report';
import { sentenceCase } from './text';

export interface LaneCell {
  readonly x: number;
  readonly width: number;
  readonly level: Level;
}

export interface Lane {
  readonly kind: DiscomfortKind;
  readonly label: string;
  readonly cells: readonly LaneCell[];
}

export interface HazardMark {
  readonly x: number;
  readonly severity: HazardSeverity;
  readonly title: string;
}

const oneDp = (n: number): number => Math.round(n * 10) / 10;

/**
 * Time maps linearly across `width`, from the first start to the last end. A segment with no forecast has level
 * `unknown` in every lane: a gap is never drawn as the lowest level.
 */
export function discomfortLanes(
  segments: readonly SegmentReport[],
  width: number,
): { readonly lanes: readonly Lane[]; readonly hazards: readonly HazardMark[] } {
  const starts = segments.map((s) => Date.parse(s.startTime));
  const t0 = Math.min(...starts);
  const span = Math.max(...segments.map((s) => Date.parse(s.endTime))) - t0;
  const x = (timeMs: number): number => (span > 0 ? oneDp(((timeMs - t0) / span) * width) : 0);
  const chosen = (s: SegmentReport): SegmentReport['options'][number] | undefined => s.options[s.recommended];

  return {
    lanes: DISCOMFORT_KINDS.map((kind) => ({
      kind,
      label: sentenceCase(DISCOMFORT_LABEL[kind]),
      cells: segments.map((s) => ({
        x: x(Date.parse(s.startTime)),
        width: oneDp(x(Date.parse(s.endTime)) - x(Date.parse(s.startTime))),
        level: chosen(s)?.discomfort[kind].level ?? 'unknown',
      })),
    })),
    hazards: segments.flatMap((s) =>
      (chosen(s)?.hazards ?? []).map((h) => ({
        x: x(Date.parse(s.startTime)),
        severity: h.severity,
        title: `Segment ${s.index + 1}, ${h.severity}, ${HAZARD_LABEL[h.kind]}: ${h.reason}`,
      })),
    ),
  };
}
