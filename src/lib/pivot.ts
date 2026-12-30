// Pure cross-tab engine behind the pivot gadget. Every node and cell is
// aggregated from its own set of issues, never by adding child cells, so
// averages, distinct counts and multi-value fields total correctly.
import { bucketIssueDate, BUCKET_LABELS, type Bucket } from "./dateBuckets";
import {
  dateValue,
  groupKeys,
  isDateField,
  NONE_KEY,
  numericValue,
  type FieldDef,
  type JiraIssue,
} from "./jqlFields";

export type DateGroup = Bucket | "monthOfYear" | "quarterOfYear";
export type PivotFn = "count" | "countValues" | "distinct" | "sum" | "avg" | "min" | "max";
export type LabelOp = "contains" | "notContains" | "equals" | "notEquals" | "beginsWith";
export type CompareOp = ">" | ">=" | "<" | "<=" | "=" | "!=";
export type ShowAsMode =
  | "none"
  | "percentGrand"
  | "percentColumn"
  | "percentRow"
  | "percentParentRow"
  | "percentParentColumn"
  | "percentParent"
  | "difference"
  | "percentDifference"
  | "runningTotal"
  | "rankAsc"
  | "rankDesc";
export type FormatStyle = "general" | "number" | "percent" | "hours" | "days";

export const PREVIOUS_ITEM = "\u0000previous";
export const NEXT_ITEM = "\u0000next";

export type PivotField = {
  id: string;
  fieldId: string;
  dateGroup?: DateGroup;
  sort?: { by: "label" | "value"; dir: "asc" | "desc"; valueId?: string };
  filter?: {
    exclude?: string[];
    label?: { op: LabelOp; text: string };
    value?: { valueId?: string; op: CompareOp; n: number };
    topN?: { valueId?: string; mode: "top" | "bottom"; n: number };
  };
};

export type PivotValue = {
  id: string;
  fieldId?: string;
  fn: PivotFn;
  label?: string;
  showAs?: { mode: ShowAsMode; baseFieldId?: string; baseItem?: string };
  format?: { style: FormatStyle; decimals?: number };
};

export type PivotConfig = {
  title?: string;
  filters: PivotField[];
  rows: PivotField[];
  columns: PivotField[];
  values: PivotValue[];
  valuesAxis: "columns" | "rows";
  layout: "compact" | "outline" | "tabular";
  subtotals: boolean;
  // rows = the Grand Total row at the bottom; columns = the Grand Total column.
  grandTotals: { rows: boolean; columns: boolean };
  collapsed: { rows: string[]; columns: string[] };
};

export const FN_LABELS: Record<PivotFn, string> = {
  count: "Count of issues",
  countValues: "Count",
  distinct: "Distinct count",
  sum: "Sum",
  avg: "Average",
  min: "Min",
  max: "Max",
};

export const DEFAULT_PIVOT: PivotConfig = {
  filters: [],
  rows: [],
  columns: [],
  values: [{ id: "count", fn: "count" }],
  valuesAxis: "columns",
  layout: "compact",
  subtotals: true,
  grandTotals: { rows: true, columns: true },
  collapsed: { rows: [], columns: [] },
};

export function asPivotConfig(c: Record<string, unknown>): PivotConfig {
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const list = <T>(v: unknown, ok: (x: Record<string, unknown>) => boolean): T[] =>
    Array.isArray(v) ? (v.filter((x) => ok(obj(x))) as T[]) : [];
  const axis = (v: unknown) =>
    list<PivotField>(v, (x) => typeof x.id === "string" && typeof x.fieldId === "string");
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    title: typeof c.title === "string" ? c.title : undefined,
    filters: axis(c.filters),
    rows: axis(c.rows),
    columns: axis(c.columns),
    values: list<PivotValue>(
      c.values,
      (x) => typeof x.id === "string" && typeof x.fn === "string" && x.fn in FN_LABELS,
    ),
    valuesAxis: c.valuesAxis === "rows" ? "rows" : "columns",
    layout: c.layout === "outline" || c.layout === "tabular" ? c.layout : "compact",
    subtotals: c.subtotals !== false,
    grandTotals: {
      rows: obj(c.grandTotals).rows !== false,
      columns: obj(c.grandTotals).columns !== false,
    },
    collapsed: {
      rows: strings(obj(c.collapsed).rows),
      columns: strings(obj(c.collapsed).columns),
    },
  };
}

export function fieldName(fields: FieldDef[], fieldId: string): string {
  if (fieldId === "key") return "Issue key";
  return fields.find((f) => f.id === fieldId)?.name ?? fieldId;
}

export const DATE_GROUP_LABELS: Record<DateGroup, string> = {
  ...BUCKET_LABELS,
  monthOfYear: "Month of year",
  quarterOfYear: "Quarter of year",
};

// Date fields carry their grouping, so two copies of one field stay distinct.
export function axisLabel(field: PivotField, fields: FieldDef[]): string {
  const name = fieldName(fields, field.fieldId);
  const def = fields.find((f) => f.id === field.fieldId);
  return def && isDateField(def) ? `${name} (${DATE_GROUP_LABELS[field.dateGroup ?? "month"]})` : name;
}

export function valueLabel(v: PivotValue, fields: FieldDef[]): string {
  if (v.label) return v.label;
  if (v.fn === "count" || !v.fieldId) return FN_LABELS.count;
  return `${FN_LABELS[v.fn]} of ${fieldName(fields, v.fieldId)}`;
}

export type Item = { key: string; label: string; order: number | null };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BLANK: Item = { key: NONE_KEY, label: NONE_KEY, order: null };

export function itemsOf(issue: JiraIssue, field: PivotField, fields: FieldDef[]): Item[] {
  const def = fields.find((f) => f.id === field.fieldId);
  if (def && isDateField(def)) {
    const group = field.dateGroup ?? "month";
    if (group === "monthOfYear" || group === "quarterOfYear") {
      const d = dateValue(issue, field.fieldId);
      if (!d) return [BLANK];
      const n = group === "monthOfYear" ? d.getMonth() : Math.floor(d.getMonth() / 3);
      const label = group === "monthOfYear" ? MONTHS[n] : `Q${n + 1}`;
      return [{ key: label, label, order: n }];
    }
    const b = bucketIssueDate(issue, field.fieldId, group);
    return b ? [{ key: b.label, label: b.label, order: b.sortKey }] : [BLANK];
  }
  return groupKeys(issue, field.fieldId).map((k) => ({ key: k, label: k, order: null }));
}

export function compareItems(a: Item, b: Item): number {
  if (a.key === NONE_KEY || b.key === NONE_KEY) {
    return Number(a.key === NONE_KEY) - Number(b.key === NONE_KEY);
  }
  if (a.order !== null && b.order !== null) return a.order - b.order;
  return a.label.localeCompare(b.label, undefined, { numeric: true });
}

export function aggregateValue(issues: JiraIssue[], value: PivotValue): number | null {
  if (issues.length === 0) return null;
  if (value.fn === "count") return issues.length;
  const field = value.fieldId;
  if (!field) return null;
  if (value.fn === "countValues" || value.fn === "distinct") {
    const distinct = new Set<string>();
    let filled = 0;
    for (const issue of issues) {
      const keys = groupKeys(issue, field).filter((k) => k !== NONE_KEY);
      if (keys.length > 0) filled++;
      for (const k of keys) distinct.add(k);
    }
    return value.fn === "distinct" ? distinct.size : filled;
  }
  let n = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const issue of issues) {
    const x = numericValue(issue, field);
    if (x === null) continue;
    n++;
    sum += x;
    if (x < min) min = x;
    if (x > max) max = x;
  }
  if (n === 0) return null;
  if (value.fn === "sum") return sum;
  if (value.fn === "avg") return sum / n;
  return value.fn === "min" ? min : max;
}

export type PivotNode = {
  id: string; // path of keys from the root; "" is the root
  key: string;
  label: string;
  depth: number; // 0 = root, n = nth field on the axis
  parent: PivotNode | null;
  children: PivotNode[];
  issues: JiraIssue[];
};

export const pathId = (parentId: string, key: string) =>
  parentId ? `${parentId}\u001f${key}` : key;

type Memberships = Map<string, Map<JiraIssue, Item[]>>;

function itemAllowed(item: Item, field: PivotField): boolean {
  if (field.filter?.exclude?.includes(item.key)) return false;
  const f = field.filter?.label;
  if (!f || !f.text) return true;
  const label = item.label.toLowerCase();
  const text = f.text.toLowerCase();
  switch (f.op) {
    case "contains":
      return label.includes(text);
    case "notContains":
      return !label.includes(text);
    case "equals":
      return label === text;
    case "notEquals":
      return label !== text;
    case "beginsWith":
      return label.startsWith(text);
  }
}

function compare(a: number, op: CompareOp, b: number): boolean {
  switch (op) {
    case ">":
      return a > b;
    case ">=":
      return a >= b;
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case "=":
      return a === b;
    case "!=":
      return a !== b;
  }
}

// Builds one axis. Value and Top N filters apply within each parent group, and
// a parent keeps only the issues of its surviving children.
function buildAxis(
  issues: JiraIssue[],
  axis: PivotField[],
  members: Memberships,
  values: PivotValue[],
  applyValueFilters: boolean,
): PivotNode {
  const metric = (list: JiraIssue[], valueId?: string) => {
    const v = values.find((x) => x.id === valueId) ?? values[0];
    return (v ? aggregateValue(list, v) : list.length) ?? 0;
  };

  const grow = (node: PivotNode): void => {
    const field = axis[node.depth];
    if (!field) return;
    const groups = new Map<string, { item: Item; issues: JiraIssue[] }>();
    for (const issue of node.issues) {
      for (const item of members.get(field.id)!.get(issue)!) {
        let g = groups.get(item.key);
        if (!g) groups.set(item.key, (g = { item, issues: [] }));
        g.issues.push(issue);
      }
    }
    let kids = [...groups.values()].map((g) => ({
      item: g.item,
      node: {
        id: pathId(node.id, g.item.key),
        key: g.item.key,
        label: g.item.label,
        depth: node.depth + 1,
        parent: node,
        children: [] as PivotNode[],
        issues: g.issues,
      },
    }));
    for (const k of kids) grow(k.node);
    kids = kids.filter((k) => k.node.issues.length > 0);

    const valueFilter = field.filter?.value;
    if (applyValueFilters && valueFilter) {
      kids = kids.filter((k) =>
        compare(metric(k.node.issues, valueFilter.valueId), valueFilter.op, valueFilter.n),
      );
    }
    const topN = field.filter?.topN;
    if (applyValueFilters && topN && topN.n > 0) {
      const sign = topN.mode === "top" ? -1 : 1;
      kids = [...kids]
        .sort(
          (a, b) =>
            sign * (metric(a.node.issues, topN.valueId) - metric(b.node.issues, topN.valueId)) ||
            compareItems(a.item, b.item),
        )
        .slice(0, topN.n);
    }

    const sort = field.sort;
    const dir = sort?.dir === "desc" ? -1 : 1;
    kids.sort((a, b) =>
      sort?.by === "value"
        ? dir * (metric(a.node.issues, sort.valueId) - metric(b.node.issues, sort.valueId)) ||
          compareItems(a.item, b.item)
        : dir * compareItems(a.item, b.item),
    );
    node.children = kids.map((k) => k.node);
    if (node.children.length === 0) node.issues = [];
    else {
      const kept = new Set(node.children.flatMap((c) => c.issues));
      node.issues = node.issues.filter((i) => kept.has(i));
    }
  };

  const root: PivotNode = {
    id: "",
    key: "",
    label: "",
    depth: 0,
    parent: null,
    children: [],
    issues,
  };
  grow(root);
  return root;
}

export function flattenNodes(root: PivotNode): PivotNode[] {
  const out: PivotNode[] = [];
  const walk = (n: PivotNode) => {
    out.push(n);
    n.children.forEach(walk);
  };
  walk(root);
  return out;
}

export type PivotResult = {
  rowRoot: PivotNode;
  colRoot: PivotNode;
  cellIssues: (row: PivotNode, col: PivotNode) => JiraIssue[];
  // The displayed number, after "Show values as". null renders blank.
  valueAt: (row: PivotNode, col: PivotNode, value: PivotValue) => number | null;
};

const NO_ISSUES: JiraIssue[] = [];

export function buildPivot(
  issues: JiraIssue[],
  config: PivotConfig,
  fields: FieldDef[],
): PivotResult {
  const { rows, columns, values } = config;
  const members: Memberships = new Map();
  for (const f of [...rows, ...columns]) members.set(f.id, new Map());

  const base = issues.filter((issue) => {
    for (const f of config.filters) {
      if (!itemsOf(issue, f, fields).some((i) => itemAllowed(i, f))) return false;
    }
    for (const f of [...rows, ...columns]) {
      const items = itemsOf(issue, f, fields).filter((i) => itemAllowed(i, f));
      if (items.length === 0) return false;
      members.get(f.id)!.set(issue, items);
    }
    return true;
  });

  const firstRows = buildAxis(base, rows, members, values, true);
  const colRoot = buildAxis(firstRows.issues, columns, members, values, true);
  const rowRoot = buildAxis(colRoot.issues, rows, members, values, false);

  const colsOfIssue = new Map<JiraIssue, string[]>();
  const rowNodes = new Map(flattenNodes(rowRoot).map((n) => [n.id, n]));
  const colNodes = new Map(flattenNodes(colRoot).map((n) => [n.id, n]));
  for (const col of colNodes.values()) {
    for (const issue of col.issues) {
      const list = colsOfIssue.get(issue);
      if (list) list.push(col.id);
      else colsOfIssue.set(issue, [col.id]);
    }
  }

  const cache = new Map<string, Map<string, JiraIssue[]>>();
  const cellIssues = (row: PivotNode, col: PivotNode): JiraIssue[] => {
    let byCol = cache.get(row.id);
    if (!byCol) {
      byCol = new Map();
      for (const issue of row.issues) {
        for (const id of colsOfIssue.get(issue) ?? []) {
          const list = byCol.get(id);
          if (list) list.push(issue);
          else byCol.set(id, [issue]);
        }
      }
      cache.set(row.id, byCol);
    }
    return byCol.get(col.id) ?? NO_ISSUES;
  };

  const raw = (row: PivotNode, col: PivotNode, value: PivotValue) =>
    aggregateValue(cellIssues(row, col), value);

  const ratio = (a: number | null, b: number | null) =>
    a === null || b === null || b === 0 ? null : a / b;

  const valueAt = (row: PivotNode, col: PivotNode, value: PivotValue): number | null => {
    const mode = value.showAs?.mode ?? "none";
    const v = raw(row, col, value);
    if (mode === "none") return v;
    if (mode === "percentGrand") return ratio(v, raw(rowRoot, colRoot, value));
    if (mode === "percentColumn") return ratio(v, raw(rowRoot, col, value));
    if (mode === "percentRow") return ratio(v, raw(row, colRoot, value));
    if (mode === "percentParentRow") return ratio(v, raw(row.parent ?? row, col, value));
    if (mode === "percentParentColumn") return ratio(v, raw(row, col.parent ?? col, value));

    // The remaining modes compare along one "base field" on either axis.
    const baseId = value.showAs?.baseFieldId;
    let depth = rows.findIndex((f) => f.id === baseId) + 1;
    const onRows = depth > 0;
    if (!onRows) depth = columns.findIndex((f) => f.id === baseId) + 1;
    if (depth === 0) return null;
    const node = onRows ? row : col;
    if (node.depth < depth) return null;
    let anchor = node;
    while (anchor.depth > depth) anchor = anchor.parent!;
    if (mode === "percentParent") {
      return ratio(v, onRows ? raw(anchor, col, value) : raw(row, anchor, value));
    }

    const siblings = anchor.parent!.children;
    const index = siblings.indexOf(anchor);
    const below = node.id.slice(anchor.id.length);
    const nodes = onRows ? rowNodes : colNodes;
    const peer = (sibling: PivotNode) => {
      const other = nodes.get(sibling.id + below);
      if (!other) return null;
      return onRows ? raw(other, col, value) : raw(row, other, value);
    };

    if (mode === "runningTotal") {
      return siblings.slice(0, index + 1).reduce((sum, s) => sum + (peer(s) ?? 0), 0);
    }
    if (mode === "rankAsc" || mode === "rankDesc") {
      if (v === null) return null;
      const sign = mode === "rankAsc" ? 1 : -1;
      return (
        1 +
        siblings.filter((s) => {
          const other = peer(s);
          return other !== null && sign * (other - v) < 0;
        }).length
      );
    }
    const item = value.showAs?.baseItem ?? PREVIOUS_ITEM;
    const baseNode =
      item === PREVIOUS_ITEM
        ? siblings[index - 1]
        : item === NEXT_ITEM
          ? siblings[index + 1]
          : siblings.find((s) => s.key === item);
    if (!baseNode || baseNode === anchor) return null;
    const other = peer(baseNode);
    if (other === null) return null;
    if (mode === "difference") return (v ?? 0) - other;
    return v === null ? null : ratio(v - other, other);
  };

  return { rowRoot, colRoot, cellIssues, valueAt };
}
