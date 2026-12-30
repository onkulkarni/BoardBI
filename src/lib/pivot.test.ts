import { describe, expect, it } from "vitest";
import type { FieldDef, JiraIssue } from "./jqlFields";
import {
  asPivotConfig,
  buildPivot,
  DEFAULT_PIVOT,
  flattenNodes,
  pathId,
  type PivotConfig,
  type PivotValue,
} from "./pivot";
import { layoutPivot } from "./pivotLayout";

const fields: FieldDef[] = [
  { id: "team", name: "Team", custom: false, schema: { type: "string" } },
  { id: "status", name: "Status", custom: false, schema: { type: "status" } },
  { id: "labels", name: "Labels", custom: false, schema: { type: "array" } },
  { id: "points", name: "Points", custom: true, schema: { type: "number" } },
  { id: "created", name: "Created", custom: false, schema: { type: "datetime" } },
];

function issue(n: number, f: Record<string, unknown>): JiraIssue {
  return { id: String(n), key: `T-${n}`, fields: f };
}

const issues = [
  issue(1, { team: "A", status: { name: "Open" }, labels: ["ui", "api"], points: 1, created: "2025-01-15T12:00:00" }),
  issue(2, { team: "A", status: { name: "Done" }, labels: ["ui"], points: 3, created: "2026-01-15T12:00:00" }),
  issue(3, { team: "A", status: { name: "Done" }, labels: [], points: 5, created: "2026-04-15T12:00:00" }),
  issue(4, { team: "B", status: { name: "Open" }, labels: ["api"], points: 11, created: "2026-04-20T12:00:00" }),
];

const count: PivotValue = { id: "c", fn: "count" };
const sum: PivotValue = { id: "s", fn: "sum", fieldId: "points" };
const avg: PivotValue = { id: "a", fn: "avg", fieldId: "points" };

const field = (fieldId: string, extra: object = {}) => ({ id: fieldId, fieldId, ...extra });

function config(patch: Partial<PivotConfig>): PivotConfig {
  return { ...DEFAULT_PIVOT, ...patch };
}

function pivot(patch: Partial<PivotConfig>) {
  const result = buildPivot(issues, config(patch), fields);
  const rows = new Map(flattenNodes(result.rowRoot).map((n) => [n.id, n]));
  const cols = new Map(flattenNodes(result.colRoot).map((n) => [n.id, n]));
  const at = (row: string, col: string, value: PivotValue) =>
    result.valueAt(rows.get(row)!, cols.get(col)!, value);
  return { ...result, rows, at };
}

const texts = (patch: Partial<PivotConfig>) =>
  layoutPivot(issues, config(patch), fields).body.map((r) =>
    [...r.labels, ...r.values].map((c) => c.text),
  );

describe("totals", () => {
  it("aggregates subtotals and grand totals from issues, not from child cells", () => {
    const p = pivot({ rows: [field("team"), field("status")], values: [avg] });
    expect(p.at(pathId("A", "Done"), "", avg)).toBe(4);
    expect(p.at("A", "", avg)).toBe(3);
    expect(p.at("", "", avg)).toBe(5);
  });

  it("cross-tabulates rows against columns and leaves empty cells blank", () => {
    const p = pivot({ rows: [field("team")], columns: [field("status")], values: [sum] });
    expect(p.at("A", "Done", sum)).toBe(8);
    expect(p.at("B", "Done", sum)).toBeNull();
    expect(p.at("", "Open", sum)).toBe(12);
  });

  it("counts a multi-value issue under each value but once in totals", () => {
    const p = pivot({ rows: [field("labels")], values: [count, sum] });
    expect(p.at("ui", "", count)).toBe(2);
    expect(p.at("api", "", count)).toBe(2);
    expect(p.at("(none)", "", count)).toBe(1);
    expect(p.at("", "", count)).toBe(4);
    expect(p.at("", "", sum)).toBe(20);
  });

  it("supports distinct and non-empty counts", () => {
    const distinct: PivotValue = { id: "d", fn: "distinct", fieldId: "labels" };
    const filled: PivotValue = { id: "f", fn: "countValues", fieldId: "labels" };
    const p = pivot({ values: [distinct, filled] });
    expect(p.at("", "", distinct)).toBe(2);
    expect(p.at("", "", filled)).toBe(3);
  });
});

describe("grouping and sorting", () => {
  it("groups dates by year then month of year, chronologically", () => {
    const p = pivot({
      rows: [
        { id: "y", fieldId: "created", dateGroup: "year" },
        { id: "m", fieldId: "created", dateGroup: "monthOfYear" },
      ],
    });
    expect(p.rowRoot.children.map((n) => n.label)).toEqual(["2025", "2026"]);
    expect(p.rowRoot.children[1].children.map((n) => n.label)).toEqual(["Jan", "Apr"]);
  });

  it("sorts by value and keeps (none) last by label", () => {
    const byValue = pivot({
      rows: [field("team", { sort: { by: "value", dir: "desc", valueId: "s" } })],
      values: [sum],
    });
    expect(byValue.rowRoot.children.map((n) => n.label)).toEqual(["B", "A"]);
    const byLabel = pivot({ rows: [field("labels")] });
    expect(byLabel.rowRoot.children.map((n) => n.label)).toEqual(["api", "ui", "(none)"]);
  });
});

describe("filters", () => {
  it("applies report filters and item filters to totals", () => {
    const p = pivot({
      filters: [field("status", { filter: { exclude: ["Open"] } })],
      rows: [field("team")],
      values: [sum],
    });
    expect(p.at("", "", sum)).toBe(8);
    expect(p.rowRoot.children.map((n) => n.label)).toEqual(["A"]);
  });

  it("keeps an issue counted once when one of its labels is filtered out", () => {
    const p = pivot({ rows: [field("labels", { filter: { exclude: ["api"] } })], values: [count] });
    expect(p.at("", "", count)).toBe(3);
  });

  it("applies label, value and Top N filters", () => {
    const names = (extra: object) =>
      pivot({ rows: [field("team", { filter: extra })], values: [sum] }).rowRoot.children.map(
        (n) => n.label,
      );
    expect(names({ label: { op: "equals", text: "a" } })).toEqual(["A"]);
    expect(names({ value: { valueId: "s", op: ">", n: 10 } })).toEqual(["B"]);
    expect(names({ topN: { valueId: "s", mode: "bottom", n: 1 } })).toEqual(["A"]);
  });

  it("applies Top N within each parent group", () => {
    const p = pivot({
      rows: [field("team"), field("status", { filter: { topN: { mode: "top", n: 1 } } })],
      values: [count],
    });
    expect(p.rows.get("A")!.children.map((n) => n.label)).toEqual(["Done"]);
    expect(p.at("A", "", count)).toBe(2);
    expect(p.at("", "", count)).toBe(3);
  });
});

describe("show values as", () => {
  const show = (mode: NonNullable<PivotValue["showAs"]>["mode"], baseFieldId?: string): PivotValue => ({
    ...sum,
    showAs: { mode, baseFieldId },
  });
  const axes = { rows: [field("team"), field("status")], columns: [field("labels")] };

  it("computes percentages of grand, row, column and parent totals", () => {
    const p = pivot({ ...axes, values: [sum] });
    expect(p.at("A", "", show("percentGrand"))).toBe(9 / 20);
    expect(p.at("A", "ui", show("percentRow"))).toBe(4 / 9);
    expect(p.at("A", "ui", show("percentColumn"))).toBe(1);
    expect(p.at(pathId("A", "Done"), "", show("percentParentRow"))).toBe(8 / 9);
    expect(p.at(pathId("A", "Done"), "", show("percentParent", "team"))).toBe(8 / 9);
  });

  it("computes difference, running total and rank along a base field", () => {
    const p = pivot({ rows: [field("team")], values: [sum] });
    expect(p.at("B", "", show("difference", "team"))).toBe(2);
    expect(p.at("A", "", show("difference", "team"))).toBeNull();
    expect(p.at("B", "", show("percentDifference", "team"))).toBe(2 / 9);
    expect(p.at("B", "", show("runningTotal", "team"))).toBe(20);
    expect(p.at("B", "", show("rankDesc", "team"))).toBe(1);
    expect(p.at("A", "", show("rankDesc", "team"))).toBe(2);
    expect(p.at("", "", show("runningTotal", "team"))).toBeNull();
  });
});

describe("layout", () => {
  const rows = [field("team"), field("status")];

  it("puts subtotals on the group line in compact layout", () => {
    expect(texts({ rows })).toEqual([
      ["A", "3"],
      ["Done", "2"],
      ["Open", "1"],
      ["B", "1"],
      ["Open", "1"],
      ["Grand Total", "4"],
    ]);
  });

  it("prints labels once and totals below each group in tabular layout", () => {
    expect(texts({ rows, layout: "tabular" })).toEqual([
      ["A", "Done", "2"],
      ["", "Open", "1"],
      ["A Total", "", "3"],
      ["B", "Open", "1"],
      ["B Total", "", "1"],
      ["Grand Total", "", "4"],
    ]);
  });

  it("collapses a group to a single line", () => {
    expect(texts({ rows, collapsed: { rows: ["A"], columns: [] } })[0]).toEqual(["A", "3"]);
    expect(texts({ rows, collapsed: { rows: ["A"], columns: [] } })[1]).toEqual(["B", "1"]);
  });

  it("puts multiple values on rows when asked", () => {
    expect(texts({ rows: [field("team")], values: [count, sum], valuesAxis: "rows" })).toEqual([
      ["A", ""],
      ["Count of issues", "3"],
      ["Sum of Points", "9"],
      ["B", ""],
      ["Count of issues", "1"],
      ["Sum of Points", "11"],
      ["Grand Total", ""],
      ["Count of issues", "4"],
      ["Sum of Points", "20"],
    ]);
  });

  it("produces header rows whose spans cover every column exactly once", () => {
    const grid = layoutPivot(
      issues,
      config({ rows: [field("team")], columns: [field("status"), field("labels")], values: [count, sum] }),
      fields,
    );
    const width = grid.labelColumns + grid.valueColumns;
    const covered = grid.header.map(() => Array<number>(width).fill(0));
    grid.header.forEach((cells, level) => {
      let col = 0;
      for (const cell of cells) {
        while (covered[level][col]) col++;
        for (let r = 0; r < (cell.rowSpan ?? 1); r++) {
          for (let c = 0; c < (cell.colSpan ?? 1); c++) covered[level + r][col + c]++;
        }
      }
    });
    expect(covered.flat().every((n) => n === 1)).toBe(true);
    expect(grid.body.every((r) => r.values.length === grid.valueColumns)).toBe(true);
  });
});

describe("asPivotConfig", () => {
  it("falls back to defaults for missing or malformed input", () => {
    const c = asPivotConfig({ rows: [null, { id: 1 }], values: [{ id: "x", fn: "bogus" }] });
    expect(c.rows).toEqual([]);
    expect(c.values).toEqual([]);
    expect(c.layout).toBe("compact");
    expect(c.subtotals).toBe(true);
  });
});
