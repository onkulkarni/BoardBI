# Handoff: Multiple JQL data sources per report, shared across reports

Status: planned, not yet implemented. Written for the next session to pick up and build.

## Context

Today `Report.jql` + `Report.connectionId` are scalar columns on the `Report` model (`server/prisma/schema.prisma:27-44`) — the report literally *is* its one JQL dataset, per `CLAUDE.md`'s architecture notes ("One JQL dataset per report"). Every gadget on a report reads the same in-memory `rows`/`fields` pair, filtered only by slicers (`src/features/report/useFilteredDataset.ts`).

This is simple but has two limitations we want to lift:
1. A report can only ever chart one JQL result set — you can't put "open bugs" and "recent releases" gadgets side by side in one report if they need different JQL.
2. Two reports that want the *same* JQL each hold an independent `DatasetSnapshot` history (`server/prisma/schema.prisma:60-71`, FK'd 1:1 to `Report`) — duplicate JIRA fetches, duplicate storage, no sharing.

`CLAUDE.md`'s roadmap section already anticipated half of this: *"Multiple datasets per report: schema would add a `Dataset` model; gadgets/slicers would gain a `datasetId`. Today, `Report.jql` IS the dataset."* This handoff extends that idea so `Dataset` is decoupled from `Report` entirely (not owned by it), enabling the sharing half too.

Explored and confirmed during planning: gadget `Render`/`Config` components (`src/features/gadgets/*.tsx`, e.g. `BarChart.tsx`) are already dataset-agnostic — they just take `rows`/`fields`/`config` as props (see `GadgetRenderProps`/`GadgetConfigProps` in `src/features/gadgets/types.ts`). All the real work is in the schema, the routes, and the `ReportPage → ReportCanvas → GadgetFrame` wiring — no gadget file needs to change.

## Decisions (already made with the user, do not revisit)

1. **No explicit `ReportDataset` join table.** A report's use of a dataset is tracked implicitly through `Gadget.config.datasetId` references, plus one lightweight default pointer (`Report.datasetId`, replacing today's `Report.connectionId`+`jql` — same shape as today, just repointed at `Dataset`). Rejected alternative: a many-to-many join table with per-report aliasing — more structure than needed, and the user preferred the simpler implicit model.
2. **Cross-dataset slicer semantics: best-effort no-op.** A page slicer whose field doesn't exist on a given dataset's rows simply doesn't filter those rows out (today's `matchesSlicer` behavior when a field is absent, generalized). Rejected alternative: explicit per-slicer dataset scoping UI — deferred as unneeded complexity for v1.
3. **Add a dedicated Datasets management page** (like `ConnectionsPage`/`ReportsPage`), so shared datasets are visible and manageable outside of any single report — list all datasets, which reports/gadgets use each, last refresh, rename/edit-JQL, delete (blocked if in use).

## Implementation plan

### 1. Schema + migration (`server/prisma/schema.prisma`)

Add a `Dataset` model, decoupled from `Report`:

```prisma
model Dataset {
  id           String   @id @default(cuid())
  name         String
  connectionId String?
  connection   JiraConnection? @relation(fields: [connectionId], references: [id], onDelete: SetNull)
  jql          String
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  snapshots DatasetSnapshot[]
  reports   Report[]          // reports whose *default* dataset this is
}
```

`connectionId` nullable + `onDelete: SetNull`, mirroring the existing `Report.connectionId` fix (commits `dbc68f2`/`d1f305c`, see `HANDOFF-preserve-reports-on-connection-delete.md`) — a dataset should survive connection deletion the same way a report does today, showing as "disconnected" until reassigned.

Repoint `DatasetSnapshot` (`schema.prisma:60-71`) from `Report` to `Dataset`:
```prisma
model DatasetSnapshot {
  id        String   @id @default(cuid())
  datasetId String
  dataset   Dataset  @relation(fields: [datasetId], references: [id], onDelete: Cascade)
  fetchedAt DateTime @default(now())
  rowCount  Int
  truncated Boolean  @default(false)
  rows      String

  @@index([datasetId, fetchedAt])
}
```

Repoint `Report` (`schema.prisma:27-44`) to a default `Dataset` instead of owning `connectionId`/`jql`:
```prisma
model Report {
  id           String   @id @default(cuid())
  name         String
  description  String?
  datasetId    String?
  dataset      Dataset? @relation(fields: [datasetId], references: [id], onDelete: SetNull)
  layout       String   @default("[]")
  pageSlicers  String   @default("[]")
  slicerBarCollapsed Boolean @default(false)
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  gadgets Gadget[]
}
```

No changes to `Gadget` (`schema.prisma:46-58`) or `JiraConnection`/`FieldCache` — `Gadget.config` (already a loose JSON string) is where `datasetId` gets added at the application level, not the schema level.

**Migration steps** (mirrors the multi-step approach in `20260706051635_make_report_connection_optional`, but needs a data backfill since `Report.jql`/`connectionId` hold real data that must move, not just relax a constraint):
1. Migration A: add `Dataset` table; add `DatasetSnapshot.datasetId` (nullable for now) alongside the existing `reportId`; add `Report.datasetId` (nullable) alongside the existing `connectionId`/`jql`.
2. Backfill script (one-off, run against `server/prisma/dev.db` via a small script or `prisma.$transaction`): for every existing `Report` row, create a `Dataset` with the same `connectionId`+`jql` (name it e.g. `` `${report.name} data` ``), set `Report.datasetId` to the new dataset's id, and update that report's existing `DatasetSnapshot` rows to set `datasetId` to the new dataset's id.
3. Migration B (after verifying the backfill): drop `Report.jql`, `Report.connectionId`, and `DatasetSnapshot.reportId`.

### 2. New `server/src/routes/datasets.ts`

New router, mounted at `/api/datasets` alongside the existing `connections`/`reports`/`fields` routers (see `server/src/index.ts` for the mounting pattern). Modeled closely on the relevant parts of `reports.ts`:
- `GET /` — list all datasets (`name`, `connectionId`, resolved `connectionName`, `jql`, `createdAt`/`updatedAt`), for the Datasets page and for gadget "data source" pickers.
- `POST /` — create `{ name, connectionId, jql }` (validate `connectionId` exists, same pattern as `reports.ts:177-183`).
- `PATCH /:id` — update `name`/`jql`/`connectionId` (same validate-then-update pattern as `reports.ts:225-241`).
- `DELETE /:id` — before deleting, check usage (see `GET /:id/usage` below); if any report/gadget references it, 400 with a clear message rather than deleting (unlike `reports.ts:260-263`'s bare delete-and-ignore — a shared dataset being silently deleted out from under gadgets is worse than a report cascade, since the blast radius is invisible to the user deleting it).
- `GET /:id/usage` — returns which reports currently reference this dataset (as their default `Report.datasetId`, or via any of their gadgets' `config.datasetId`). Since `Gadget.config` is an opaque JSON string column, this requires loading gadgets and `JSON.parse`-ing `config` in application code (same as `shapeReport` already does at `reports.ts:144`) rather than a SQL-level query — acceptable at this data scale (5000-row cap per dataset, small gadget counts per report).
- `POST /:id/data` — refresh: same body as `reports.ts:265-318`'s `POST /:id/data`, but keyed by `datasetId` instead of `reportId`, writing to `DatasetSnapshot.datasetId`.
- `GET /:id/data/latest` — same as `reports.ts:417-433`, keyed by `datasetId`.

`server/src/jira/client.ts`'s `searchAll` needs **no changes** — it already takes decrypted creds + a JQL string, connection-agnostic; only the caller's snapshot bookkeeping changes.

### 3. `server/src/routes/reports.ts` changes

- `CreateReport`/`UpdateReport` Zod schemas (lines 35-55): replace `connectionId`/`jql` with `datasetId: z.string().min(1)` (required on create, optional on update). The report-creation UI still collects connection+JQL from the user (no UX change) — the frontend's create-report call creates the `Dataset` first (via the new `POST /api/datasets`), then passes the resulting `datasetId` into `POST /api/reports`.
- `shapeReport` (lines 116-149): replace `connectionId`/`connection`/`jql` fields with `datasetId`/resolved `dataset: { id, name, connectionId, connectionName, jql } | null`.
- `GET /` (151-157) and `GET /:id` (159-169): change `include` from `connection: {...}` to `dataset: { include: { connection: { select: { id: true, name: true } } } }`.
- `POST /` (171-211): replace the `connectionId` validation (177-183) with a `datasetId` validation (`prisma.dataset.findUnique`), and drop `jql` from the `tx.report.create` data (193-194) in favor of `datasetId: parsed.data.datasetId`.
- `PATCH /:id` (213-258): same swap — validate `datasetId` instead of `connectionId` (225-233), write `data.datasetId` instead of `data.connectionId`/`data.jql` (238-239).
- **Remove** `POST /:id/data` (265-318) and `GET /:id/data/latest` (417-433) — superseded by the new dataset-keyed endpoints. (Alternative if you want a softer transition: keep them as thin aliases that resolve `report.datasetId` and delegate — but since the frontend needs to fetch *every* dataset a report uses, not just the default, the frontend will call the dataset endpoints directly anyway, so keeping report-level aliases adds little value.)
- `ReportExport`/`ImportRequest` schemas (57-80) and the `/export`/`/import` handlers (320-415): see export/import section below.
- `writeReportComposite` (88-114) is unaffected — it only handles `layout`/`pageSlicers`/`gadgets`, not the dataset link.

### 4. Export / import

- `ReportExport` schema (57-65): replace `jql: z.string()` with `datasets: z.array(z.object({ localId: z.string(), name: z.string(), jql: z.string() })).default([])` and `defaultDatasetLocalId: z.string().nullable().default(null)`. `GadgetInput.config` values that reference a `datasetId` need remapping through `localId`, the same way `import` already remaps gadget `id`s via `idMap` (`reports.ts:383-387`).
- `POST /export` (320-347): build the `datasets` array from the distinct dataset ids referenced by the report's default + its gadgets' `config.datasetId`, assign each a short `localId` (e.g. `d1`, `d2`), and rewrite each gadget's `config.datasetId` (if present) to the matching `localId` in the exported payload.
- `POST /import` (349-415): for each imported report, create a fresh `Dataset` row per `localId` entry (bound to the request's `connectionId`, no cross-install dedup against existing datasets — call this out as a known limitation, not a blocker for v1), build a `localId → new Dataset id` map alongside the existing gadget `idMap` (383-384), set the new `Report.datasetId` from `defaultDatasetLocalId`, and rewrite each gadget's `config.datasetId` through the map before writing (`config: JSON.stringify(g.config)` at 405 becomes `config: JSON.stringify(remapDatasetId(g.config, datasetIdMap))`).

### 5. `server/src/routes/ai.ts`

The AI report-generation route builds a payload shaped like `CreateReport`/`GadgetInput` (per exploration, around the report-assembly logic). Update it to create/return a `datasetId`-shaped payload instead of `connectionId`+`jql` — same shape as manual report creation via `POST /api/reports`, no new design decisions needed here.

### 6. Frontend types (`src/features/reports/types.ts`)

- `Report`: replace `connectionId`/`connectionName`/`jql` with `datasetId: string | null` and `dataset: { id: string; name: string; connectionId: string | null; connectionName: string | null; jql: string } | null`.
- Add a `Dataset` type (same shape, standalone) in a new `src/features/datasets/types.ts` or alongside `Report`.
- `GadgetDef.config` (already `Record<string, unknown>`, no migration needed) gains a recognized optional key: `datasetId?: string`.
- `CreateReportInput`/`UpdateReportInput`: swap `connectionId`/`jql` for `datasetId`.
- `ReportExport`/`ExportFile`: add `datasets`/`defaultDatasetLocalId` per the backend schema change above.

### 7. New `src/features/datasets/useDatasets.ts`

Mirror `src/features/reports/useReports.ts`'s hook shapes:
- `useDatasets()` — list, for pickers and the Datasets page.
- `useDataset(id)`, `useDatasetData(id)` (→ `GET /api/datasets/:id/data/latest`), `useRefreshDataset(id)` (→ `POST /api/datasets/:id/data`, with the same `onSuccess: qc.setQueryData(...)` cache-set pattern `useRefreshData` already uses), `useCreateDataset`, `useUpdateDataset`, `useDeleteDataset`.
- Query keys: `["datasets"]`, `["datasets", id]`, `["datasets", id, "data"]` — parallel to today's `reportKey`/`dataKey` in `useReports.ts`.

### 8. `src/features/report/ReportPage.tsx`

- Compute the set of dataset ids the open report uses: `report.datasetId` plus each `gadget.config.datasetId` across `report.gadgets`.
- Fetch latest data for each distinct dataset id (parallel `useQueries` over `useDatasetData`-style query fn), and fetch `fields` per distinct `connectionId` among those datasets (via the existing `useFields` — already cache-shared by connection, no change needed there).
- Build a `Map<datasetId, { rows: JiraIssue[]; fields: FieldDef[]; truncated: boolean; fetchedAt: string }>` and pass it to `ReportCanvas` instead of the current flat `rows`/`fields` props.

### 9. `src/features/report/ReportCanvas.tsx` (`GadgetFrame`)

- Change the `Props` shape to accept the per-dataset map instead of flat `rows`/`fields`.
- Inside `GadgetFrame`, resolve `const datasetId = (gadget.config.datasetId as string | undefined) ?? report.datasetId`, look up that entry from the map (`allRows`/`fields` for this gadget), then apply slicers exactly as today: `applySlicers(allRows, effectiveSlicers(pageSlicers, gadget.config.slicerOverrides))`. No changes needed to `useFilteredDataset.ts`'s `effectiveSlicers`/`applySlicers` themselves.
- `matchesSlicer` in `useFilteredDataset.ts`: verify (and adjust if needed) that when a row has no value for the slicer's field (`groupKey`/`dateValue`/`displayValue` returns `undefined`), the row is **not excluded** — this is the agreed best-effort no-op behavior for slicers against datasets missing that field.

### 10. Gadget config drawer

Alongside the existing auto-injected slicer-overrides editor (already rendered generically for every gadget, per `CLAUDE.md`'s gadget-extensibility notes), auto-inject a **"Data source"** selector: "Report default (`<jql preview>`)" or any dataset from `useDatasets()`, plus a "+ New data source" option that opens an inline JQL input (can reuse `JqlBuilderDialog`) and calls `useCreateDataset`. This lives in the drawer wrapper, not in individual gadget `Config` components — consistent with how `slicerOverrides` is handled today.

### 11. `src/features/report/ReportToolbar.tsx`

Replace the single "Edit JQL"/"Refresh data" pair with a "Data sources" summary (e.g. "3 sources · 2 stale") that expands into a per-dataset row (name, `truncated`/`rowCount`/`fetchedAt`, individual refresh button) plus a "Refresh all" action that fires `useRefreshDataset` for every dataset id in use.

### 12. New Datasets page

`src/features/datasets/DatasetsPage.tsx` + a route entry (`src/app/router.tsx`), modeled on `ConnectionsPage`/`ReportsPage`: list all `Dataset` rows (name, connection, JQL, last refresh, row count/truncated, "used by N reports" from `GET /api/datasets/:id/usage`), rename/edit-JQL, manual refresh, delete (blocked with a clear message — surfacing the usage list — if in use).

## Backward compatibility

Existing single-JQL reports keep working unchanged from a user's perspective: report creation still asks for connection + JQL up front (now creating a `Dataset` behind the scenes via `POST /api/datasets` before `POST /api/reports`), and gadgets without an explicit `config.datasetId` transparently fall back to `report.datasetId` — the same effective behavior as today, just renamed under the hood. The backfill migration (step 1.2 above) ensures every pre-existing report gets a `Dataset` row and keeps its snapshot history.

## Explicitly deferred / out of scope for this pass

- Cross-install dataset dedup on import (always creates a fresh `Dataset` per imported report today).
- Per-slicer dataset-scoping UI (deferred in favor of best-effort no-op, decision #2 above).
- Server-side aggregation across datasets — aggregation stays client-side and per-gadget, per `CLAUDE.md`'s existing architecture rule ("don't tear out the in-memory aggregation").

## Verification

1. `npm --prefix server run build` and `npx vite build` — type-check both sides after the schema/type changes.
2. `npm run db:migrate`, then `npm run db:studio` to confirm existing reports got a correctly backfilled `Dataset` row, `Report.datasetId` points at it, and their `DatasetSnapshot` history moved with them (same `rowCount`/`rows` as before migrating).
3. `npm run dev` — open an existing report and confirm it renders unchanged with its historical data.
4. Create a second report; in a gadget's config drawer, pick an existing dataset (the first report's) as its data source instead of creating a new one; refresh it from one report and confirm the other report's gadget picks up the new snapshot without a separate JIRA fetch (check the network tab / `DatasetSnapshot` row count in Prisma Studio — should be one snapshot lineage, not two).
5. From the new Datasets page, rename a dataset and confirm both reports reflect the new name; attempt to delete a dataset that's in use and confirm it's blocked with a message naming the reports/gadgets using it; delete an unused one and confirm it succeeds.
6. Export a multi-dataset report, re-import it into a fresh report, and confirm gadget-to-dataset wiring survives the id remap (mirrors today's gadget-id remap behavior in `POST /import`).
7. Delete a dataset's underlying connection and confirm the dataset (and any reports using it) show "disconnected" rather than being deleted, mirroring the existing report/connection-delete behavior.
