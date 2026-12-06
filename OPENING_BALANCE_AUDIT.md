# Opening Balance Reconciliation Audit — syasyah-samaj

Scope: opening-balances collection, gl-accounts.openingBalance field, fiscal-year close carry-forward,
account balances endpoint, journal posting engine. Read-only audit — no code changed.

Files read:
- src/collections/OpeningBalances/index.ts (269 lines)
- src/collections/Accounts/index.ts (346 lines)
- src/collections/JournalEntries/index.ts (1080 lines)
- src/collections/FiscalYears/index.ts (401 lines)
- src/collections/Parties/index.ts (137 lines)
- src/utilities/journalSums.ts (38 lines)
- src/utilities/journalValidation.ts (62 lines)
- billing-seed.mjs (516 lines)
- test-apis.sh (304 lines)

## Finding 1 — Opening balances are never posted to the journal (Critical)

Issue: No opening journal entry is ever created for either opening-balance store
(`gl-accounts.openingBalance` per-account field or the `opening-balances` collection per-FY/per-account
records). `src/collections/JournalEntries/index.ts` contains zero references to "opening". The posting
engine, trial balance, ledger, P&L and balance-sheet endpoints all sum posted journal lines only.

Affected module:
- src/collections/JournalEntries/index.ts — trial-balance endpoint (line 70), ledger (line 143),
  profit-loss (line 242), balance-sheet (line 331); every report path calls `sumPostedByAccount` and
  nothing else.
- src/utilities/journalSums.ts (lines 9-37) — sums posted lines only; no opening-balance input.
- src/collections/Accounts/index.ts (lines 126-131) — /balances endpoint adds `a.openingBalance`
  arithmetically to posted sums: endpoint-local fiction with no matching journal entry.

Root cause: Opening balances exist only as data (a number field and a collection). No hook or endpoint
materializes them as posted journal-entry lines, so they never appear in double-entry movement.

Severity: Critical.

Proposed correction: Post an opening-balance journal entry (debit/credit lines signed by account type,
balanced to zero net) when opening balances are saved for a fiscal year, keyed to that FY with a
distinct reference (e.g. referenceDoc/marker "opening-balance"), and exclude it from void/reopen logic.
Then make trial balance / balance sheet / ledger include opening entries via the same sum path.

## Finding 2 — Two opening-balance stores never reconcile (High)

Issue: Two independent sources of opening balances exist, and they are never reconciled:
(a) `gl-accounts.openingBalance` — one number per account (Accounts/index.ts lines 306-312, seeded to
0 at line 236), described as the "point-in-time COA default" in OpeningBalances/index.ts lines 20-22;
(b) `opening-balances` collection — per fiscal year, per tenant, per account (OpeningBalances/index.ts
lines 236-265), written by the wizard (save-wizard) and by fiscal-year close (FiscalYears/index.ts
lines 277-291).

The /api/gl-accounts/balances endpoint (Accounts/index.ts lines 104-149, computation at lines 126-131)
uses only source (a). Source (b) is written by FY close but never read by /balances, trial balance,
balance sheet, or any report. After a fiscal-year close, the successor year's opening position lives
only in the opening-balances collection and is invisible to every balance report.

Affected module:
- src/collections/Accounts/index.ts lines 126-131 (balances computation ignores opening-balances
  collection)
- src/collections/FiscalYears/index.ts lines 252-266, 277-291 (close writes source (b) only)

Root cause: The balances endpoint was implemented against the legacy per-account field; the
FY-scoped opening-balances collection was added later with no read path wired into the reporting
endpoints.

Severity: High.

Proposed correction: Make /api/gl-accounts/balances (and trial balance / balance sheet) read the
opening-balances collection for the active fiscal year (falling back to gl-accounts.openingBalance
when no FY record exists), clearly documenting precedence so the two stores cannot diverge
unnoticed. Alternatively retire one store.

## Finding 3 — Sign convention for `opening-balances.amount` is inconsistent across three code paths (High)

Issue: The same `amount` column is interpreted with three different sign conventions:
- OpeningBalances/index.ts doc comment (lines 24-26): "assets/expenses carry debit-positive values,
  liabilities/equity/income credit-positive" — sign is tied to account normal balance.
- save-wizard validation (lines 103-116): `b.amount > 0` → debit bucket; `b.amount < 0` → credit
  bucket — sign is directional for every account type.
- FiscalYears close carry-forward (lines 282-287): comment says "universal convention:
  liability/equity credit balances are negative" — directional, opposite of the doc comment for
  credit-normal accounts.

A correctly balanced opening set per the doc comment (e.g. liability credit entered as a positive
number) fails save-wizard validation because positive amounts are classified as debits. Records
written by FY close (credit balances negative) would be re-interpreted by the wizard UI under the
doc's convention.

Affected module:
- src/collections/OpeningBalances/index.ts lines 24-26 (doc), 103-116 (save-wizard validation),
  218-225 (validate endpoint)
- src/collections/FiscalYears/index.ts lines 282-287 (close carry)

Root cause: The collection's documented convention was never aligned with the validation and
carry-forward code.

Severity: High.

Proposed correction: Adopt one convention — directional (positive = debit, negative = credit,
independent of account type) matches both save-wizard validation and FY close — update the doc
comment (lines 24-26) and ensure the SPA wizard displays/stores accordingly.

## Finding 4 — No closed-fiscal-year guard at collection level for opening-balances (Medium)

Issue: src/collections/OpeningBalances/index.ts hooks are only `beforeValidate: [assignTenant]`
(line 267-268). There is no `beforeChange` hook blocking create/update/delete of opening-balance
records for a closed fiscal year. The save-wizard endpoint checks `fy.status === 'closed'` (lines
128-130) and FiscalYears close checks its own status (line 215), but direct Payload writes and the
admin UI bypass both. Opening balances for a closed year can be altered or deleted silently, breaking
the reconciliation between closed years and carried-forward balances.

Affected module:
- src/collections/OpeningBalances/index.ts lines 266-268 (hooks)
- Related: src/collections/FiscalYears/index.ts lines 294-312 (close replaces successor-year records
  with no guard on the successor's status)

Root cause: Access control is endpoint-scoped; Payload collection hooks carry no period-lock rule.

Severity: Medium.

Proposed correction: Add a `beforeChange`/`beforeValidate` hook on opening-balances that rejects
writes when the linked fiscal year is closed (fetch fiscal-years by id, check status), with an
overrideAccess escape hatch only for the FY close endpoint itself.

## Finding 5 — Fiscal-year close carries forward without validating balance equality (Medium)

Issue: FiscalYears close endpoint (lines 199-342) computes year-end balances per account
(lines 277-291: `opening + debit - credit`) and writes them to the successor year's opening-balances
records without verifying (a) the current year's opening balances are balanced (debits == credits),
or (b) the year-end trial balance balances. An unbalanced opening position or unbalanced year is
carried forward silently. Income/expense accounts are correctly closed to zero (line 280).

Affected module:
- src/collections/FiscalYears/index.ts lines 248-291 (close computation)
- src/collections/OpeningBalances/index.ts lines 103-116 (balance check exists in save-wizard but is
  never invoked by close)

Root cause: Close assumes the caller pre-validated; no invariant check inside the close endpoint.

Severity: Medium.

Proposed correction: In the close endpoint, before writing carry-forward records, compute total debit
vs credit of the current year's opening-balances (and posted movements) and abort with a 400 if
|debit - credit| > 0.01, requiring the opening position to be balanced first.

## Finding 6 — save-wizard validates weakly; all-zero submission saves nothing (Low)

Issue: save-wizard (lines 93-100) requires fiscalYear, tenant, and a balances array, but never checks
that the listed accounts exist, are active, or belong to the tenant, nor that fiscalYear belongs to
the tenant. Zero amounts are skipped silently (lines 160-163), so a submission of all zeroes reports
`saved: 0` and persists nothing — test-apis.sh line 270 does exactly this (`"amount": 0`), so the
test suite never exercises a real non-zero opening-balance flow. Line 273 closes the FY with `|| true`,
masking close failures.

Affected module:
- src/collections/OpeningBalances/index.ts lines 93-175 (save-wizard)
- test-apis.sh lines 267-273 (opening-balance test)

Root cause: Validation limited to structural requirements; no referential or tenant scoping checks.

Severity: Low.

Proposed correction: Validate each balance account exists, is active, and matches the tenant; reject
or warn when all balances are zero; remove `|| true` from the close call in test-apis.sh and assert
the successor-year opening-balances were written.

## Observation — sumPostedByAccount hard-capped at 1000 entries (Low)

`src/utilities/journalSums.ts` line 18 uses `limit: 1000` with no pagination. Trial balance, balances,
ledger, P&L and balance-sheet silently understate once a tenant has more than 1000 posted journal
entries. Tangential to opening balances but affects every report that should reflect the opening
position.

## Summary

- Core defect: opening balances are never posted as journal entries — trial balance, balance sheet,
  P&L and ledger exclude them entirely (Finding 1).
- Secondary defect: /balances uses gl-accounts.openingBalance while FY close writes to the
  opening-balances collection; the two stores diverge and never reconcile (Finding 2).
- Sign convention for opening-balances.amount conflicts between doc, save-wizard validation, and
  FY close (Finding 3).
- No collection-level closed-year protection (Finding 4); close carries forward unbalanced positions
  (Finding 5); save-wizard lacks referential checks and the test seeds amount 0 (Finding 6).

No code was modified. Report file: OPENING_BALANCE_AUDIT.md at repo root.

## Resolution — all phases implemented and verified (2026-12-04)

The six findings and the pagination observation above were fixed end-to-end in the working tree.
No Phase 5.2.x / 5.3.x calculation, statement classification, closing role or journal/OB/history
row was removed or weakened; the two opening-balance stores were reconciled, not replaced.

### Phase 1 — Post opening balances into the journal (Finding 1)
- New shared helper `src/utilities/openingPositions.ts` (`summarizeOpeningPositions`,
  `resolveOpeningAmounts`, `toAccountingLocalISO`) is now the single provenance resolver:
  posted-linked OB rows are represented by their journal entry (never double counted),
  approved/posted unposted rows are added once, draft/reversed/rejected rows are ignored, and the
  legacy `gl-accounts.openingBalance` fallback applies only when the tenant+FY has zero OB rows.
- `opening-balances` gained the full workflow: `/save-wizard`, `/approve`, `/reject`, `/post`,
  `/reverse`, `/validate`, `/for-year`. `/post` creates a posted journal entry
  (`isOpenBalanceEntry: true`) in a DB transaction with rollback on failure; `/reverse` writes a
  mirrored reversal entry and marks the originals reversed.
- Trial balance, ledger, P&L, balance sheet, consolidated statements and `/gl-accounts/balances`
  now all read the same provenance-aware sums, so opening positions appear in double-entry
  movement and agree across reports.

### Phase 2 — Reconcile the two stores (Finding 2)
- `/api/gl-accounts/balances` is provenance-aware: it resolves amounts from the `opening-balances`
  collection first (with the closed-year-aware link resolution above) and only falls back to
  `gl-accounts.openingBalance` for a tenant+FY that has no OB rows at all. FY close carry-forward
  and the balances endpoint now agree by construction.

### Phase 3 — Sign convention (Finding 3)
- The directional convention is enforced everywhere: **`amount = debit − credit`, positive = debit,
  negative = credit**. The API, save-wizard validation, close carry-forward and reports share
  `summarizeOpeningPositions`; FY dates are persisted at UTC midnight and serialized with
  `toAccountingLocalISO` (+05:45), so period boundaries are identical across stores.

### Phase 4 — Closed-fiscal-year protection (Finding 4)
- Collection-level `beforeChange`/`beforeDelete` guards now reject writes/deletes on opening
  balances belonging to a closed FY, and `JournalEntries` blocks posting/unposting into a closed or
  frozen period. Trusted system paths carry explicit context (`{ systemOpeningWrite: true }`,
  `{ openingWorkflow: true }`) so close/reverse/cleanup flows are not blocked; direct CRUD gets a
  400 with an actionable message. Existing posted history is never mutated by these guards.

### Phase 5 — Close validates before carrying forward (Finding 5)
- `POST /fiscal-years/:id/close` resolves the successor by BS year, computes the opening position
  provenance-aware, and **aborts with 400 when the carried positions do not net to zero** (the error
  names the year and the difference). When balanced it replaces the successor year's draft/approved
  rows only (previously generated rows are safe to rewrite), refuses to delete a posted successor
  batch, and writes exactly the `carriedForward` count it reports. Decision on party opening
  balances (deferred item resolved): a party's opening balance remains a **subledger memo**;
  the GL control account (receivable/payable + `account_mappings` + `parties.*Account` links) stays
  canonical. `/validate` reports party-reconciliation warnings instead of auto-posting a second
  store, so no duplicate control rows are created.

### Phase 6 — save-wizard validation + regression gate (Finding 6, pagination obs.)
- `/save-wizard` now validates account existence/active/tenant ownership and fiscal-year
  ownership, rejects income/expense accounts, returns a duplicate-draft 409 unless
  `confirmReplace` is set, and returns `{ message, saved, skipped, cleared, clearedCount, ids,
  status }` so the wizard can persist exact row ids.
- `src/utilities/journalSums.ts` paginates in 1000-row pages, so trial balance / balances / ledger /
  P&L / balance sheet no longer understate past 1000 posted entries.
- `test-apis.sh` was upgraded and hardened: it seeds a real balanced `2000 / −2000` opening batch
  (assets vs liabilities), asserts validate → approve → post → reverse → close carry-forward,
  asserts closed-FY direct PATCH returns 400, patches/restores `billingSettings.accruedPayableAccount`
  around the expense-claim approval flow, and cleans up deterministically (bulk tenant wipe before
  master deletes). Cleaned-Up via the `/data-ops/cleanup` trusted context so posted documents and
  opening balances cannot block a tenant reset.
- New regression tests: `src/utilities/openingPositions.test.ts` (19), extended
  `src/utilities/accountingValidation.test.ts` (+27), `opening-balances.invariants.integration.test.ts`
  (8), `fiscal-close-opening-balances.integration.test.ts` (5), plus billing
  `SetupOpeningBalances` (14), `AccountsTable.emptyState` (6), `SetupBoard`, `coaInUse`,
  `syncEngine` suites.

### Verification (2026-12-04)
- `test-apis.sh` with `TENANT_ID=10` against `https://sysyah.local`: **RESULT: ALL PASS**
  (auth, settings, masters CRUD, documents post, reports, fiscal close + carry, opening-balance
  workflow, expense claims, bank reconciliation).
- Billing `pnpm test`: **94/94 files, 886/886 tests pass**, global coverage gate now **PASSES**
  (`src/components/**` branches 43.07% ≥ 40%) — thresholds unchanged/not weakened; the gap was closed
  with real component tests (PrintVoucher, ConsolidatedStatementReport, AccountsTable, modals, etc.).
- Billing `tsc --noEmit`: clean (0 errors).
- Server unit + opening-balance/fiscal-close integration suites: see task-9 completion notes.
  The pre-existing `JournalEntries/fiscal-year-persistence.test.ts` report-period failure was fixed
  by using the exact persisted fiscal-year bounds in `resolveReportPeriod()` (33/33 pass).

Durable duplicate-carry cleanup note (RESOLVED): `src/collections/ClosingBatches/index.ts` no longer
hand-rolls the carry block — `computeBranchYearEnd()` now routes opening positions through
`summarizeOpeningPositions` and builds a directional `openingByAccount` map used by both
`expectedCarryForward()` and the universal balance, so posted-OB rows linked to posted JEs are counted
exactly once and the close paths cannot drift.

### Live smoke (agent-browser, https://sysyah.local, 2026-12-04)
- Signed in as `demo@syasyahsamaj.com` (super-admin), selected Illaka 8 (SYAS-08).
- `/app/opening-balances`: initially rendered "No accounts to set balances for." even though 173
  accounts exist for the tenant. Root cause found in `apps/billing/src/lib/fiscalYear.tsx`: the
  stored/active-year selection had no final fallback, so a tenant whose fiscal years are all merely
  `open` (none flagged `isActive`/status `active`) resolved `selectedYear` to `null` and every
  year-required page fell into its empty state. Fixed by falling back to the newest year
  (`list[0]`); page now shows the fiscal-year picker and 95 balance-sheet accounts with Draft rows.
- `/app/setup`: Setup Board renders To Do (Items, Opening Balances) / Done (profile, groups, COA,
  fiscal year, tax types, parties, …) correctly under the "Sub-companies" wording.
- Targeted billing Vitest for the touched FY/OB components: 4 files / 39 tests pass.
