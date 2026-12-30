import type { CSSProperties } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { GridCell, PivotGridModel, Toggle } from "../../../lib/pivotLayout";
import type { DrillThrough } from "../types";

const MAX_ROWS = 1000;
const MAX_COLUMNS = 200;
// With several label columns each needs a fixed width, so the next can be
// offset from it. Beyond three, freezing them would crowd out the values.
const LABEL_WIDTH = 124;
const FROZEN_LIMIT = 3;

type Props = {
  grid: PivotGridModel;
  onToggle?: (t: Toggle) => void;
  onSort?: (fieldId: string) => void;
  onDrillThrough?: (d: DrillThrough) => void;
};

const base: CSSProperties = {
  padding: "4px 8px",
  borderBottom: "1px solid var(--border)",
  borderRight: "1px solid var(--border)",
  whiteSpace: "nowrap",
};

export function PivotGrid({ grid, onToggle, onSort, onDrillThrough }: Props) {
  const lastColumn = grid.labelColumns + MAX_COLUMNS;
  const rows = grid.body.slice(0, MAX_ROWS);
  const clipped = grid.body.length > MAX_ROWS || grid.valueColumns > MAX_COLUMNS;

  const several = grid.labelColumns > 1 && grid.labelColumns <= FROZEN_LIMIT;
  const frozen = (col: number): CSSProperties =>
    col === 0 || (several && col < grid.labelColumns)
      ? {
          position: "sticky",
          left: col * (LABEL_WIDTH + 17), // content + padding + border
          background: "var(--surface)",
        }
      : {};
  const label = (cell: GridCell) => (
    <div
      title={several ? cell.text : undefined}
      style={several ? { width: LABEL_WIDTH, overflow: "hidden", textOverflow: "ellipsis" } : undefined}
    >
      {toggle(cell)}
      {cell.text}
    </div>
  );

  const toggle = (cell: GridCell) =>
    cell.toggle &&
    onToggle && (
      <button
        type="button"
        className="no-drag"
        onClick={() => onToggle(cell.toggle!)}
        aria-label={`${cell.toggle.collapsed ? "Expand" : "Collapse"} ${cell.text}`}
        aria-expanded={!cell.toggle.collapsed}
        style={{ border: 0, background: "transparent", padding: 0, marginRight: 4, verticalAlign: "middle" }}
      >
        {cell.toggle.collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
      </button>
    );

  return (
    <>
      <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 13, minWidth: "100%" }}>
        <thead style={{ position: "sticky", top: 0, zIndex: 2, background: "var(--surface)" }}>
          {grid.header.map((cells, r) => (
            <tr key={r}>
              {cells
                .filter((c) => c.col! < lastColumn)
                .map((cell) => (
                  <th
                    key={cell.col}
                    rowSpan={cell.rowSpan}
                    colSpan={Math.min(cell.colSpan ?? 1, lastColumn - cell.col!)}
                    onClick={
                      cell.sortFieldId && onSort ? () => onSort(cell.sortFieldId!) : undefined
                    }
                    title={cell.sortFieldId ? "Click to reverse the sort order" : undefined}
                    style={{
                      ...base,
                      ...frozen(cell.col!),
                      zIndex: cell.col! < grid.labelColumns ? 3 : undefined,
                      textAlign: cell.col! < grid.labelColumns ? "left" : "center",
                      verticalAlign: "top",
                      cursor: cell.sortFieldId && onSort ? "pointer" : undefined,
                    }}
                  >
                    {cell.col! < grid.labelColumns ? (
                      label(cell)
                    ) : (
                      <>
                        {toggle(cell)}
                        {cell.text}
                      </>
                    )}
                  </th>
                ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {rows.map((line, r) => {
            const bold = line.kind !== "item";
            return (
              <tr key={r} style={{ fontWeight: bold ? 600 : 400 }}>
                {line.labels.map((cell, c) => (
                  <td
                    key={c}
                    style={{
                      ...base,
                      ...frozen(c),
                      zIndex: 1,
                      paddingLeft: 8 + (cell.indent ?? 0) * 16,
                    }}
                  >
                    {label(cell)}
                  </td>
                ))}
                {line.values.slice(0, MAX_COLUMNS).map((cell, c) => {
                  const drillable = !!onDrillThrough && !!cell.issues?.length;
                  return (
                    <td
                      key={c}
                      title={cell.title}
                      style={{
                        ...base,
                        ...(drillable && { padding: 0 }),
                        textAlign: "right",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {drillable ? (
                        <button
                          type="button"
                          className="pivot-value no-drag"
                          aria-label={`${cell.text} ${cell.title}, show issues`}
                          onClick={() => onDrillThrough({ title: cell.title ?? "", rows: cell.issues! })}
                        >
                          {cell.text || "\u00a0"}
                        </button>
                      ) : (
                        cell.text
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {clipped && (
        <div className="muted" style={{ padding: 8, fontSize: 12 }}>
          Showing up to {MAX_ROWS.toLocaleString()} rows and {MAX_COLUMNS} value columns of{" "}
          {grid.body.length.toLocaleString()} × {grid.valueColumns.toLocaleString()}. Export to see
          everything.
        </div>
      )}
    </>
  );
}
