import type { SegmentRow as Row } from '../view';
import { SegmentRow } from './SegmentRow';

export interface SegmentTableProps {
  readonly rows: readonly Row[];
  readonly onChooseTack: (segmentIndex: number, option: number) => void;
}

export function SegmentTable({ rows, onChooseTack }: SegmentTableProps) {
  return (
    <table class="segments" aria-label="Segments">
      <thead>
        <tr>
          <th>#</th>
          <th>ETA</th>
          <th>Leg</th>
          <th>Heading</th>
          <th>TWA</th>
          <th>TWS</th>
          <th>Comfort</th>
          <th>Safety</th>
          <th>Tack</th>
          <th>Reasons</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <SegmentRow key={row.index} row={row} onChooseTack={onChooseTack} />
        ))}
      </tbody>
    </table>
  );
}
