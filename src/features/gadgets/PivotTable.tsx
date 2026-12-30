import { useMemo } from "react";
import { toCsv } from "../../lib/csv";
import { asPivotConfig, DEFAULT_PIVOT, type PivotConfig } from "../../lib/pivot";
import { layoutPivot, type PivotGridModel, type Toggle } from "../../lib/pivotLayout";
import { FieldList } from "./pivot/FieldList";
import { PivotGrid } from "./pivot/PivotGrid";
import { pivotToXlsx } from "./pivot/exportXlsx";
import type { GadgetConfigProps, GadgetEntry, GadgetRenderProps } from "./types";

function Render({ rows, config, fields, onDrillThrough, onConfigChange }: GadgetRenderProps) {
  const cfg = useMemo(() => asPivotConfig(config), [config]);
  const grid = useMemo(() => layoutPivot(rows, cfg, fields), [rows, cfg, fields]);

  if (cfg.values.length === 0) {
    return (
      <div className="muted" style={{ height: "100%", display: "grid", placeItems: "center", padding: 16 }}>
        Add a field to Values
      </div>
    );
  }

  const onToggle = (t: Toggle) => {
    const list = cfg.collapsed[t.axis];
    const next = t.collapsed ? list.filter((id) => id !== t.id) : [...list, t.id];
    onConfigChange?.({ ...config, collapsed: { ...cfg.collapsed, [t.axis]: next } });
  };

  const onSort = (id: string) => {
    onConfigChange?.({
      ...config,
      rows: cfg.rows.map((f) =>
        f.id === id
          ? {
              ...f,
              sort: {
                ...f.sort,
                by: f.sort?.by ?? "label",
                dir: f.sort?.dir === "desc" ? "asc" : "desc",
              },
            }
          : f,
      ),
    });
  };

  const extraFields = [...cfg.rows, ...cfg.columns, ...cfg.values].flatMap((f) => f.fieldId ?? []);

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      {cfg.title && <div style={{ padding: "6px 8px", fontWeight: 600 }}>{cfg.title}</div>}
      <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <PivotGrid
          grid={grid}
          onToggle={onConfigChange && onToggle}
          onSort={onConfigChange && onSort}
          onDrillThrough={onDrillThrough && ((d) => onDrillThrough({ ...d, extraFields }))}
        />
      </div>
    </div>
  );
}

function Config({ config, onChange, fields, rows }: GadgetConfigProps) {
  const cfg = asPivotConfig(config);
  const update = (patch: Partial<PivotConfig>) => onChange({ ...config, ...cfg, ...patch });
  const check = (label: string, checked: boolean, set: (v: boolean) => void) => (
    <label className="row" style={{ fontSize: 13, gap: 6 }}>
      <input type="checkbox" checked={checked} onChange={(e) => set(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
  return (
    <div className="stack">
      <div className="field">
        <label>Title (optional)</label>
        <input value={cfg.title ?? ""} onChange={(e) => update({ title: e.target.value })} />
      </div>
      <FieldList config={cfg} fields={fields} rows={rows} onChange={(next) => onChange({ ...config, ...next })} />
      <div className="field">
        <label>Report layout</label>
        <select
          value={cfg.layout}
          onChange={(e) => update({ layout: e.target.value as PivotConfig["layout"] })}
        >
          <option value="compact">Compact</option>
          <option value="outline">Outline</option>
          <option value="tabular">Tabular</option>
        </select>
      </div>
      {cfg.values.length > 1 && (
        <div className="field">
          <label>Show multiple values on</label>
          <select
            value={cfg.valuesAxis}
            onChange={(e) => update({ valuesAxis: e.target.value as PivotConfig["valuesAxis"] })}
          >
            <option value="columns">Columns</option>
            <option value="rows">Rows</option>
          </select>
        </div>
      )}
      {check("Subtotals", cfg.subtotals, (subtotals) => update({ subtotals }))}
      {check("Grand total row", cfg.grandTotals.rows, (v) =>
        update({ grandTotals: { ...cfg.grandTotals, rows: v } }),
      )}
      {check("Grand total column", cfg.grandTotals.columns, (v) =>
        update({ grandTotals: { ...cfg.grandTotals, columns: v } }),
      )}
      <div className="muted" style={{ fontSize: 12 }}>
        Click a value in the table to see the issues behind it.
      </div>
    </div>
  );
}

function gridToCsv(grid: PivotGridModel): string {
  const width = grid.labelColumns + grid.valueColumns;
  const header = grid.header.map((cells) => {
    const line = Array<string>(width).fill("");
    for (const c of cells) line[c.col!] = c.text;
    return line;
  });
  const body = grid.body.map((r) => [
    ...r.labels.map((c) => c.text),
    // Plain numbers (no thousands separators) so spreadsheets parse them.
    ...r.values.map((c) => (c.numFmt?.endsWith("%") ? c.text : (c.num ?? ""))),
  ]);
  const [first, ...rest] = header;
  return toCsv(first, [...rest, ...body]);
}

export const pivotEntry: GadgetEntry = {
  type: "pivot",
  label: "Pivot table",
  defaultConfig: DEFAULT_PIVOT,
  defaultLayout: { w: 8, h: 8, minW: 4, minH: 4 },
  Render,
  Config,
  exportRows: ({ rows, config, fields }) => {
    const cfg = asPivotConfig(config);
    return cfg.values.length ? gridToCsv(layoutPivot(rows, cfg, fields)) : null;
  },
  exportXlsx: async ({ rows, config, fields }) => {
    const cfg = asPivotConfig(config);
    if (!cfg.values.length) return null;
    return pivotToXlsx(layoutPivot(rows, cfg, fields), cfg.layout === "tabular");
  },
};
