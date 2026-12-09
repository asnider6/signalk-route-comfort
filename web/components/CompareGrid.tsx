import { compareRows, type CellVerdict, type CompareCell, type CompareColumn } from "../compare";

export interface CompareGridProps {
  readonly columns: readonly CompareColumn[];
  readonly advisory: string;
  readonly warnings: readonly string[];
  readonly onOpen: (column: Extract<CompareColumn, { kind: "assessed" }>) => void;
}

const VERDICT_CLASS: Readonly<Record<CellVerdict, string>> = { within: "", over: "cell-over", cantTell: "cell-cant-tell" };

const cellClass = (cell: CompareCell): string => (cell.verdict === null ? "" : VERDICT_CLASS[cell.verdict]);

/** Routes as columns in tick order, one row per kind; the limits mark each cell, and nothing is ranked. */
export function CompareGrid({ columns, advisory, warnings, onOpen }: CompareGridProps) {
  const rows = compareRows(columns);
  return (
    <>
      <section class="advisory" aria-label="Comparison advisory">
        <p>{advisory}</p>
        {warnings.length > 0 && (
          <ul class="warnings">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </section>
      <div class="compare-scroll">
        <table class="compare-grid" aria-label="Route comparison">
          <thead>
            <tr>
              <td />
              {columns.map((c) => (
                <th key={c.routeId} scope="col">
                  {c.name}
                  {c.kind === "assessed" && (
                    <>
                      {" "}
                      <button type="button" aria-label={`Open ${c.name}`} onClick={() => onOpen(c)}>
                        Open
                      </button>
                    </>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                {row.cells.map((cell, i) => {
                  const column = columns[i];
                  if (cell !== null) {
                    return (
                      <td key={column?.routeId ?? i} class={cellClass(cell)}>
                        <div>{cell.text}</div>
                        {cell.note !== null && <div class="cell-note">{cell.note}</div>}
                      </td>
                    );
                  }
                  return r === 0 && column?.kind === "error" ? (
                    <td key={column.routeId} class="cell-error" rowSpan={rows.length}>
                      {column.error}
                    </td>
                  ) : null;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
