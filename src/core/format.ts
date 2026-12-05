/** Number and label formatting for reason strings. SI in, display units out. */
import { mpsToKn, radToDeg } from './units';
import type { WaveKind } from './types';
import type { AngleClass, WaveSide } from './waves';

/** One decimal, with a trailing ".0" dropped. */
const oneDp = (x: number): string => {
  const s = x.toFixed(1);
  return s.endsWith('.0') ? s.slice(0, -2) : s;
};

export const fmtKn = (mps: number): string => `${Math.round(mpsToKn(mps))} kn`;
export const fmtM = (m: number): string => `${oneDp(m)} m`;
export const fmtS = (s: number): string => `${oneDp(s)} s`;
export const fmtHz = (hz: number): string => `${hz.toFixed(2)} Hz`;
export const fmtSteep = (x: number): string => x.toFixed(3);
/** Whole hours, or "under 1 h" when it rounds to 0: the one rule for every hours-of-gap or stretch text. */
export const hoursPhrase = (hours: number): string => (Math.round(hours) >= 1 ? `${Math.round(hours)} h` : "under 1 h");
export const fmtDeg = (rad: number): string => `${((Math.round(radToDeg(rad)) % 360) + 360) % 360}°`;

const WAVE_LABELS: Record<WaveKind, string> = {
  windSea: 'wind sea',
  primarySwell: 'primary swell',
  secondarySwell: 'secondary swell',
  tertiarySwell: 'tertiary swell',
};
export const waveLabel = (kind: WaveKind): string => WAVE_LABELS[kind];

/** "on the starboard beam", "on the port bow", "ahead", "astern". */
export function sideLabel(side: WaveSide, cls: AngleClass): string {
  if (cls === 'head') return 'ahead';
  if (cls === 'following') return 'astern';
  if (side === 'ahead' || side === 'astern') return side;
  return `on the ${side} ${cls}`;
}
