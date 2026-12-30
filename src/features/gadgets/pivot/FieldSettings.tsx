import { useMemo } from "react";
import { isDateField, type FieldDef, type JiraIssue } from "../../../lib/jqlFields";
import {
  axisLabel,
  compareItems,
  DATE_GROUP_LABELS,
  FN_LABELS,
  itemsOf,
  NEXT_ITEM,
  PREVIOUS_ITEM,
  valueLabel,
  type CompareOp,
  type FormatStyle,
  type Item,
  type LabelOp,
  type PivotConfig,
  type PivotField,
  type PivotFn,
  type PivotValue,
  type ShowAsMode,
} from "../../../lib/pivot";

const LABEL_OPS: Record<LabelOp, string> = {
  contains: "contains",
  notContains: "does not contain",
  equals: "equals",
  notEquals: "does not equal",
  beginsWith: "begins with",
};

const COMPARE_OPS: CompareOp[] = [">", ">=", "<", "<=", "=", "!="];

const SHOW_AS: Record<ShowAsMode, string> = {
  none: "No calculation",
  percentGrand: "% of grand total",
  percentColumn: "% of column total",
  percentRow: "% of row total",
  percentParentRow: "% of parent row total",
  percentParentColumn: "% of parent column total",
  percentParent: "% of parent total",
  difference: "Difference from",
  percentDifference: "% difference from",
  runningTotal: "Running total in",
  rankAsc: "Rank, smallest to largest",
  rankDesc: "Rank, largest to smallest",
};

const NEEDS_BASE: ShowAsMode[] = [
  "percentParent",
  "difference",
  "percentDifference",
  "runningTotal",
  "rankAsc",
  "rankDesc",
];

const FORMATS: Record<FormatStyle, string> = {
  general: "General",
  number: "Number",
  percent: "Percent",
  hours: "Hours (from seconds)",
  days: "8h days (from seconds)",
};

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="field">
      <label>{label}</label>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

const entries = <T extends string>(o: Record<T, string>) => Object.entries(o) as [T, string][];

export function AxisSettings({
  field,
  zone,
  config,
  fields,
  rows,
  onChange,
}: {
  field: PivotField;
  zone: "filters" | "rows" | "columns";
  config: PivotConfig;
  fields: FieldDef[];
  rows: JiraIssue[];
  onChange: (next: PivotField) => void;
}) {
  const def = fields.find((f) => f.id === field.fieldId);
  const items = useMemo(() => {
    const found = new Map<string, Item>();
    for (const issue of rows) {
      for (const item of itemsOf(issue, field, fields)) found.set(item.key, item);
    }
    return [...found.values()].sort(compareItems);
  }, [rows, field.fieldId, field.dateGroup, fields]);

  const filter = field.filter ?? {};
  const excluded = new Set(filter.exclude ?? []);
  const setFilter = (patch: NonNullable<PivotField["filter"]>) =>
    onChange({ ...field, filter: { ...filter, ...patch } });
  const setExcluded = (keys: string[]) => setFilter({ exclude: keys.length ? keys : undefined });

  const valueOptions: [string, string][] = config.values.map((v) => [v.id, valueLabel(v, fields)]);
  const firstValue = config.values[0]?.id ?? "";

  return (
    <div className="stack">
      {def && isDateField(def) && (
        <Select
          label="Group dates by"
          value={field.dateGroup ?? "month"}
          options={entries(DATE_GROUP_LABELS)}
          onChange={(dateGroup) => onChange({ ...field, dateGroup, filter: undefined })}
        />
      )}
      {zone !== "filters" && (
        <>
          <Select
            label="Sort by"
            value={field.sort?.by === "value" ? (field.sort.valueId ?? firstValue) : ""}
            options={[["", "Label"], ...valueOptions]}
            onChange={(v) =>
              onChange({
                ...field,
                sort: {
                  by: v ? "value" : "label",
                  valueId: v || undefined,
                  dir: field.sort?.dir ?? "asc",
                },
              })
            }
          />
          <Select
            label="Order"
            value={field.sort?.dir ?? "asc"}
            options={[
              ["asc", "Ascending"],
              ["desc", "Descending"],
            ]}
            onChange={(dir) =>
              onChange({ ...field, sort: { by: "label", ...field.sort, dir } })
            }
          />
        </>
      )}
      <div className="field">
        <label>Items</label>
        <div className="row" style={{ gap: 4 }}>
          <button type="button" onClick={() => setExcluded([])}>
            Select all
          </button>
          <button type="button" onClick={() => setExcluded(items.map((i) => i.key))}>
            Clear
          </button>
        </div>
        <div style={{ maxHeight: 160, overflow: "auto", display: "flex", flexDirection: "column", gap: 2 }}>
          {items.map((item) => (
            <label key={item.key} className="row" style={{ fontSize: 13, gap: 6 }}>
              <input
                type="checkbox"
                checked={!excluded.has(item.key)}
                onChange={() =>
                  setExcluded(
                    excluded.has(item.key)
                      ? [...excluded].filter((k) => k !== item.key)
                      : [...excluded, item.key],
                  )
                }
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>
      </div>
      {zone !== "filters" && (
        <>
          <div className="field">
            <label>Label filter</label>
            <div className="row" style={{ gap: 4 }}>
              <select
                value={filter.label?.op ?? "contains"}
                onChange={(e) =>
                  setFilter({ label: { op: e.target.value as LabelOp, text: filter.label?.text ?? "" } })
                }
              >
                {entries(LABEL_OPS).map(([op, text]) => (
                  <option key={op} value={op}>
                    {text}
                  </option>
                ))}
              </select>
              <input
                value={filter.label?.text ?? ""}
                placeholder="Text"
                onChange={(e) =>
                  setFilter({ label: { op: filter.label?.op ?? "contains", text: e.target.value } })
                }
              />
            </div>
          </div>
          <Select
            label="Value filter"
            value={filter.value ? (filter.value.valueId ?? firstValue) : ""}
            options={[["", "None"], ...valueOptions]}
            onChange={(id) =>
              setFilter({
                value: id ? { op: ">", n: 0, ...filter.value, valueId: id } : undefined,
              })
            }
          />
          {filter.value && (
            <div className="row" style={{ gap: 4 }}>
              <select
                value={filter.value.op}
                onChange={(e) =>
                  setFilter({ value: { ...filter.value!, op: e.target.value as CompareOp } })
                }
              >
                {COMPARE_OPS.map((op) => (
                  <option key={op}>{op}</option>
                ))}
              </select>
              <input
                type="number"
                value={filter.value.n}
                onChange={(e) =>
                  setFilter({ value: { ...filter.value!, n: Number(e.target.value) || 0 } })
                }
              />
            </div>
          )}
          <Select
            label="Top / Bottom N"
            value={filter.topN?.mode ?? ""}
            options={[
              ["", "Off"],
              ["top", "Top"],
              ["bottom", "Bottom"],
            ]}
            onChange={(mode) =>
              setFilter({ topN: mode ? { n: 10, ...filter.topN, mode } : undefined })
            }
          />
          {filter.topN && (
            <div className="row" style={{ gap: 4 }}>
              <input
                type="number"
                min={1}
                value={filter.topN.n}
                onChange={(e) =>
                  setFilter({ topN: { ...filter.topN!, n: Math.max(1, Number(e.target.value) || 1) } })
                }
              />
              <select
                value={filter.topN.valueId ?? firstValue}
                onChange={(e) => setFilter({ topN: { ...filter.topN!, valueId: e.target.value } })}
              >
                {valueOptions.map(([id, text]) => (
                  <option key={id} value={id}>
                    {text}
                  </option>
                ))}
              </select>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ValueSettings({
  value,
  config,
  fields,
  rows,
  onChange,
}: {
  value: PivotValue;
  config: PivotConfig;
  fields: FieldDef[];
  rows: JiraIssue[];
  onChange: (next: PivotValue) => void;
}) {
  const mode = value.showAs?.mode ?? "none";
  const axisFields = [...config.rows, ...config.columns];
  const baseField = axisFields.find((f) => f.id === value.showAs?.baseFieldId);
  const baseItems = useMemo(() => {
    if (!baseField) return [];
    const found = new Map<string, Item>();
    for (const issue of rows) {
      for (const item of itemsOf(issue, baseField, fields)) found.set(item.key, item);
    }
    return [...found.values()].sort(compareItems);
  }, [rows, baseField, fields]);
  const fns = (Object.keys(FN_LABELS) as PivotFn[]).filter((fn) => fn !== "count");

  return (
    <div className="stack">
      <div className="field">
        <label>Custom name</label>
        <input
          value={value.label ?? ""}
          placeholder={valueLabel({ ...value, label: undefined }, fields)}
          onChange={(e) => onChange({ ...value, label: e.target.value || undefined })}
        />
      </div>
      {value.fieldId && (
        <Select
          label="Summarize by"
          value={value.fn}
          options={fns.map((fn) => [fn, FN_LABELS[fn]])}
          onChange={(fn) => onChange({ ...value, fn })}
        />
      )}
      <Select
        label="Show values as"
        value={mode}
        options={entries(SHOW_AS)}
        onChange={(next) =>
          onChange({
            ...value,
            showAs:
              next === "none"
                ? undefined
                : {
                    ...value.showAs,
                    mode: next,
                    baseFieldId: value.showAs?.baseFieldId ?? axisFields[0]?.id,
                  },
          })
        }
      />
      {NEEDS_BASE.includes(mode) && (
        <Select
          label="Base field"
          value={value.showAs?.baseFieldId ?? ""}
          options={[
            ["", "Choose a row or column field"],
            ...axisFields.map((f): [string, string] => [
              f.id,
              axisLabel(f, fields),
            ]),
          ]}
          onChange={(baseFieldId) =>
            onChange({ ...value, showAs: { mode, baseFieldId } })
          }
        />
      )}
      {(mode === "difference" || mode === "percentDifference") && (
        <Select
          label="Base item"
          value={value.showAs?.baseItem ?? PREVIOUS_ITEM}
          options={[
            [PREVIOUS_ITEM, "(previous)"],
            [NEXT_ITEM, "(next)"],
            ...baseItems.map((i): [string, string] => [i.key, i.label]),
          ]}
          onChange={(baseItem) => onChange({ ...value, showAs: { ...value.showAs!, baseItem } })}
        />
      )}
      <Select
        label="Number format"
        value={value.format?.style ?? "general"}
        options={entries(FORMATS)}
        onChange={(style) => onChange({ ...value, format: { ...value.format, style } })}
      />
      <div className="field">
        <label>Decimal places</label>
        <input
          type="number"
          min={0}
          max={6}
          value={value.format?.decimals ?? ""}
          placeholder="Auto"
          onChange={(e) =>
            onChange({
              ...value,
              format: {
                style: value.format?.style ?? "general",
                decimals:
                  e.target.value === ""
                    ? undefined
                    : Math.min(6, Math.max(0, Math.round(Number(e.target.value) || 0))),
              },
            })
          }
        />
      </div>
    </div>
  );
}
