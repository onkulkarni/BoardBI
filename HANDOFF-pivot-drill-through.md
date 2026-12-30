# Handoff: open issue details by clicking pivot table numbers

Written 2026-12-30. **Implemented 2026-12-30** on `feature/pivot-drill-through`.

## Request

"Allow navigating to the details when clicking on the numbers in the pivot table."

## Decisions

- "Details" is the existing `DrillThroughModal`, opened by a single click. No new page or route.
- A pivot drill-through adds the pivot's row, column and value fields as extra columns (screen and CSV).
- Issue keys link to JIRA for **all** gadgets. Extra columns are pivot-only.

## What was built

- `pivot/PivotGrid.tsx`: every value cell with issues (including subtotals and grand totals) is a button. Empty cells are inert.
- `PivotTable.tsx`, `gadgets/types.ts`: `DrillThrough.extraFields`.
- `DrillThroughModal.tsx`, `ReportPage.tsx`: keys link to `<baseUrl>/browse/<KEY>` in a new tab; plain text if the connection was deleted. The modal ignores the second click of a double-click.
- `styles.css`: `.pivot-value`, plus a fix for rotated resize handles that blocked clicks (see `CLAUDE.md`, Gotchas).

## Verification

- `npm test` (18 tests) and `npx vite build` pass. `npx tsc -b` reports only the older errors listed in `CLAUDE.md`.
- Browser check: Vite alone on a spare port, Playwright (`playwright-core`, Edge channel) with `/api/*` mocked. Covered value, subtotal, grand total and empty cells, popup contents against cell numbers, row and column collapse, header sorting, links, CSV, keyboard, double-click, resizing, KPI and bar popups, and a deleted connection. The script was temporary and is not in the repo.
- Not verified: real JIRA data, slicers/overrides on a pivot, pie and line chart popups (same shared modal).

## Open follow-ups (all predate this change)

- Deleted connection: fields are not loaded, so pivot and popup headers show raw ids (`customfield_*`), and the popup lacks Summary, Status, Assignee and Priority unless the pivot uses them.
- The popup's key column header reads `key`, not "Issue key".
- The popup does not take focus when opened and Escape does not close it.
