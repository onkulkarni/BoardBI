// Turns a PivotResult into a flat grid. The on-screen table, CSV and Excel
// export all render this one model, so they always agree.
import { formatNumber } from "./aggregate";
import type { FieldDef, JiraIssue } from "./jqlFields";
import {
  axisLabel,
  buildPivot,
  valueLabel,
  type PivotConfig,
  type PivotNode,
  type PivotValue,
} from "./pivot";

export type Toggle = { axis: "rows" | "columns"; id: string; collapsed: boolean };

export type GridCell = {
  text: string;
  colSpan?: number;
  rowSpan?: number;
  toggle?: Toggle;
  // Absolute column index, set on header cells only.
  col?: number;
  indent?: number;
  // Row-field header that can be clicked to flip its sort order.
  sortFieldId?: string;
  // Set on value cells only.
  num?: number | null;
  numFmt?: string;
  issues?: JiraIssue[];
  title?: string;
};

export type BodyRow = {
  labels: GridCell[];
  values: GridCell[];
  kind: "item" | "group" | "subtotal" | "grand";
  level: number;
};

export type PivotGridModel = {
  // Header cells omit positions covered by a row or column span.
  header: GridCell[][];
  body: BodyRow[];
  labelColumns: number;
  valueColumns: number;
};

const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 8 * SECONDS_PER_HOUR; // JIRA's default working day

const PERCENT_MODES = new Set([
  "percentGrand",
  "percentColumn",
  "percentRow",
  "percentParentRow",
  "percentParentColumn",
  "percentParent",
  "percentDifference",
]);

export function formatValue(
  n: number | null,
  value: PivotValue,
): { num: number | null; text: string; numFmt: string } {
  const mode = value.showAs?.mode ?? "none";
  const style = value.format?.style ?? "general";
  const percent = PERCENT_MODES.has(mode) || style === "percent";
  const rank = mode === "rankAsc" || mode === "rankDesc";
  const unit = !percent && !rank && (style === "hours" || style === "days") ? style[0] : "";
  const fixed = value.format?.decimals;
  const decimals = rank ? 0 : (fixed ?? (percent ? 2 : undefined));
  const zeros = (d: number) => (d > 0 ? `.${"0".repeat(d)}` : "");

  let num = n;
  if (num !== null && unit) num /= unit === "h" ? SECONDS_PER_HOUR : SECONDS_PER_DAY;

  const numFmt = percent
    ? `0${zeros(decimals!)}%`
    : `#,##0${decimals === undefined ? ".##" : zeros(decimals)}${unit ? `"${unit}"` : ""}`;

  if (num === null || !Number.isFinite(num)) return { num: null, text: "", numFmt };
  const shown = percent ? num * 100 : num;
  const text =
    decimals === undefined
      ? formatNumber(shown)
      : shown.toLocaleString(undefined, {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        });
  return { num, text: `${text}${percent ? "%" : unit}`, numFmt };
}

type ColumnLeaf = {
  node: PivotNode;
  value: PivotValue;
  // One header entry per header row; equal keys merge into a single cell.
  path: { key: string; text: string; toggle?: Toggle }[];
};

export function layoutPivot(
  issues: JiraIssue[],
  config: PivotConfig,
  fields: FieldDef[],
): PivotGridModel {
  const result = buildPivot(issues, config, fields);
  const { rowRoot, colRoot } = result;
  const { values, rows, columns, layout } = config;
  const collapsedRows = new Set(config.collapsed.rows);
  const collapsedCols = new Set(config.collapsed.columns);
  const valuesOnColumns = values.length > 1 && config.valuesAxis === "columns";
  const valuesOnRows = values.length > 1 && config.valuesAxis === "rows";

  // ---- columns ----
  const depth = columns.length + (valuesOnColumns || columns.length === 0 ? 1 : 0);
  const leaves: ColumnLeaf[] = [];
  const addLeaves = (node: PivotNode, path: ColumnLeaf["path"], totalLabel?: string) => {
    const list = valuesOnColumns ? values : [values[0]];
    for (const value of list) {
      if (!value) continue;
      const full = [...path];
      if (totalLabel !== undefined) {
        full.push({ key: `total:${node.id}`, text: totalLabel });
      }
      const fillTo = depth - (valuesOnColumns ? 1 : 0);
      while (full.length < fillTo) full.push({ ...full[full.length - 1] });
      if (valuesOnColumns) {
        full.push({ key: `value:${node.id}:${value.id}:${totalLabel}`, text: valueLabel(value, fields) });
      }
      leaves.push({ node, value, path: full });
    }
  };
  const walkColumns = (node: PivotNode, path: ColumnLeaf["path"]) => {
    for (const child of node.children) {
      const expandable = child.children.length > 0;
      const collapsed = collapsedCols.has(child.id);
      const entry = {
        key: child.id,
        text: child.label,
        toggle: expandable ? { axis: "columns" as const, id: child.id, collapsed } : undefined,
      };
      if (expandable && !collapsed) {
        walkColumns(child, [...path, entry]);
        if (config.subtotals) addLeaves(child, path, `${child.label} Total`);
      } else {
        addLeaves(child, [...path, entry]);
      }
    }
  };
  if (columns.length === 0) {
    for (const value of values) {
      if (values.length > 1 && !valuesOnColumns) break;
      leaves.push({
        node: colRoot,
        value,
        path: [{ key: value.id, text: valueLabel(value, fields) }],
      });
    }
    if (valuesOnRows) {
      leaves.push({ node: colRoot, value: values[0], path: [{ key: "total", text: "Total" }] });
    }
  } else {
    walkColumns(colRoot, []);
    if (config.grandTotals.columns) addLeaves(colRoot, [], "Grand Total");
  }

  const labelColumns =
    layout === "compact" || rows.length === 0
      ? 1
      : rows.length + (valuesOnRows && layout === "tabular" ? 1 : 0);

  const rowHeaders: GridCell[] =
    layout === "compact" || rows.length === 0
      ? [
          {
            text: rows.map((f) => axisLabel(f, fields)).join(" / "),
            sortFieldId: rows[0]?.id,
          },
        ]
      : rows.map((f) => ({ text: axisLabel(f, fields), sortFieldId: f.id }));
  while (rowHeaders.length < labelColumns) rowHeaders.push({ text: "Values" });

  const header: GridCell[][] = Array.from({ length: depth }, () => []);
  header[0].push(...rowHeaders.map((c, col) => ({ ...c, col, rowSpan: depth })));
  const covered = leaves.map(() => 0);
  for (let level = 0; level < depth; level++) {
    for (let i = 0; i < leaves.length; i++) {
      if (covered[i] > level) continue;
      const entry = leaves[i].path[level];
      let colSpan = 1;
      while (leaves[i + colSpan]?.path[level].key === entry.key) colSpan++;
      let rowSpan = 1;
      while (level + rowSpan < depth && leaves[i].path[level + rowSpan].key === entry.key) rowSpan++;
      for (let k = i; k < i + colSpan; k++) covered[k] = level + rowSpan;
      header[level].push({
        text: entry.text,
        toggle: entry.toggle,
        col: labelColumns + i,
        colSpan,
        rowSpan,
      });
      i += colSpan - 1;
    }
  }

  // ---- rows ----
  const body: BodyRow[] = [];
  const describe = (node: PivotNode): string => {
    if (!node.parent) return "";
    const above = describe(node.parent);
    return above ? `${above} › ${node.label}` : node.label;
  };
  const valueCells = (node: PivotNode, rowValue?: PivotValue): GridCell[] =>
    leaves.map((leaf) => {
      const value = rowValue ?? leaf.value;
      return {
        ...formatValue(result.valueAt(node, leaf.node, value), value),
        issues: result.cellIssues(node, leaf.node),
        title: [describe(node), describe(leaf.node), valueLabel(value, fields)]
          .filter(Boolean)
          .join(" · "),
      };
    });
  const blankValues = () => leaves.map((): GridCell => ({ text: "" }));
  const blankLabels = () => Array.from({ length: labelColumns }, (): GridCell => ({ text: "" }));

  // Emits one line for a node, or one per value when Σ Values sits on rows.
  const emit = (
    node: PivotNode,
    labels: GridCell[],
    kind: BodyRow["kind"],
    level: number,
    showValues = true,
  ) => {
    if (!valuesOnRows || !showValues) {
      body.push({ labels, values: showValues ? valueCells(node) : blankValues(), kind, level });
      return;
    }
    if (layout === "tabular" && rows.length > 0) {
      values.forEach((value, i) => {
        const line = i === 0 ? [...labels] : blankLabels();
        line[labelColumns - 1] = { text: valueLabel(value, fields) };
        body.push({ labels: line, values: valueCells(node, value), kind, level });
      });
      return;
    }
    body.push({ labels, values: blankValues(), kind, level });
    for (const value of values) {
      const line = blankLabels();
      const column = layout === "compact" ? 0 : Math.max(0, level);
      line[column] = { text: valueLabel(value, fields), indent: layout === "compact" ? level + 1 : 0 };
      body.push({ labels: line, values: valueCells(node, value), kind, level: level + 1 });
    }
  };

  // Tabular layout repeats no labels: ancestors print once, on their first line.
  const walkRows = (node: PivotNode, pending: GridCell[]) => {
    node.children.forEach((child, index) => {
      const level = child.depth - 1;
      const expandable = child.children.length > 0;
      const collapsed = collapsedRows.has(child.id);
      const label: GridCell = {
        text: child.label,
        toggle: expandable ? { axis: "rows", id: child.id, collapsed } : undefined,
        indent: layout === "compact" ? level : 0,
      };
      const labels = blankLabels();
      if (layout === "compact") labels[0] = label;
      else {
        if (layout === "tabular" && index === 0) pending.forEach((c, i) => (labels[i] = c));
        labels[level] = label;
      }

      if (!expandable || collapsed) {
        emit(child, labels, expandable ? "group" : "item", level);
      } else if (layout === "tabular") {
        walkRows(child, labels.slice(0, level + 1));
        if (config.subtotals) {
          const total = blankLabels();
          total[level] = { text: `${child.label} Total` };
          emit(child, total, "subtotal", level);
        }
      } else {
        emit(child, labels, "group", level, config.subtotals);
        walkRows(child, []);
      }
    });
  };

  if (values.length > 0) {
    walkRows(rowRoot, []);
    if (rows.length === 0 || config.grandTotals.rows) {
      const labels = blankLabels();
      labels[0] = { text: rows.length === 0 ? "Total" : "Grand Total" };
      emit(rowRoot, labels, "grand", 0);
    }
  }

  return { header, body, labelColumns, valueColumns: leaves.length };
}
