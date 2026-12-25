# Annual Financial Statement — UI & Architecture Plan

> **Update 2026-12-25 — multiple comparisons shipped.** The single “Compare with” select
> described below has been replaced by an addable list of comparison years (1–5). The
> latest comparison keeps the legacy single-comparison contract; later ones are
> additive columns. See [VERIFICATION.md](VERIFICATION.md#multi-comparison-update-2026-12-25)
> for the shipped behaviour and live checks.
>

**Status:** Approved for implementation · **Owner:** report-designer (task-2) · **Date:** 2026-12-25
**Source document:** `~/Downloads/financial_report_fy_2081_082_syasya_samaj_yala.md` (Balance Sheet, Income & Expenditure, Schedules 1, 3, 5, 6, 7; FY 2081/082 with FY 2080/081 comparatives).
**Related artifacts:** `docs/plans/annual-report/DATA_FEASIBILITY.md` (task-1, data-auditor), `docs/syasyah-fy2081-82-statement.md` (seed/books mapping), `docs/plans/phase-5.3.2-consolidated-financial-statements.md` (closest design precedent).

This plan covers only the new report deliverable. It does not change existing source files; the file list in §3 is a proposal for implementation.

## Implementation quick reference

| Area | Decision |
|---|---|
| Route | `/reports/annual-financial-statement`; Reports sidebar item + Reports Hub › **Business Status** card |
| Access | Central-only + `reports:view`; exports require `reports:export`; must be in group scope (not an illaka context) |
| Data | `GET /journal-entries/annual-financial-statement?fiscalYear=<id>&compareFiscalYear=<id>` → `AnnualFinancialReport`; computed in `src/utilities/annualFinancialReport.ts` |
| Contract | `src/lib/annualReport.ts`, imported by the SPA as `@shared/annualReport` |
| Page | `pages/reports/AnnualFinancialStatement.tsx`, `components/annual-report/*`, `hooks/useAnnualFinancialReport.ts` |
| Filters | Current FY via `useFiscalYear`; report-local comparative FY defaulting to the preceding year, with "No comparison" |
| Exports | `lib/annualReportExport.ts` → `ReportPdfOptions` (PDF) and workbook sheets (Excel); browser Print |
| First slice | Balance Sheet + Income & Expenditure (both years), gate, filters, cover/nav, Print/PDF/Excel, tests |
| Follow-on | Schedules 1/3/5 (Phase 2), area matrices S6/S7 + landscape PDF/multi-sheet Excel (Phase 3) |

---

## 0. Recommendation at a glance

Build **one bespoke, server-computed report page** — not a client-side composition of the existing Balance Sheet / P&L endpoints, and not a generic report builder.

- **Route:** `/reports/annual-financial-statement` (page component in `apps/billing/src/pages/reports/`).
- **Placement:** a central-only item in the **Reports** sidebar section and a card under **Business Status** in the Reports Hub.
- **Data source:** a single new central-only Payload endpoint, `GET /journal-entries/annual-financial-statement?fiscalYear=<id>&compareFiscalYear=<id>`, backed by a new `src/utilities/annualFinancialReport.ts`. All line grouping, opening/closing computations, prior-year comparatives, area matrices, and tie-out checks happen on the server. The frontend is a renderer plus an export adapter.
- **Contract:** a typed `AnnualFinancialReport` shared through `src/lib/annualReport.ts` → `@shared/annualReport`, with a `version` field. It carries report-ready labels and amounts; the browser does not recalculate accounting.
- **Layout:** a single page containing the cover, Balance Sheet, Income & Expenditure and all fiveschedules. An in-page section nav scrolls to sections; nothing is hidden behind destructive tabs, so browser Print and exports always include the whole report. Schedules 6/7 are horizontal-scroll matrices on screen and wide (landscape in PDF, dedicated sheets in Excel).
- **Filters:** current fiscal year (from the existing fiscal-year context) plus a dedicated comparative fiscal-year selector (defaults to the preceding FY, with a "No comparison" option). No month/quarter/date-range pills — this is a fixed-period report.
- **Export:** PDF and Excel built from the same contract through the existing `ReportPdfOptions` vocabulary, plus browser Print. CSV is not offered.
- **Minimal first slice:** endpoint + route + central gate + FY/comparative filters + Balance Sheet and Income & Expenditure (both years) + Print/PDF/Excel + tests. Schedules and matrices follow in phases.

### Decision log

| # | Decision | Why |
|---|---|---|
| D1 | Bespoke timed report, not a composition of `/balance-sheet` + `/profit-loss` and not a generic report builder | The source's line names and schedule mappings (Memorial Funds, Accumulated Savings, area-wise splits, deposit/receipt rows) are report-specific. Reproducing that in the SPA would duplicate accounting logic and make tie-outs unverifiable. No report-builder infrastructure exists today. |
| D2 | All derived numbers computed server-side | Prior-year columns and opening balances must be consistent with the books; server-side computation also lets the endpoint return reconciliation warnings. |
| D3 | One page, all sections in the DOM, anchors not tabs | Print must contain everything. A tabbed view would either print one tab or require a second hidden DOM. |
| D4 | Comparative FY is a report-local filter; current FY follows the global fiscal-year selector | Avoid duplicating fiscal-year infrastructure while allowing the report to compare any two years, including closed years. |
| D5 | Exports are generated from JSON, not from screen DOM | Avoids print styles becoming the export contract and keeps PDF/Excel aligned with on-screen numbers. |
| D6 | Central-only from day one | Schedules 6/7 and the consolidated opening funds only make sense for the parent (center + illakas). Enforce on the endpoint, not just the UI. |

---

## 1. Existing reusable pieces and gaps

### 1.1 Reusable inventory

| Piece | What it gives us | How the annual report uses it |
|---|---|---|
| `apps/billing/src/pages/reports/ReportsHub.tsx` | Report cards grouped by category, search, module filter; cards have `title/titleKey/desc/descKey/icon/to/module`. | Add a card under **Business Status**. Reuse hub search/category styling. |
| `apps/billing/src/components/ReportLayout.tsx` | Page chrome: title, description, note, back link, `ExportFormatBar`, loading/error/empty states, `DataStatus`, `window.print()`. Exports `ReportTableHeader`, `ReportTableRow`, `DateFilter`. | Reuse for page chrome and loading/error/empty handling. Add a `hideChromeOnPrint` option so the app header does not appear above the formal report when printing. |
| `apps/billing/src/components/ConsolidatedStatementReport.tsx` | Best precedent for a central-only report: role gate (`isCentral`), forbidden banner, branch filter, `reportOpts()` adapter producing one `ReportPdfOptions` for PDF/Excel, warnings surface. | Copy the gating/banner pattern and the "one options object drives both exporters" approach. |
| `apps/billing/src/hooks/useConsolidatedStatement.ts` | Fetch hook pattern: monotonic request ref, reset on filter key change, `enabled` guard, `reload`. | Mirror as `useAnnualFinancialReport`; do not reuse directly because its filter set does not include a comparative FY. |
| `apps/billing/src/pages/reports/BalanceSheet.tsx`, `ProfitLoss.tsx` | Statement page composition, `reportOpts()` pattern, PDF/Excel hookup, charts (not needed here). | Reference for page conventions only. They operate on account rows, not the annual report's fixed line layout. |
| `apps/billing/src/lib/pdf.ts` | `ReportPdfOptions` (`filename`, `title`, `subtitle`, `meta`, `tables`, `foot`, `refs`), `exportReportPdf`, shared save/share fallback. `PdfReportTable` is the common PDF/Excel vocabulary. | Reuse the vocabulary. Requires small extensions for column widths/alignment, Devanagari-safe org header override, and (for S6/S7) landscape pages. |
| `apps/billing/src/lib/reportExcel.ts` | `exportReportExcel`, `buildReportExcel`, single-sheet writer, `sanitizeSheetName`, safe text/number cell handling, `_Reference` sheet. | Reuse for BS/I&E in Phase 1. Extend to multi-sheet for the full report (Phase 3). |
| `apps/billing/src/lib/fiscalYear.tsx` (`useFiscalYear`) | Fiscal years list, selected year, global selection, parent-owned years inherited by illakas, persistence. | Current FY source and list for the comparative selector. |
| `apps/billing/src/lib/nepaliNumbers.ts` | `formatNepaliAmount` (Indian grouping) and Nepali digit conversion. | Basis for the annual report amount formatter (see §2.6). |
| `src/lib/permissions.ts` + `useCompanyConfiguration().can` | `reports:view` / `reports:export`; nav item `permission` gating. | Gate page, exports, nav and hub card. |
| `apps/billing/src/lib/navigation.tsx`, `src/lib/navigation.ts` | Reports section items, `centralOnly`/`permission`/`feature` filtering, persisted layout registry. | Add the nav item (and shared registry id so saved layouts pick it up). |
| `apps/billing/src/App.tsx` | Route registration, import barrel, `ErrorBoundary` wrapping, reports permission mapping. | Register the new route. |
| `apps/billing/src/lib/i18n/en.ts`, `ne-extra.ts` | UI-chrome strings. | Add keys for the page, filters, states and nav label. |
| `apps/billing/src/components/ExportFormatBar.tsx` | CSV/Excel/PDF/Print buttons with `print:hidden` and stable `data-testid`s. | Reuse via `ReportLayout`; suppress CSV for this report. |

### 1.2 Gaps and problems to solve

1. **No report shape like this exists.** All reports are hand-written pages over raw account/journal rows. There is no custom-report builder, no saved report definitions, no schedule mapping registry, and no area-matrix component. The new report's structure must come from a dedicated endpoint and a dedicated UI.
2. **No endpoint for annual statement or comparative FY columns.** `/balance-sheet` and `/profit-loss` accept `from`/`to`, and consolidated variants exist, but nothing returns the source's fixed line layout, the opening funds/closing fixed-asset schedule, or two-year columns in one payload.
3. **Records needed for areas are tenant records, not report labels.** The source's area labels ("Kobahal 1", "Lunhiti 3", "Ikha Chhen 8") do not match every seeded illaka name. Area columns must be supplied as report configuration/labels by the backend, not derived from current tenant names as the only source of truth.
4. **Signatories are not stored.** `BillingSettings` has company name/PAN/address but no president/treasurer/auditor fields. Either add optional settings fields (and migration) or omit the block in the first release.
5. **Formatting differs from the app default.** The global `fmt` uses `en-US` two-decimal grouping. The source uses Indian grouping, whole rupees with `/-`, and `-` for zero. A dedicated formatter is needed for screen and print.
6. **PDF exporter limits:** equal-width columns; last-column-only right alignment; portrait A4 only; no per-table orientation; a hardcoded Devanagari organisation string rendered with Helvetica (no Devanagari font), and no organisation override. S6/S7 have 14 columns (S.N., Particulars, Center, 10 areas, Total) and will not fit portrait A4 legibly.
7. **Excel exporter is single-sheet only.** A 7-part report wants separate sheets.
8. **No print stylesheet.** `apps/billing/src/index.css` has no `@media print` block; only scattered `print:hidden` classes. ReportLayout's chrome is not hidden for print.
9. **ReportsHub gating is module-only.** Cards cannot be marked central-only or permission-gated, so adding the card without a small component change would expose it to illaka users.
10. **ReportLayout's `pdfTitle`/`pdfSubtitle`/`pdfMeta` props are dead code.** Do not rely on them; pass export options through the existing export callback path.
11. **Fiscal-year labels** in the app (e.g. "2081-82") differ from the report's "FY 2081/082". Either the backend returns report-ready labels or a small label helper is added.
12. **No drill-down/links to the source reports** in this design. That is nice-to-have and should not delay the report.

---

## 2. Recommended architecture

### 2.1 Route, navigation and hub placement

- **Route:** `/reports/annual-financial-statement`, rendered inside the existing `ErrorBoundary`; lazy loading is not necessary for a single page.
- **Sidebar:** add an item to the **Reports** section in `apps/billing/src/lib/navigation.tsx`:
  - `id: 'annual-financial-statement'` (also add to `NAVIGATION_ITEM_IDS` and the default Reports section in `src/lib/navigation.ts`; saved company layouts re-insert unknown ids at their default position).
  - `to: '/reports/annual-financial-statement'`
  - `labelKey: 'nav.annualFinancialStatement'`, `icon: FileBarChart` (or `ScrollText`)
  - `centralOnly: true`
  - `permission: { resource: 'reports', action: 'view' }`
- **Hub:** add a card under **Business Status** titled "Annual Financial Statement" with a description such as "Balance sheet, income & expenditure and schedules for the year". Extend `ReportCard` with `centralOnly?: boolean` and filter the hub on `isCentral` (and `can('reports','view')` for this card).
- **No new hub category.** The seven `Category` values are statically typed; adding a category is unnecessary and would change the hub for all users.
- **Deep link:** navigate from the hub card and sidebar; the page itself is the canonical entry point.

### 2.2 Page anatomy

```
┌ Reports › Annual Financial Statement                        [PDF] [Excel] [Print] ┐
│ Current FY [2081/082 ▾]   Compare with [2080/081 ▾]          Central-only · Group  │
├───────────────────────────────────────────────────────────────────────────────────┤
│ Section nav:  Balance Sheet · Income & Expenditure · S1 · S3 · S5 · S6 · S7       │
│                                                                                   │
│ [Report cover — company name, PAN/address, "Financial Report for FY 2081/082"]    │
│                                                                                   │
│ 1. Balance Sheet                (as at FY end)                    Schedule 1, 3 …  │
│ 2. Income & Expenditure         (for the year)                                   │
│ 3. Schedule 1 — Funds                                                            │
│ 4. Schedule 3 — Fixed Assets + Details of Other Assets                          │
│ 5. Schedule 5 — Palistha Day Expenses                                            │
│ 6. Schedule 6 — Income (area-wise)                                               │
│ 7. Schedule 7 — Expenditure (area-wise)                                          │
│                                                                                   │
│ Signatories (Treasurer, President, Auditor)                                       │
└───────────────────────────────────────────────────────────────────────────────────┘
```

- The cover repeats the organisation and reporting period once; section headings then carry only the schedule title.
- Every section is an anchor target (`id`/`ref`), with `aria-current` for the active section. The nav is sticky on wide screens and horizontally scrollable on mobile; it is hidden in print.
- Section blocks use `break-before: page` in print (except the first) so each statement/schedule starts on a new page.
- The page title (browser tab) should be set while mounted, e.g. `Annual Financial Statement — FY 2081/082`, so "Print → Save as PDF" gets a sensible default file name.

### 2.3 Data flow

1. Page mounts → read `isCentral`, tenant scope, selected FY, user permissions.
2. Gate checks run before any request (see §4). If blocked, no fetch is made.
3. `useAnnualFinancialReport` calls the new endpoint with current FY and the selected comparative FY.
4. The response is the sole render input. Components render sections from `sections`/`schedules` arrays; labels come from the response.
5. Export handlers build `ReportPdfOptions` / workbook data from the same response and invoke the shared exporters.
6. Loading, error and empty states follow the ReportLayout/ConsolidatedStatementReport patterns. A `Retry` action calls the hook's `reload`.
7. No client-side accounting arithmetic except pure presentation helpers (e.g. summing display columns should be avoided; the server sends totals). The hook ignores stale responses via a monotonic request id.

New hook: `apps/billing/src/hooks/useAnnualFinancialReport.ts`

```ts
useAnnualFinancialReport({
  fiscalYearId: number | null
  compareFiscalYearId: number | null
  enabled: boolean
}): { data: AnnualFinancialReport | null; loading: boolean; error: string | null; reload: () => void }
```

Use the existing `api<AnnualFinancialReport>()` helper so the accounting tenant header and cache/snapshot behavior match other reports. This endpoint is network-first like other report endpoints.

### 2.4 Typed data contract

The contract lives in `src/lib/annualReport.ts` and is imported in the SPA via `@shared/annualReport`. It is intentionally **report-shaped**: labels, line order and schedule references are server-owned, so the UI never guesses account semantics.

```ts
export type AnnualReportScheduleKey = 'schedule1' | 'schedule3' | 'schedule5' | 'schedule6' | 'schedule7'
export type AnnualReportColumnKey = 'current' | 'comparative'
export type AnnualReportCellValue = string | number | null

export interface AnnualReportFiscalYear {
  id: number
  /** Report-ready: "FY 2081/082" */
  label: string
  startDate: string
  endDate: string
}

export interface AnnualReportColumn {
  key: AnnualReportColumnKey
  /** "FY 2081/082 (NPR)" */
  label: string
  fiscalYearId: number | null
}

export interface AnnualReportAmounts {
  current: number | null
  comparative: number | null
}

export type AnnualReportLineKind = 'section' | 'item' | 'subtotal' | 'total' | 'note'

/** Balance Sheet and Income & Expenditure line model. */
export interface AnnualReportLine {
  id: string
  kind: AnnualReportLineKind
  label: string
  /** 1-based serial. Numbering restarts per section. */
  serial?: number | null
  /** Printed in the Schedule column, e.g. "1", "3", "5". */
  scheduleRef?: string | null
  /** Turns the schedule reference into a jump link. */
  scheduleKey?: AnnualReportScheduleKey | null
  amounts?: AnnualReportAmounts
  /** Parenthetical note, e.g. "190 : 6000". */
  note?: string | null
  indent?: 0 | 1 | 2
}

export interface AnnualReportSection {
  id: string
  label: string
  lines: AnnualReportLine[]
}

export interface AnnualReportStatement {
  sections: AnnualReportSection[]
}

/** Simple numeric tables: Schedule 1 (funds, 2 year columns), Schedule 3 (asset summary + detail) and Schedule 5. */
export interface AnnualReportTableColumn {
  key: string
  label: string
  align?: 'left' | 'right'
}
export interface AnnualReportTableRow {
  id: string
  kind: 'section' | 'item' | 'total' | 'note'
  label: string
  serial?: number | null
  values: Record<string, AnnualReportCellValue>
  note?: string | null
}
export interface AnnualReportTable {
  columns: AnnualReportTableColumn[]
  rows: AnnualReportTableRow[]
}

/** Schedules 6 and 7: 14 columns in the source; current-year only. */
export interface AnnualReportAreaColumn {
  key: string
  label: string
  kind: 'center' | 'area'
  tenantId?: number | null
}
export interface AnnualReportAreaRow {
  id: string
  kind: 'item' | 'subtotal' | 'total' | 'grandTotal' | 'section'
  label: string
  serial?: number | null
  /** Keyed by area column key. */
  values: Record<string, number | null>
  /** Server-computed row total. */
  total: number | null
}
export interface AnnualReportAreaMatrix {
  columns: AnnualReportAreaColumn[]
  rows: AnnualReportAreaRow[]
}

export interface AnnualReportSignatory {
  role: string
  name: string
  designation?: string | null
}

export interface AnnualFinancialReport {
  version: 1
  organisation: { name: string; address?: string | null; pan?: string | null }
  currency: 'NPR'
  generatedAt: string
  fiscalYears: { current: AnnualReportFiscalYear; comparative: AnnualReportFiscalYear | null }
  columns: AnnualReportColumn[]
  balanceSheet: AnnualReportStatement
  incomeExpenditure: AnnualReportStatement
  schedules: {
    schedule1: AnnualReportTable
    schedule3: { summary: AnnualReportTable; otherAssets: AnnualReportTable }
    schedule5: AnnualReportTable
    schedule6: AnnualReportAreaMatrix
    schedule7: AnnualReportAreaMatrix
  }
  signatories: AnnualReportSignatory[]
  reconciliation: {
    balanced: boolean
    checks: Array<{ id: string; label: string; status: 'ok' | 'warning' | 'error'; detail?: string | null }>
  }
  warnings: Array<{ code: string; severity: 'info' | 'warning' | 'error'; message: string }>
}
```

Notes:

- `columns` is the source of truth for the two statement columns. If the backend cannot produce a comparative year, it returns one column and `comparative: null`; the UI hides the second column and shows a small note rather than zeros.
- Schedules 1 and 3 show two years; Schedule 5 is current-year only; Schedules 6/7 are current-year only in the source. The contract can carry different column counts per table without model changes.
- "Sections" inside tables (`Additions this Year:`, `Details of Accumulated Funds:`) are rows with `kind: 'section'`, preserving the exact order of the source document.
- `total`/`grandTotal` rows are explicit server rows, not inferred by the UI. This handles Schedule 6/7's mid-table total, extra receipts, and grand total.
- `warnings` are for data problems (e.g. no prior-year opening balances, unmatched schedule lines); they are shown in a non-blocking alert and do not substitute for reconciliation checks.

The endpoint is specified in §3.

### 2.5 Filters

Build a small report-specific `AnnualReportFilters` component rather than reusing `ReportFilterBar`:

- **Current fiscal year** — a select populated by `useFiscalYear().years`; changing it calls `selectYear` to keep the rest of the app consistent.
- **Compare with** — a second select populated from the same year list, excluding the current year; default is the fiscal year immediately before the current one (latest year whose `endDate` is before the current `startDate`); a "No comparison" option is always available.
- Changing the current FY resets the comparative to the new preceding FY.
- The fiscal year must be allowed to be closed/historical; this is a report, not a posting screen. Do not filter out non-active years.
- No `from`/`to`, month, or quarter pills. The reporting periods are the fiscal years.
- Reflect both selections in the URL (`?fy=<id>&compare=<id|none>`) so refresh, back/forward and shared links work. On load, use URL values when valid and fall back to the context selection. Changing the current FY from the URL updates the context; changing the comparative stays local.
- If the chosen current year has no data, show the standard empty state. If the comparative year has no data, the endpoint's warnings and columns decide: prefer hiding the second column with an explanatory note over rendering fake zeros.
- Show the period explicitly in the cover: "As at <FY end date>" and "For the year ended <FY end date>" (or the equivalent BS labels from the endpoint). Use the endpoint's reported FY labels.

### 2.6 Rendering rules and formatting

- **Amount formatting:** a dedicated pure helper, e.g. `formatAnnualAmount(value, { suffix?: boolean })`:
  - Indian grouping (e.g. `1,55,83,681`), zero decimals, `—` for zero, `(1,234)` for negatives;
  - optionally append `/-` in print/PDF to match the source;
  - respect the existing Nepali-digit preference where practical. The numeric values stay numeric in the contract and in Excel.
  - Do not use the global `fmt` for this report's amounts; it uses two decimals and `en-US` grouping.
- **Balance Sheet:** section label "Capital and Liabilities" and "Assets" rendered as separate grouped blocks or as one table with section rows, matching the source; columns S.N., Particulars, Schedule, current FY, comparative FY; total rows bold with a rule. Add a subtle "Balanced" badge or warning based on `reconciliation.balanced`.
- **Income & Expenditure:** grouped sections for income and expenditure; sub-result lines ("Surplus", "Provision for Income Tax", "Remaining", "Accumulated Savings b/f", "c/f") use `kind: 'total'`/`'note'` as returned; do not add arithmetic in the browser.
- **Schedule 1:** serial + particulars + current + comparative; section rows for "Additions this Year" and "Details of Accumulated Funds"; bold "Total"/"Grand Total".
- **Schedule 3:** summary table on top with a rate row (string cells), then the "Details of Other Assets" table below. Rate cells are rendered as strings exactly as returned ("5%"). Both use the same table component with server-provided columns.
- **Schedule 5:** number + particulars + one amount column; this is a simple map over `rows`.
- **Schedules 6/7:** matrix tables. S.N. and Particulars are fixed; area columns are generated from `columns`. Horizontal scroll on narrow screens, sticky first column and total column, `tabular-nums`, compact font, thin borders; section/subtotal/grand-total rows styled bold. Missing values render blank (as in the source), not `0`.
- **Schedule references:** in BS/I&E, `scheduleRef` with a `scheduleKey` renders as an anchor to that schedule. References without a schedule in this document (e.g. "2", "4") render as plain text — no dead links.
- **Notes:** line `note` values display in muted text after the label, preserving source context such as "190 : 6000".
- **Signatories:** three-column grid on wide screens, stacked on narrow; includes role, name and designation. Hidden entirely if the backend returns an empty array.
- **Reconciliation/warnings:** a small status strip near the top (or above the relevant section) when `warnings` or failed checks exist. Never silently drop a failed check.

### 2.7 Print and PDF

**Browser Print (always available):**

- Add print CSS in `apps/billing/src/index.css` (or a dedicated annual-report stylesheet import):
  - hide app chrome (ReportLayout header, sidebar, filter bar, section nav, export bar);
  - show every section, force page breaks before each section (`.annual-report-section { break-before: page; }`);
  - smaller type for matrices and `@page { size: A4 portrait; }` as a baseline; allow horizontal scrolling tables to shrink/scale in print;
  - avoid splitting small tables across pages (`break-inside: avoid`) and repeat table headers (`thead { display: table-header-group; }`).
- This is the fidelity fallback when the device font/PDF story is limited. Document it as "Print → Save as PDF" for a formal copy.

**Download PDF:**

- Build `ReportPdfOptions` from the contract through a pure adapter (testable), and call `exportReportPdf`.
- Phase 1 (BS + I&E) works with the existing exporter after adding an `org` override and column widths/alignment. For the annual statement, use the adapter's amount strings and alignment arrays so both year columns right-align nicely.
- For the full report, extend the shared PDF writer, keeping existing callers source-compatible:
  - `ReportPdfOptions.org?: string` (default to the current hardcoded org) so the header can use `organisation.name` from the endpoint;
  - `PdfReportTable.widths?: number[]` (relative weights), `align?: Array<'left' | 'right'>`, `fontSize?: number`;
  - an optional amount-format callback so numeric cells can use Indian grouping while remaining right-aligned;
  - per-table `orientation?: 'portrait' | 'landscape'` or a table-level page-orientation switch (needed for S6/S7). This is a moderate refactor of `exportReportPdf` page setup and is therefore Phase 3.
- **Devanagari caveat:** the existing PDF writer uses Helvetica. If `organisation.name` or line labels contain Devanagari, the downloaded PDF will not render them correctly. Either (a) use the Latin-script organisation name in the PDF header and keep Devanagari to the web UI, or (b) bundle a Unicode font / generate the PDF server-side. This must be decided before shipping the PDF if the organisation name is stored in Devanagari. Do not ship mojibake.
- File name convention: `annual-financial-statement-fy-2081-82.pdf` (ASCII fiscal-year label derived server-side or via a slug helper), avoiding slashes in file names.
- Do not generate the PDF from screen DOM; the adapter is the single source of truth for both PDF and screen.

**Excel:**

- Phase 1: use the existing `exportReportExcel` with the same adapter for BS + I&E (one sheet is acceptable for the first slice).
- Full report: a workbook with sheets: "Balance Sheet", "Income & Expenditure", "Schedule 1 Funds", "Schedule 3 Fixed Assets", "Schedule 5 Palistha Day", "Schedule 6 Income by Area", "Schedule 7 Expenses by Area" (Excel sheet names ≤31 chars; sanitize with the existing `sanitizeSheetName`).
- Keep amounts as numeric cells with an Indian-grouping number format; text cells stay text; bold section/total rows. Reuse the existing single-sheet writer by extracting it into a reusable `writeReportSheet(workbook, opts)` / `buildReportWorkbook(sheets)` helper; keep `exportReportExcel` as the compatibility wrapper.
- Matrix sheets get one column per area plus Total and autosized column widths.

### 2.8 Responsive layout

- Page content max-width consistent with other reports; tables scroll horizontally rather than forcing a 14-column squeeze.
- Section nav becomes a horizontally scrollable chip row on small screens; on large screens it can be sticky under the page header.
- Balance Sheet/I&E tables keep labels readable: first column `min-w` and wrap long labels; amount columns `whitespace-nowrap` and right aligned.
- For S6/S7, freeze the S.N./Particulars side by making those columns sticky on screen; allow the total column to be reachable by horizontal scroll (or keep Total sticky on the right as a later enhancement — avoid overlapping sticky columns in Phase 1).
- Print layout always includes the full width; browser Print can scale-to-fit if needed. Test print at A4 portrait for statements and landscape for matrices. Phase 3 adds landscape PDF pages rather than portrait-crammed matrices.

### 2.9 Component breakdown

| Component | Responsibility |
|---|---|
| `pages/reports/AnnualFinancialStatement.tsx` | Data hook, gating, URL/filter state, cover, export handlers, assembling sections and nav. |
| `components/annual-report/AnnualReportFilters.tsx` | Current FY and comparative FY selects; emits changes; no month/quarter controls. |
| `components/annual-report/AnnualReportSectionNav.tsx` | Anchor list for all sections, active-section highlight, scrollable; hidden in print. |
| `components/annual-report/AnnualReportCover.tsx` | Organisation header, report title, period, "Group" scope note, optional status. |
| `components/annual-report/AnnualStatementTable.tsx` | S.N. / Particulars / Schedule / current / comparative table; line kinds; schedule links; notes. |
| `components/annual-report/AnnualReportTable.tsx` | Generic value-column table for Schedules 1, 3, 5, with server-provided columns, section/total rows, notes. |
| `components/annual-report/AnnualAreaMatrix.tsx` | Dynamic area-column matrix for Schedules 6/7, sticky/styled, scrollable, totals. |
| `components/annual-report/AnnualSignatories.tsx` | Signatory grid. |
| `components/annual-report/AnnualWarnings.tsx` | Warnings/reconciliation strip. Optional; could be in the page. |
| `lib/annualReportFormat.ts` | Amount formatting (Indian grouping, zero dash, optional `/-`), FY label/file slug helpers. |
| `lib/annualReportExport.ts` | Pure adapter: contract → `ReportPdfOptions` and → workbook sheet definitions; shared by PDF and Excel. |
| `hooks/useAnnualFinancialReport.ts` | Fetch/loading/error/reload with stale-response protection. |

---

## 3. File list and implementation notes

All paths under the workspace root. "New" means add; "Change" means edit an existing file. Backend items are called out explicitly.

### 3.1 Shared contract and backend (server-owned)

| File | Action | Notes |
|---|---|---|
| `src/lib/annualReport.ts` | **New** | Types from §2.4 plus small helpers (e.g. type guard for `AnnualFinancialReport`). Imported by the SPA through `@shared/annualReport`. Keep it free of React/Payload code. |
| `src/utilities/annualFinancialReport.ts` | **New** | Computes the report for a central parent: statement line mapping, fund openings/closings, fixed-asset schedule, Palistha Day items, area matrices, prior-year comparatives, tie-outs and warnings. **This is the main backend dependency.** |
| `src/collections/JournalEntries/index.ts` | **Change** | Register `GET /annual-financial-statement` alongside the existing consolidated endpoints. Follow the existing `isBillingUser` → `isCentralUser` pattern; resolve the central parent; validate `fiscalYear` and optional `compareFiscalYear`; return the contract. Enforce `reports:view` via `assertPermission` at the resolved parent/tenant. |
| `src/globals/BillingSettings.ts` (+ migration) | **Change, Phase 2+** | Optional signatory fields (names, roles, auditor firm) or a report-specific settings group. Not required for the Phase 1 slice. |
| `apps/billing/src/lib/navigation.tsx` | **Change** | Add the nav item with `centralOnly` + `permission: { resource: 'reports', action: 'view' }` and a `labelKey`. |
| `src/lib/navigation.ts` | **Change** | Add the item id to `NAVIGATION_ITEM_IDS` and to the default Reports section. Without this the new item is silently dropped by the layout resolver. |

**Endpoint proposal**

```
GET /journal-entries/annual-financial-statement?fiscalYear=<id>&compareFiscalYear=<id>
```

- `fiscalYear` is required; `compareFiscalYear` is optional. If omitted, the response has one column and `fiscalYears.comparative: null`. The UI normally sends the preceding FY explicitly.
- Authentication/authorization:
  - 401 when not an authenticated billing user;
  - 403 when not central, when the user lacks `reports:view`, or when the resolved scope is not the central parent;
  - 400 for a missing/invalid FY id or a comparative equal to the current FY;
  - 404 for an unknown fiscal year;
  - 409 if the report engine cannot produce a valid baseline (or return 200 with warnings for recoverable gaps — prefer warnings for missing prior-year data and 409 only for structural failures).
- The scope is the central parent and its illakas; do not allow arbitrary tenant mixing. `isCentral` is role-based in the app, so a central user currently viewing an illaka must not accidentally get a branch-only "annual" report. The page will require group scope (see §4) and the endpoint resolves the parent from the central context.
- Response uses report-ready labels (`"FY 2081/082"`) and numbers (not formatted strings) for all amounts; rates may be strings. This keeps Excel numeric and lets the UI format consistently.
- No custom lookup table is required for a first slice if line mappings and area-label ordering are code/config in `annualFinancialReport.ts`. If area grouping and signatories need to be editable by non-developers later, add a settings/collection in a later phase (not part of this UI plan).
- Tests: central gate, invalid params, balanced BS tie-out, I&E surplus tie-outs, closing = opening + additions − depreciation, matrix row/column totals, comparative columns, missing prior-year data → warnings/shape, area labels preserved.

### 3.2 Frontend

| File | Action | Notes |
|---|---|---|
| `apps/billing/src/pages/reports/AnnualFinancialStatement.tsx` | **New** | Page orchestration. Use `ReportLayout` for chrome. Gate before fetch. Manage FY/compare state and URL params; build export handlers; set `document.title`; render cover, nav, all sections, signatories, warnings. |
| `apps/billing/src/pages/reports/index.ts` | **Change** | Export the new page. |
| `apps/billing/src/App.tsx` | **Change** | Import the page; add `<Route path="/reports/annual-financial-statement" element={<ErrorBoundary><AnnualFinancialStatement /></ErrorBoundary>} />` in the reports route block. Ensure the route's permission mapping treats it as `reports` if a mapping is required (the page check remains authoritative). |
| `apps/billing/src/pages/reports/ReportsHub.tsx` | **Change** | Add the Business Status card; add `centralOnly?: boolean` to the card shape; filter `centralOnly` cards on `isCentral` and check `can('reports','view')` for this report. |
| `apps/billing/src/components/ReportLayout.tsx` | **Change** | Add optional `hideChromeOnPrint`/equivalent so the page header and DataStatus can be hidden when printing; ensure print chrome does not duplicate the formal report cover. Keep all new props optional. |
| `apps/billing/src/hooks/useAnnualFinancialReport.ts` | **New** | Mirrors `useConsolidatedStatement` stale-request handling; depends on `api`. |
| `apps/billing/src/lib/annualReportFormat.ts` | **New** | Indian-grouped amount formatter, zero dash, optional suffix, fiscal-year file label. Unit-tested. |
| `apps/billing/src/lib/annualReportExport.ts` | **New** | `buildAnnualReportPdfOptions(report, perms?)` and workbook sheet definitions; one adapter for PDF + Excel. Includes schedule titles/columns, not screen state. |
| `apps/billing/src/components/annual-report/AnnualReportFilters.tsx` | **New** | FY + comparative selects; use fiscal-year context; values from URL when present. |
| `apps/billing/src/components/annual-report/AnnualReportSectionNav.tsx` | **New** | Anchor nav and active state. |
| `apps/billing/src/components/annual-report/AnnualReportCover.tsx` | **New** | Branded report header for screen and print. |
| `apps/billing/src/components/annual-report/AnnualStatementTable.tsx` | **New** | BS/I&E line renderer. |
| `apps/billing/src/components/annual-report/AnnualReportTable.tsx` | **New** | S1/S3/S5 generic table. |
| `apps/billing/src/components/annual-report/AnnualAreaMatrix.tsx` | **New** | S6/S7 matrix. |
| `apps/billing/src/components/annual-report/AnnualSignatories.tsx` | **New** | Signatory block. |
| `apps/billing/src/lib/pdf.ts` | **Change** | Backward-compatible additions: org override (Phase 1), widths/alignment/font size and amount formatter (Phase 1–2), per-table orientation (Phase 3). **No existing callers should need changes.** |
| `apps/billing/src/lib/reportExcel.ts` | **Change** | Extract reusable sheet writer; add `buildReportWorkbook`/`exportReportWorkbook` for multi-sheet; keep `exportReportExcel` behavior. Indian number format for amounts. |
| `apps/billing/src/index.css` | **Change** | Print rules for `.annual-report-*` classes; page breaks; container hiding; avoid affecting other report print output. |
| `apps/billing/src/lib/i18n/en.ts` | **Change** | Page title, section labels (if not server-provided), filter labels, states, access notices, export labels, nav label. |
| `apps/billing/src/lib/i18n/ne-extra.ts` | **Change** | Nepali equivalents for the same keys. |
| `apps/billing/src/pages/reports/ReportsHub.tsx` test | **New test** | Central card visible only for central users with reports:view; hidden for illaka. |
| `apps/billing/src/App.tsx` / nav tests | **Change/New** | Include the route and nav visibility as part of existing routing/nav tests if those exist; otherwise add focused tests. |

Backend-needed items (explicit): all report content (BS/I&E/schedules, comparative year, area matrices, opening balances, costs/depreciation, Palistha Day itemization, signatories if not hardcoded), the endpoint itself, and central/permission enforcement. If the backend is delayed, the frontend can be developed against a checked-in **test fixture** of the contract behind the hook's dependency injection/mock; do not ship a page reading local fixture data.

---

## 4. Gating, permissions and tests

### 4.1 Access rules

| Actor | Nav item | Hub card | Route/page | Endpoint |
|---|---|---|---|---|
| Central role with `reports:view` and group scope (parent or "All") | Visible | Visible | Full report | 200 |
| Central role without `reports:view` | Hidden (`permission` filter) | Hidden | Access-denied panel (no fetch) | 403 |
| Central role currently scoped to an illaka in the switcher | Visible | Visible | Gate/notice: switch to parent/"All" (no fetch) | (Page does not call; endpoint independently rejects branch-only scope) |
| Illaka-scoped role | Hidden (`centralOnly` filter) | Hidden | Central-only notice (same style as `ConsolidatedStatementReport`), no fetch | 403 |
| Unauthenticated | Hidden by app shell | n/a | Redirected by auth shell | 401 |
| Central role without `reports:export` | Visible | Visible | Report visible; PDF/Excel/Print actions hidden/disabled | 200 for data; export is client-side |

- Use `useTenant().isCentral` for the UI gate and the endpoint's central-user check for real enforcement. A client-side hidden button is not a security boundary: the data endpoint is protected, while exports happen in the browser after the data is fetched. This matches existing report-export behavior.
- **Group scope guard:** reference the group report, not the currently selected illaka. If `tenantId` is non-empty and not a parent company, render the central-only/switch notice instead of a misleading report; offer a button that calls `setTenantId('')` or selects the parent.
- Permission toggles should be read with `can('reports', 'view')` / `can('reports', 'export')` via `useCompanyConfiguration`; page checks apply before fetch and before export handlers.
- Add tests for both UI hiding and endpoint rejection. Do not rely on nav/hub hiding alone.

### 4.2 Enforcement layers

1. **Server (authoritative):** the new endpoint checks authentication, central role, parent/group scope, `reports:view`, and fiscal-year validity. It returns 403 for illaka users and central users without permission.
2. **Route/page:** no fetch until `isCentral`, `can('reports','view')`, and group scope pass; show a clear notice with the right next action.
3. **Navigation and hub:** hide the nav item and card via `centralOnly`/`permission`; this is UX only.
4. **Exports:** require `can('reports','export')` before constructing download options; the print button is also hidden when export permission is absent. (Print of an already-loaded page cannot be fully prevented; treat it as a display of content the user can already see.)

### 4.3 Vitest test plan (frontend)

Use the existing stack: Vitest + Testing Library, `renderEn`, factories from `src/test/factories.ts`, `vi.hoisted` for mock functions. Mock `../lib/tenant`, `../lib/fiscalYear`, `useCompanyConfiguration`, `../lib/api` (via the hook mock or direct fetch mock), and the shared export helpers. Build the fixture in the test from the real contract types so TypeScript enforces the shape.

Do not mock the formatting helpers or the export adapter; those are pure and should be tested for real.

| Test file | Cases |
|---|---|
| `apps/billing/src/lib/annualReportFormat.test.ts` | Indian grouping for 4–9 digit amounts; zero → dash; negative formatting; `/-` suffix option; fiscal-year label/slug; no locale-dependent output. |
| `apps/billing/src/lib/annualReportExport.test.ts` | Adapter builds tables in the right order with correct columns; both year columns and one-year schedules; S6/S7 widths/alignment; labels vs numeric cells; Excel sheet names sanitized; file names; no mutation of the input. |
| `apps/billing/src/hooks/useAnnualFinancialReport.test.tsx` | Calls the correct URL/params; ignores stale responses when the FY changes (monotonic id); reload; disabled hook makes no call; error propagation. |
| `apps/billing/src/pages/reports/AnnualFinancialStatement.test.tsx` | Loading/error/empty states; renders cover + both statements with current and comparative amounts and the correct row order; hides the comparative column when absent; schedule link navigation; all sections rendered regardless of anchor; warnings shown; signatories conditional; export handlers call the correct helpers and are absent without `reports:export`; `document.title` set. |
| `apps/billing/src/pages/reports/AnnualFinancialStatement.gating.test.tsx` (or same file) | Illaka user sees the central-only notice and the data hook is never enabled; central user without `reports:view` gets denied/no fetch; central user in an illaka context gets the scope notice; group-scope user loads. |
| `apps/billing/src/components/annual-report/AnnualAreaMatrix.test.tsx` | Dynamic 12+ area columns render; blank vs zero; mid-table totals and grand total; totals from server (no recomputation); sticky/scroll classes and accessible header mapping. |
| `apps/billing/src/components/annual-report/AnnualReportFilters.test.tsx` | Defaults to current FY and preceding FY; changing current resets compare; "No comparison"; list excludes current; calls back with IDs; URL values initialize selection. |
| `apps/billing/src/components/ReportLayout.test.tsx` (extend) | Backward compatibility of existing props; new `hideChromeOnPrint` adds print-hidden classes only when set. |
| `apps/billing/src/pages/reports/ReportsHub.test.tsx` (extend) | Annual card visible for central with reports:view; hidden for illaka and for users without reports:view. |
| Navigation tests | `annual-financial-statement` appears for central+reports:view and disappears when either condition fails; the shared layout resolver accepts the new id. |

Suggested setup details:

- Mock the data hook itself for page tests to keep them focused on rendering/gating, and test the hook separately. Ensure `enabled` is asserted false when gated.
- Since the page uses `useSearchParams`/router hooks, wrap in the same router test helpers used by MCP/report tests (or `MemoryRouter`). Check existing tests for the exact wrapper.
- Prefer accessible queries (`getByRole('table')`, `getByRole('columnheader', { name: ... })`, `getByRole('link', { name: /Schedule 1/ })`) so the test also guards semantics.
- Test print output structurally: all section headings and their tables exist in the DOM at once, and chrome/nav carry the print-hidden class. Do not attempt pixel assertions.
- Keep a small screen-reader check: table `caption`, `scope` on headers, anchors have discernible names.

Backend (Jest + `ts-jest`, following `src/utilities/consolidated-statements.integration.test.ts`):

- central role gets 200 with the contract; illaka role gets 403; unauthenticated 401;
- missing/invalid FY 400, unknown FY 404, compare = current 400;
- opening + additions tie to closing; BS assets = liabilities + funds; I&E totals and surplus chain; S3 closing = opening + additions − depreciation; S6/S7 column and grand totals; area labels and order; zero/blank semantics;
- prior-year unavailable returns warnings and one column, not a 500;
- schedule 1 row labels stay stable and include all fund groups; Palistha Day items map to the right accounts.
- Add a small fixture-based unit test for the line mapping if it is kept separate from the heavy DB integration tests.

### 4.4 Manual verification (after build)

- On `https://sysyah.local` as a central user: open the report, switch FY and compare year, verify data changes and the URL updates; reload keeps selection.
- As an illaka user: confirm the sidebar item and hub card are absent; visiting the URL shows the gate and no network request.
- Print preview: all sections present, chrome hidden, page breaks correct, no clipped matrices.
- Download PDF and Excel; reopen and compare totals to the source document and the screen. Check Devanagari header rendering.
- Close the open tab / go offline after load where the snapshot is available; check the report degrades gracefully with the existing `DataStatus`.

---

## 5. Phased delivery

### Phase 0 — Contract and endpoint (backend prerequisite)

- Finalize `AnnualFinancialReport` types in `src/lib/annualReport.ts`.
- Implement the central-only endpoint and engine for **Balance Sheet and Income & Expenditure** first (including comparative FY, warnings shape, and labels). Schedule keys may be present with empty/minimal tables until later phases.
- Integration tests for auth, params and the two statements. Freeze a JSON fixture the frontend can use.
- **Blocker if not available:** the real page cannot ship with meaningful data. The frontend can proceed against the fixture/mocks in parallel, but no UI PR should merge with fixture-only data in production code.

### Phase 1 — Minimal first slice (UI)

Scope:

- Sidebar item + hub card with central-only and `reports:view` gating.
- Page route, central/group-scope/permission gate, ReportLayout chrome.
- FY + comparative FY filters (default preceding FY, "No comparison"), loading/error/empty/retry.
- Cover header, Balance Sheet and Income & Expenditure with both year columns, schedule reference labels (non-link or link only when today's targets exist), signatory block if data is provided, warnings strip.
- In-page nav for BS and I&E; all content printed.
- Print CSS; PDF export (portrait, shared exporter + minor extensions); Excel export (single sheet).
- i18n keys; formatting utilities.
- Tests from §4.3 relevant to the slice.

Acceptance criteria:

1. A central user can open the page and see BS and I&E for the current and previous fiscal year, with totals that match the backend fixture and, when available, the source report.
2. Changing the current FY changes the report and resets the comparative to the previous year; changing the comparative updates only that column; "No comparison" hides it.
3. The sidebar item and hub card are invisible to illaka users and users without `reports:view`; direct URL access shows a clear notice and makes no fetch.
4. PDF, Excel and browser Print contain the same lines and totals as the screen, with sensible file names and no Devanagari mojibake. (If the org name is Devanagari and the font decision is unresolved, the PDF requirement stays open; see §6.)
5. Unit and component tests pass; no regressions in existing report tests; route and nav gating are covered.
6. No client-side recomputation of accounting totals; the response is the single source of truth.

Explicitly out of scope for the slice: Schedules 1/3/5/6/7, signatory settings editing, reconciliation panel, multi-sheet Excel, landscape PDF, CSV, drill-downs, saved report configuration.

### Phase 2 — Schedules 1, 3 and 5; signatories

- Add server sections and UI components for Schedule 1 (funds), Schedule 3 (fixed assets + other-asset detail) and Schedule 5 (Palistha Day).
- PDF/Excel: add these tables to the adapter; Excel can remain single-sheet until Phase 3 (or split here if the writer work is pulled forward).
- Add annual report texts to the export; test S3 rate rows and mid-table totals.
- Signatory source: add optional BillingSettings fields or a small report settings block; migration; render/hide based on response. Remove hardcoded names.
- Add "Schedule" links from BS/I&E lines (S1, S3, S5; S6/S7 when live).

### Phase 3 — Area matrices (Schedules 6/7) and export hardening

- Endpoint returns area columns (center + illakas) with stable order/labels, row data, sub-totals and grand totals.
- Matrix component: 14 columns, horizontal scroll, sticky labels, print behavior; verify with long area names.
- Excel multi-sheet workbook; per-area columns; formatting.
- PDF: add landscape pages for S6/S7 and custom column widths; verify legibility at A4 landscape; fallback to browser print if the matrix PDF is not acceptable.
- Tests for totals/tie-outs, dynamic columns, Excel sheets, PDF options.
- Add group-scope wording ("Includes Center and all illakas") and, if needed, a period/watermark.

### Phase 4 — Hardening and polish

- Reconciliation panel from `reconciliation.checks`; warnings for missing prior-year data; empty states per schedule.
- Accessibility audit (keyboard anchors, table semantics, contrast), performance for large matrices.
- i18n review (English + Nepali chrome); verify the Nepali digit preference.
- Manual UAT against the source document with the finance team; fix label/ordering mismatches.
- Decide the production PDF path (bundled Unicode font or server render) and implement if needed.
- Optional: links to source reports (e.g. Fixed Asset Summary) for audit drill-down; print date/user footer if required.

### Future (not planned here)

- A generic report-template configuration UI. If the organisation wants to vary lines/schedules without code, that is a separate product decision; the current contract is the right boundary to build it against.

---

## 6. Risks, blockers and open questions

### Blockers / high risks

1. **Endpoint and line mapping are the critical path.** The report needs backend-known mappings from accounts/funds to the source's exact labels, opening figures and schedule rows. Without that, the UI can only show a fixture. This is the main dependency on task-1/backend work.
2. **Prior-year data availability.** Comparatives require booked prior-year data/opening balances. If only FY 2081/82 was seeded with clean openings, FY 2080/81 comparisons may be incomplete. The contract must express "no comparative" and warnings rather than fabricating zeros. Confirm with the data-auditor's findings before promising both columns in every environment.
3. **Area labels/order differ from current tenant names** in the source vs. seeded tenants. The engine must map report areas (source order, including "Center" and label numbering) to illakas and return explicit labels. Do not rely on tenant display names or ordering. This needs a confirmed mapping.
4. **Schedule 6/7 granularity.** The source splits income/expenditure across 10 areas plus center, and also includes non-income receipts and grand totals. Some of these splits may require account-to-area allocations or manual schedule data not present in the ledger. The backend must confirm feasibility; the UI cannot derive them.
5. **PDF Devanagari.** As noted in §2.7. The existing org header already has this problem; do not expand it silently. Decide on Latin header text or a Unicode font/server-generated PDF before the PDF acceptance criterion can be met.
6. **Signatories.** Names are not stored today; the report's signatory block cannot be final until settings or configuration exist.
7. **Permission/Settings availability.** Verify that central roles actually have `reports:view` and `reports:export` in the default role set. If not, either grant them as part of the rollout or adjust the default gating; otherwise the feature will be invisible to intended users.
8. **No schedule 2 / 4 content.** The source references Schedules 2 and 4 but does not include them. Render those references as plain text (not links) unless the organization supplies those schedules.

### Open questions for the Lead/owners

1. Should the annual report be available only for the whole central group (center + all illakas), or also per illaka? Current recommendation: group only, with explicit scope gating. The source is a group report.
2. Are prior-year comparatives required for Schedules 6/7? The source shows current-year only; the plan keeps matrices current-only. If the client expects two-year area matrices, the contract needs a matrix-per-year shape and the workload grows.
3. Who owns the exact area-label mapping and order, and should it be editable? Phase 1 can hardcode the mapping in code; a settings-backed mapping is a later enhancement.
4. Are signatories fixed for all years or editable per report/year? Recommendation: settings-level defaults, optionally overridden per report later.
5. Is a custom permission resource needed for annual statements, or is `reports:view` sufficient? Recommendation: reuse `reports:view` now; splitting later is a permission-registry change.
6. Should the PDF use Latin-script labels/name and the web UI show Devanagari, or must the PDF render Devanagari? This determines whether we need a bundled font/server-side PDF in Phase 1 or can defer it.
