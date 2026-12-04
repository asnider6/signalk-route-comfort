import { useState } from 'preact/hooks';
import type { SegmentRow as Row } from '../view';

export interface SegmentRowProps {
  readonly row: Row;
  readonly onChooseTack: (segmentIndex: number, option: number) => void;
}

const COLUMNS = 9;
const NONE = '—';
const deg = (d: number | null): string => (d === null ? NONE : `${d}°`);
/** Signed TWA: negative is wind on the port side. */
const twa = (d: number | null): string => (d === null ? NONE : `${Math.abs(d)}° ${d < 0 ? 'port' : 'stbd'}`);

export function SegmentRow({ row, onChooseTack }: SegmentRowProps) {
  // Whether the reasons are open is page state only, so it lives with the row.
  const [open, setOpen] = useState(false);
  const reasonsId = `reasons-${row.index}`;
  const { alternative } = row;

  return (
    <>
      <tr class={row.bandClass}>
        <td>{row.number}</td>
        <td>{row.eta}</td>
        <td>{row.legLabel}</td>
        <td>{deg(row.headingDeg)}</td>
        <td>{twa(row.twaDeg)}</td>
        <td>{row.twsKn === null ? NONE : `${row.twsKn} kn`}</td>
        <td>{row.comfort === null ? NONE : `${row.comfort} ${row.band ?? ''}`}</td>
        <td>
          <span>{row.tackLabel}</span>
          {alternative !== null && (
            <button
              type="button"
              aria-label={`Switch tack on segment ${row.number}`}
              onClick={() => onChooseTack(row.index, alternative)}
            >
              Switch
            </button>
          )}
        </td>
        <td>
          {row.reasons.length > 0 && (
            <button
              type="button"
              aria-label={`Reasons for segment ${row.number}`}
              aria-expanded={open}
              aria-controls={reasonsId}
              onClick={() => setOpen((o) => !o)}
            >
              {open ? 'Hide' : 'Why'}
            </button>
          )}
        </td>
      </tr>
      {open && (
        <tr id={reasonsId} class="reasons">
          <td colSpan={COLUMNS}>
            <ul>
              {row.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}
