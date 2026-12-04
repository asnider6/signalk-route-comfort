/**
 * The rules engine (design §8.2, §8.3, §15.1–15.3). Every finding carries a reason with the actual numbers.
 * Thresholds come from config (thresholds.ts), never from here.
 */
import { angleDiffRad } from './angles';
import { fmtDeg, fmtHz, fmtKn, fmtKnPrecise, fmtM, fmtS, fmtSteep, sideLabel, waveLabel } from './format';
import type { Thresholds } from './thresholds';
import type { Category, Finding, PointConditions, RuleId, Severity, WaveKind, WaveSystem } from './types';
import { ANGLE_TOL_RAD, isValidWaveSystem, type WaveAnalysis } from './waves';

const RANK: Record<Severity, number> = { info: 0, caution: 1, warning: 2 };
const IMO_NOTE = '(extrapolated from IMO MSC.1/Circ.1228)';
export const NO_WAVE_DATA_REASON = 'No wave data here (sheltered water or outside the wave model): rated on wind only';

/** Head/bow, beam and steep-sea rules are comfort at caution and safety at warning (§15.1). */
const tiered = (severity: Severity): Category => (severity === 'warning' ? 'safety' : 'comfort');

const finding = (rule: RuleId, severity: Severity, category: Category, reason: string, wave?: WaveKind): Finding =>
  wave === undefined ? { rule, severity, category, reason } : { rule, severity, category, reason, wave };

/** A finding plus how bad it is within its severity, to pick the worst across systems (§15.2). */
interface Candidate {
  finding: Finding;
  weight: number;
}

function worst(candidates: Candidate[]): Finding | undefined {
  let best: Candidate | undefined;
  for (const c of candidates) {
    const rank = RANK[c.finding.severity];
    if (best === undefined) best = c;
    else {
      const bestRank = RANK[best.finding.severity];
      if (rank > bestRank || (rank === bestRank && c.weight > best.weight)) best = c;
    }
  }
  return best?.finding;
}

const isFiniteNumber = (x: number | null): x is number => x !== null && Number.isFinite(x);

export function evaluateWind(c: PointConditions, t: Thresholds): Finding[] {
  const out: Finding[] = [];
  if (isFiniteNumber(c.twsMps)) {
    if (c.twsMps > t.windWarningMps) {
      out.push(finding('wind', 'warning', 'safety', `Wind ${fmtKnPrecise(c.twsMps)} (warning above ${fmtKnPrecise(t.windWarningMps)})`));
    } else if (c.twsMps > t.windCautionMps) {
      out.push(finding('wind', 'caution', 'safety', `Wind ${fmtKnPrecise(c.twsMps)} (caution above ${fmtKnPrecise(t.windCautionMps)})`));
    }
  }
  if (isFiniteNumber(c.gustMps) && c.gustMps > t.gustWarningMps) {
    out.push(finding('gust', 'warning', 'safety', `Gusts ${fmtKnPrecise(c.gustMps)} (warning above ${fmtKnPrecise(t.gustWarningMps)})`));
  }
  return out;
}

/** "2.4 m primary swell at 6 s on the starboard beam" */
const describeWave = (w: WaveAnalysis): string =>
  `${fmtM(w.heightM)} ${waveLabel(w.kind)} at ${fmtS(w.periodS)} ${sideLabel(w.side, w.angleClass)}`;
const withSteepness = (w: WaveAnalysis): string => `${describeWave(w)} (steepness ${fmtSteep(w.steepness)})`;

function headSeas(w: WaveAnalysis, t: Thresholds): Candidate | undefined {
  if (w.angleClass !== 'head' && w.angleClass !== 'bow') return undefined;
  let severity: Severity | undefined;
  if (w.heightM > t.headWarningHsM) severity = 'warning';
  else if (w.heightM > t.headCautionHsM && w.steepness > t.headCautionSteepness) severity = 'caution';
  if (severity === undefined) return undefined;
  return { finding: finding('headSeas', severity, tiered(severity), withSteepness(w), w.kind), weight: w.heightM };
}

function beamSeas(w: WaveAnalysis, t: Thresholds): Candidate | undefined {
  if (w.angleClass !== 'beam') return undefined;
  let severity: Severity | undefined;
  if (w.steepness > t.beamWarningSteepness || w.heightM > t.beamWarningHsM) severity = 'warning';
  else if (w.heightM > t.beamCautionHsM) severity = 'caution';
  if (severity === undefined) return undefined;
  return { finding: finding('beamSeas', severity, tiered(severity), withSteepness(w), w.kind), weight: w.heightM };
}

/** Surfing and broaching: always a safety rule (§15.1). */
function followingSeas(w: WaveAnalysis, speedMps: number, t: Thresholds): Candidate | undefined {
  if (w.angleClass !== 'quarter' && w.angleClass !== 'following') return undefined;
  const make = (severity: Severity, reason: string): Candidate => ({
    finding: finding('followingSeas', severity, 'safety', reason, w.kind),
    weight: w.heightM,
  });
  // §15.17: riding with a gentle sea is not a surfing risk; use the surfing caution's steepness gate.
  if (w.ridingWithWaves) {
    return w.steepness > t.surfCautionSteepness
      ? make('warning', `${withSteepness(w)}: riding with the waves: surfing risk`)
      : undefined;
  }
  if (w.heightM > t.followingWarningHsM && w.steepness > t.followingWarningSteepness) {
    return make('warning', `${withSteepness(w)}: broaching risk`);
  }
  const speedAlongWaves = speedMps * Math.cos(Math.PI - w.muRad);
  if (speedAlongWaves >= t.surfSpeedRatio * w.celerityMps && w.steepness > t.surfCautionSteepness) {
    return make(
      'caution',
      `${withSteepness(w)}: surfing risk, ${fmtKn(speedAlongWaves)} with the waves against a wave speed of ${fmtKn(w.celerityMps)}`,
    );
  }
  return undefined;
}

function steepSea(w: WaveAnalysis, t: Thresholds): Candidate | undefined {
  let severity: Severity | undefined;
  if (w.steepness > t.steepWarning) severity = 'warning';
  else if (w.steepness > t.steepCaution) severity = 'caution';
  if (severity === undefined) return undefined;
  return { finding: finding('steepSea', severity, tiered(severity), withSteepness(w), w.kind), weight: w.steepness };
}

function seasickness(w: WaveAnalysis, t: Thresholds): Candidate | undefined {
  const fe = w.encounterFreqHz;
  const te = w.encounterPeriodS;
  if (fe === null || te === null || fe < t.seasickMinHz || fe > t.seasickMaxHz || !(w.heightM > t.seasickMinHsM)) {
    return undefined;
  }
  const reason = `${describeWave(w)}, met every ${fmtS(te)} (${fmtHz(fe)}, in the seasickness band)`;
  return { finding: finding('seasickness', 'info', 'comfort', reason, w.kind), weight: w.heightM };
}

/** Synchronous roll on the beam or quarter, parametric roll in head or following seas (§8.2). */
function rollResonance(w: WaveAnalysis, rollPeriodS: number | null, t: Thresholds): Candidate | undefined {
  const te = w.encounterPeriodS;
  if (rollPeriodS === null || !(rollPeriodS > 0) || te === null) return undefined;
  const make = (what: string): Candidate => ({
    finding: finding(
      'rollResonance',
      'warning',
      'safety',
      `${describeWave(w)}, met every ${fmtS(te)}: ${what} ${IMO_NOTE}`,
      w.kind,
    ),
    weight: w.heightM,
  });
  const cls = w.angleClass;
  if ((cls === 'beam' || cls === 'quarter') && Math.abs(te - rollPeriodS) <= t.rollWindow * rollPeriodS) {
    return make(`close to the boat's ${fmtS(rollPeriodS)} roll period, synchronous roll risk`);
  }
  const half = rollPeriodS / 2;
  if ((cls === 'head' || cls === 'following') && Math.abs(te - half) <= t.rollWindow * half) {
    return make(`close to half the boat's ${fmtS(rollPeriodS)} roll period, parametric roll risk`);
  }
  return undefined;
}

function crossSea(systems: readonly WaveSystem[], t: Thresholds): Finding | undefined {
  const big = systems.filter((s) => s.heightM >= t.crossSeaMinHsM);
  const candidates: Candidate[] = [];
  for (let i = 0; i < big.length; i++) {
    for (let j = i + 1; j < big.length; j++) {
      const [a, b] = [big[i], big[j]];
      if (a === undefined || b === undefined) continue;
      const apart = Math.abs(angleDiffRad(a.fromRad, b.fromRad));
      if (apart < t.crossSeaMinAngleRad - ANGLE_TOL_RAD) continue;
      const [first, second] = a.heightM >= b.heightM ? [a, b] : [b, a];
      const reason =
        `Cross sea: ${fmtM(first.heightM)} ${waveLabel(first.kind)} from ${fmtDeg(first.fromRad)} and ` +
        `${fmtM(second.heightM)} ${waveLabel(second.kind)} from ${fmtDeg(second.fromRad)} (${fmtDeg(apart)} apart)`;
      candidates.push({
        finding: finding('crossSea', 'caution', 'comfort', reason, first.kind),
        weight: Math.min(a.heightM, b.heightM),
      });
    }
  }
  return worst(candidates);
}

/**
 * Wave rules for one sailed option (one heading). `waves` are the analyses at that heading; `all` are the raw
 * systems for the heading-independent cross-sea check. null waves → a single no-wave-data note, no penalty.
 */
export function evaluateOption(
  waves: WaveAnalysis[] | null,
  all: WaveSystem[] | null,
  boat: { speedMps: number; rollPeriodS: number | null },
  t: Thresholds,
  combinedHsM: number | null = null,
  combinedHsSource?: string,
): Finding[] {
  // §15.19: a combined height with no usable breakdown by system must not read as a calm sea.
  const combined = combinedHsM !== null && Number.isFinite(combinedHsM) && combinedHsM >= t.minSystemHsM;
  const source = combinedHsSource === undefined ? '' : ` (${combinedHsSource})`;
  const hs = combinedHsM ?? 0;
  // §15.23: with no direction or period, a big combined sea could be head or beam seas, so it is rated on height
  // alone against the smallest wave-height thresholds, as safety; a small one stays a note with no penalty.
  const combinedSeverity: Severity | undefined =
    hs > Math.min(t.headWarningHsM, t.beamWarningHsM, t.followingWarningHsM)
      ? 'warning'
      : hs > Math.min(t.headCautionHsM, t.beamCautionHsM)
        ? 'caution'
        : undefined;
  const combinedNote = (): Finding[] => [
    combinedSeverity === undefined
      ? finding(
          'noWaveData',
          'info',
          'comfort',
          `${fmtM(hs)} combined sea${source} with no breakdown by wave system: wave rules not applied`,
        )
      : finding(
          'combinedSea',
          combinedSeverity,
          'safety',
          `${fmtM(hs)} combined sea${source}, direction and period unknown: could be head or beam seas; wave rules not applied`,
        ),
  ];
  if (waves === null) return combined ? combinedNote() : [finding('noWaveData', 'info', 'comfort', NO_WAVE_DATA_REASON)];
  const valid = waves.filter(isValidWaveSystem);
  if (valid.length === 0 && combined) return combinedNote();
  const counts = (s: WaveSystem): boolean => isValidWaveSystem(s) && s.heightM >= t.minSystemHsM;
  const used = valid.filter(counts);

  const rules: ((w: WaveAnalysis) => Candidate | undefined)[] = [
    (w) => headSeas(w, t),
    (w) => beamSeas(w, t),
    (w) => followingSeas(w, boat.speedMps, t),
    (w) => steepSea(w, t),
    (w) => seasickness(w, t),
    (w) => rollResonance(w, boat.rollPeriodS, t),
  ];
  const out: Finding[] = [];
  for (const rule of rules) {
    const hits = used.map(rule).filter((c): c is Candidate => c !== undefined);
    const f = worst(hits);
    if (f !== undefined) out.push(f);
  }
  const cross = crossSea((all ?? used).filter(counts), t);
  if (cross !== undefined) out.push(cross);
  return out;
}
