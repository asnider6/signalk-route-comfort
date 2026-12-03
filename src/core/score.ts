/** Comfort score, safety level and tack recommendation (design §8.4, §15.1, §15.5). */
import type { SailedOption } from './timeline';
import type { Finding, Severity } from './types';
import type { WaveAnalysis } from './waves';

/** Comfort penalty per finding (§8.4). A designer's call, meant to be tuned. */
export const PENALTY: Readonly<Record<Severity, number>> = Object.freeze({ info: 5, caution: 15, warning: 35 });

export type ComfortBand = 'easy' | 'moderate' | 'rough' | 'severe';
export type SafetyLevel = Severity | 'none';

const SAFETY_RANK: Record<SafetyLevel, number> = { none: 0, info: 1, caution: 2, warning: 3 };

/** 100 minus a penalty for every finding, comfort or safety (§15.1), floored at 0. "No wave data" is a note, not a penalty. */
export function comfortScore(findings: readonly Finding[]): number {
  const penalty = findings.reduce((sum, f) => (f.rule === 'noWaveData' ? sum : sum + PENALTY[f.severity]), 0);
  return Math.max(0, 100 - penalty);
}

export function comfortBand(score: number): ComfortBand {
  if (score >= 80) return 'easy';
  if (score >= 60) return 'moderate';
  if (score >= 35) return 'rough';
  return 'severe';
}

export function safetyLevel(findings: readonly Finding[]): SafetyLevel {
  let worst: SafetyLevel = 'none';
  for (const f of findings) {
    if (f.category === 'safety' && SAFETY_RANK[f.severity] > SAFETY_RANK[worst]) worst = f.severity;
  }
  return worst;
}

export interface ScoredOption {
  option: SailedOption;
  /** The wave analyses at this option's heading; null when there is no wave data. */
  waves: WaveAnalysis[] | null;
  findings: Finding[];
  comfort: number;
  band: ComfortBand;
  safety: SafetyLevel;
}

/**
 * Negative when a is the better choice. Safety first: a more comfortable tack never wins if it is less
 * safe (§8.4). Then comfort, then the longer tack, then starboard (§15.5: both tacks make the same speed
 * along the leg, so "the faster tack" never breaks a tie).
 */
function compareOptions(a: ScoredOption, b: ScoredOption): number {
  return (
    SAFETY_RANK[a.safety] - SAFETY_RANK[b.safety] ||
    b.comfort - a.comfort ||
    Number(b.option.longerTack) - Number(a.option.longerTack) ||
    Number(b.option.tack === 'starboard') - Number(a.option.tack === 'starboard')
  );
}

/** Index of the recommended option. A single (direct or motoring) option is always 0. */
export function recommendTack(options: readonly ScoredOption[]): number {
  let best = 0;
  options.forEach((o, i) => {
    const current = options[best];
    if (current !== undefined && compareOptions(o, current) < 0) best = i;
  });
  return best;
}
