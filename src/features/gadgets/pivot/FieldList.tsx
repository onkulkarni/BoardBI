import { useState, type ReactNode } from "react";
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Settings2, X } from "lucide-react";
import {
  fieldsForPicker,
  isDateField,
  isNumericField,
  type FieldDef,
  type JiraIssue,
} from "../../../lib/jqlFields";
import {
  axisLabel,
  valueLabel,
  type PivotConfig,
  type PivotField,
  type PivotValue,
} from "../../../lib/pivot";
import { AxisSettings, ValueSettings } from "./FieldSettings";

type Zone = "filters" | "columns" | "rows" | "values";
type DragData = { fieldId?: string; itemId?: string; zone?: Zone };

const ZONES: [Zone, string][] = [
  ["filters", "Filters"],
  ["columns", "Columns"],
  ["rows", "Rows"],
  ["values", "Values"],
];

type Props = {
  config: PivotConfig;
  fields: FieldDef[];
  rows: JiraIssue[];
  onChange: (next: PivotConfig) => void;
};

export function FieldList({ config, fields, rows, onChange }: Props) {
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const options = fieldsForPicker(fields);
  const q = search.trim().toLowerCase();
  const shown = options.filter((f) => !q || f.name.toLowerCase().includes(q));
  const used = new Set(
    ZONES.flatMap(([z]) => config[z].map((x) => x.fieldId)).filter((id): id is string => !!id),
  );
  const nameOf = (fieldId: string) => options.find((f) => f.id === fieldId)?.name ?? fieldId;

  // Collapsed paths are only meaningful for the axis they were made on.
  const commit = (next: PivotConfig) => {
    const same = (a: PivotField[], b: PivotField[]) =>
      a.map((f) => `${f.fieldId}:${f.dateGroup}`).join() ===
      b.map((f) => `${f.fieldId}:${f.dateGroup}`).join();
    onChange({
      ...next,
      collapsed: {
        rows: same(config.rows, next.rows) ? next.collapsed.rows : [],
        columns: same(config.columns, next.columns) ? next.collapsed.columns : [],
      },
    });
  };

  // Adds a field from the list, or moves an existing entry, into `zone`.
  const place = (source: DragData, zone: Zone, overItemId?: string) => {
    const from = source.zone;
    const existing = from ? config[from].find((x) => x.id === source.itemId) : undefined;
    const fieldId = existing?.fieldId ?? source.fieldId;
    if (zone !== "values" && !fieldId) return; // "Count of issues" is value-only
    const def = fields.find((f) => f.id === fieldId);

    const next = { ...config };
    if (from) next[from] = (next[from] as PivotValue[]).filter((x) => x.id !== source.itemId) as never;

    let item: PivotField | PivotValue;
    if (zone === "values") {
      item =
        from === "values"
          ? (existing as PivotValue)
          : {
              id: crypto.randomUUID(),
              fieldId,
              fn: def && isNumericField(def) ? "sum" : "countValues",
            };
    } else {
      const isDate = !!def && isDateField(def);
      const already = [...next.filters, ...next.rows, ...next.columns].some(
        (f) => f.fieldId === fieldId,
      );
      item =
        from && from !== "values"
          ? (existing as PivotField)
          : {
              id: crypto.randomUUID(),
              fieldId: fieldId!,
              // A second copy of a date field starts as Year, for Year > Month.
              dateGroup: isDate ? (already ? "year" : "month") : undefined,
            };
      // Only dates may appear on an axis more than once.
      if (!isDate) {
        for (const z of ["filters", "rows", "columns"] as const) {
          next[z] = next[z].filter((f) => f.fieldId !== fieldId);
        }
      }
    }

    const list = [...(next[zone] as (PivotField | PivotValue)[])];
    // Index in the original list, so dragging downwards lands after the target.
    const overIndex = (config[zone] as { id: string }[]).findIndex((x) => x.id === overItemId);
    let index = overIndex < 0 ? list.length : Math.min(overIndex, list.length);
    if (!from && zone !== "values" && (item as PivotField).dateGroup === "year") {
      const sibling = list.findIndex((x) => x.fieldId === fieldId);
      if (sibling >= 0) index = sibling;
    }
    list.splice(index, 0, item);
    next[zone] = list as never;
    commit(next);
  };

  const remove = (zone: Zone, id: string) =>
    commit({ ...config, [zone]: (config[zone] as { id: string }[]).filter((x) => x.id !== id) });

  const toggleField = (field: FieldDef) => {
    if (used.has(field.id)) {
      const next = { ...config };
      for (const [z] of ZONES) {
        next[z] = (next[z] as PivotValue[]).filter((x) => x.fieldId !== field.id) as never;
      }
      commit(next);
    } else {
      place({ fieldId: field.id }, isNumericField(field) ? "values" : "rows");
    }
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    if (!over || over.id === active.id) return;
    const source = active.data.current as DragData;
    const target = over.data.current as DragData & { zone: Zone };
    place(source, target.zone, target.itemId);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={({ active }) => {
        const d = active.data.current as DragData;
        const item = d.zone ? config[d.zone].find((x) => x.id === d.itemId) : undefined;
        const fieldId = item?.fieldId ?? d.fieldId;
        setDragging(fieldId ? nameOf(fieldId) : "Count of issues");
      }}
      onDragCancel={() => setDragging(null)}
      onDragEnd={onDragEnd}
    >
      <div className="stack no-drag">
        <div className="field">
          <label>Fields</label>
          <input placeholder="Search fields…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div style={{ maxHeight: 180, overflow: "auto", border: "1px solid var(--border)", borderRadius: 4, padding: 4 }}>
            {shown.map((f) => (
              <SourceField key={f.id} field={f} checked={used.has(f.id)} onToggle={() => toggleField(f)} />
            ))}
          </div>
        </div>
        <button type="button" onClick={() => commit({ ...config, values: [...config.values, { id: crypto.randomUUID(), fn: "count" }] })}>
          Add "Count of issues" value
        </button>
        {ZONES.map(([zone, title]) => (
          <DropZone key={zone} zone={zone} title={title} ids={config[zone].map((x) => x.id)}>
            {zone === "values"
              ? config.values.map((value) => (
                  <Chip
                    key={value.id}
                    id={value.id}
                    zone={zone}
                    label={valueLabel(value, fields)}
                    open={openId === value.id}
                    onOpen={() => setOpenId(openId === value.id ? null : value.id)}
                    onRemove={() => remove(zone, value.id)}
                  >
                    <ValueSettings
                      value={value}
                      config={config}
                      fields={fields}
                      rows={rows}
                      onChange={(v) =>
                        commit({ ...config, values: config.values.map((x) => (x.id === v.id ? v : x)) })
                      }
                    />
                  </Chip>
                ))
              : config[zone].map((field) => (
                  <Chip
                    key={field.id}
                    id={field.id}
                    zone={zone}
                    label={axisLabel(field, fields)}
                    open={openId === field.id}
                    onOpen={() => setOpenId(openId === field.id ? null : field.id)}
                    onRemove={() => remove(zone, field.id)}
                  >
                    <AxisSettings
                      field={field}
                      zone={zone}
                      config={config}
                      fields={fields}
                      rows={rows}
                      onChange={(f) =>
                        commit({ ...config, [zone]: config[zone].map((x) => (x.id === f.id ? f : x)) })
                      }
                    />
                  </Chip>
                ))}
          </DropZone>
        ))}
      </div>
      <DragOverlay>
        {dragging && <div className="card" style={{ padding: "4px 8px", fontSize: 13 }}>{dragging}</div>}
      </DragOverlay>
    </DndContext>
  );
}

function SourceField({ field, checked, onToggle }: { field: FieldDef; checked: boolean; onToggle: () => void }) {
  const { setNodeRef, attributes, listeners } = useDraggable({
    id: `source:${field.id}`,
    data: { fieldId: field.id } satisfies DragData,
  });
  return (
    <div className="row" style={{ fontSize: 13, gap: 6 }}>
      <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Use ${field.name}`} />
      <span ref={setNodeRef} {...attributes} {...listeners} style={{ cursor: "grab", flex: 1, touchAction: "none" }}>
        {field.name}
      </span>
    </div>
  );
}

function DropZone({ zone, title, ids, children }: { zone: Zone; title: string; ids: string[]; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `zone:${zone}`, data: { zone } satisfies DragData });
  return (
    <div className="field">
      <label>{title}</label>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div
          ref={setNodeRef}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            minHeight: 36,
            padding: 4,
            border: `1px dashed ${isOver ? "var(--accent)" : "var(--border)"}`,
            borderRadius: 4,
          }}
        >
          {children}
          {ids.length === 0 && (
            <span className="muted" style={{ fontSize: 12, padding: 4 }}>
              Drag fields here
            </span>
          )}
        </div>
      </SortableContext>
    </div>
  );
}

function Chip({
  id,
  zone,
  label,
  open,
  onOpen,
  onRemove,
  children,
}: {
  id: string;
  zone: Zone;
  label: string;
  open: boolean;
  onOpen: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id,
    data: { zone, itemId: id } satisfies DragData,
  });
  const iconButton = { padding: "2px 4px", display: "inline-flex", alignItems: "center" };
  return (
    <div
      ref={setNodeRef}
      className="card"
      style={{ padding: "2px 6px", transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
    >
      <div className="row" style={{ gap: 4, fontSize: 13 }}>
        <span {...attributes} {...listeners} style={{ cursor: "grab", flex: 1, display: "flex", alignItems: "center", gap: 4, touchAction: "none" }}>
          <GripVertical size={12} className="muted" />
          {label}
        </span>
        <button type="button" style={iconButton} onClick={onOpen} aria-expanded={open} aria-label={`Settings for ${label}`} title="Field settings">
          <Settings2 size={12} />
        </button>
        <button type="button" style={iconButton} onClick={onRemove} aria-label={`Remove ${label}`} title="Remove">
          <X size={12} />
        </button>
      </div>
      {open && <div style={{ padding: "8px 0" }}>{children}</div>}
    </div>
  );
}
