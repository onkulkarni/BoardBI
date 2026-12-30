# Handoff: open issue details by clicking pivot table numbers

Written 2026-12-30. **Not started.**

## Request

"Allow navigating to the details when clicking on the numbers in the pivot table."

## What exists today

- `src/features/gadgets/pivot/PivotGrid.tsx`: each value cell has `onDoubleClick`, which calls `onDrillThrough({ title, rows })`. Empty cells do nothing. A single click does nothing, there is no pointer cursor or link styling, and cells cannot be reached by keyboard. The only hint is a line of text in the settings drawer (`PivotTable.tsx`).
- Each value cell already carries its issues (`GridCell.issues` in `src/lib/pivotLayout.ts`), including subtotal and grand total cells. No engine change should be needed.
- `src/features/report/DrillThroughModal.tsx` (shared by all gadgets; `ReportPage` holds its state) lists key, summary, status, assignee and priority, with CSV export. Issue keys are plain text, with no link to JIRA.
- Routes (`src/app/router.tsx`): `/connections`, `/reports`, `/reports/:id`. There is no details page.

## Open questions (ask the user before building)

1. What should "details" be?
   - a) Single click opens the existing modal, and issue keys link to JIRA (smallest change; suggested).
   - b) A separate details page or tab in BoardBI (new route; `ReportTabsHost` keeps tabs mounted, and the clicked issue set has to be passed or rebuilt).
   - c) Jump straight to the issue list in JIRA.
2. Should the details show the pivot's own row, column and value fields as extra columns?
3. Should charts and KPI tiles behave the same way? Changes to the modal affect them all.

## Notes for implementation

- A JIRA issue link is `<baseUrl>/browse/<KEY>`. `baseUrl` is on `JiraConnection` (`src/features/connections/useConnections.ts`), matched by `report.connectionId`. It can be `null` for a disconnected report: show plain text then.
- A whole set can be opened with `<baseUrl>/issues/?jql=key in (A-1,A-2)`, but large sets will exceed URL length limits.
- Percentages, ranks and differences still refer to the issues in that cell, not to the comparison base.
- Label / value cells are told apart already: only `line.values` cells should become clickable; row toggles and sort headers must keep working.

## Current state of the pivot work

- Built and documented in `CLAUDE.md` ("Pivot gadget"). Committed on branch `feature/pivot-table-gadget`.
- Checks that passed: `npm test` (18 tests), `npx vite build`, `npm --prefix server run build`. `npx tsc -b` reports only the older errors listed in `CLAUDE.md`.
- Browser check used: Vite alone on a spare port, Playwright (`playwright-core`, Edge channel) with `/api/*` mocked, so no database or JIRA access was needed. The script was temporary and is not in the repo.
- `npm audit` flags `exceljs` (high, via `unzipper`/`uuid`) and `vitest` (critical, dev only; fix needs a major upgrade).
- Original plan: `C:\Users\onkulkarni\.claude\plans\is-it-possible-to-parallel-tome.md` (outside the repo).
