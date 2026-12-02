# 09 — Reporting Field Dependencies and Field Authority Matrix

Status: read-only audit artifact (Phase 5.3 COA architecture audit)
Scope: which `gl-accounts`/`coa-template-accounts` fields are authoritative for which
calculation, which are display-only, which are validation-only, and which are legacy or
unenforced. Every claim below was checked against source; DB claims are SELECT-only against
the dev database.

Companions: `04-problem-risk-register.md`, `08-regression-protection-plan.md`.

---

## 1. Why this matters

There are **three independent reporting reads** over the same chart, and they do not consume
the same fields:

| Read path | Entry point | Field that decides statement placement | Field that decides sign |
|---|---|---|---|
| Legacy single-entity TB | `GET /api/journal-entries/trial-balance` (`src/collections/JournalEntries/index.ts:97-165`) | `type` (sort/bucket only) | `debit - credit` (raw) |
| Legacy single-entity P&L / BS | `GET /api/journal-entries/profit-loss` (`:383-484`), `/balance-sheet` (`:485-679`) | `type` | **`normalBalance`** (`:430`, `:442`, `:617-650`) |
| Consolidated TB (5.2.x) | `src/utilities/consolidatedTrialBalance.ts:28` | mapping + template validity | debit/credit sums |
| Consolidated BS/P&L (5.3.2) | `src/utilities/consolidatedFinancialStatements.ts:1130/1200` | **`statementSection`** (template and account) | **`SECTION_META[section].normalBalance`** (`:201`, `:975`) |

Consequence: `statementSection` is authoritative for the consolidated statements, while
`normalBalance` is authoritative for the legacy endpoints that the live UI still calls
(`apps/billing/src/pages/reports/ProfitLoss.tsx:36`, `BalanceSheet.tsx:50`,
`Dashboard.tsx:258`). A chart with a wrong `normalBalance` produces **correct consolidated
statements and inverted legacy statements** — this is the exact failure observed in tenants
10 and 11 (see 04, COA-011).

---

## 2. Field authority matrix

Legend: **AUTH** = authoritative for a calculation; **DISP** = display/grouping only;
**VAL** = validation only; **LEGACY** = legacy/redundant; **SAFE-UI** = safely editable from
the UI even after postings; **PROTECTED** = must be frozen once transactions exist.

| Field | Authority | Primary consumers (file:line) | Change policy |
|---|---|---|---|
| `tenant` | **AUTH** (isolation/scope) | `src/access/tenantScoped.ts:58-76` (`resolveScopedTenant`, `scopedRead`); `src/utilities/tenantScope.ts` (`assignTenant`); `assertAccountsBelongToTenant` `src/utilities/tenantIntegrity.ts:33`; consolidated scope `consolidatedTrialBalance.ts:29-43` | PROTECTED (cannot move tenant; `assignTenant` rejects on update). |
| `code` | AUTH (identity, dedupe, mapping display) | duplicate check `src/collections/Accounts/index.ts:66-78`; DB unique `tenant_code_idx`; template/financial seeding keys | PROTECTED (`accountIntegrity.ts:58-68`). |
| `name` | DISP | report labels; classification name heuristics `src/utilities/statementClassification.ts:62-82` reads name at classify time | SAFE-UI (descriptive), except contra-name classification depends on it (re-run backfill). |
| `type` | **AUTH** (classification fallback, bucket, closing lines, mapping compat, opening-balance signing) | `accountingValidation.ts:121-134` (required/valid), `:459-468` `isCompatibleChildType`, `:186-192` ACCT-008 derives default from type; `statementClassification.ts` precedence fallback (type → section); `consolidatedFinancialStatements.ts:679-700` `classifyForReport`; mapping `typeOk` `accountMappingValidation.ts:28`; TB mapping validity `consolidatedTrialBalance.ts:211`; closing lines `src/collections/ClosingBatches/index.ts:355-360`; legacy buckets `JournalEntries/index.ts:422-450`, `:610-650`; opening-balance sign by type (`src/collections/OpeningBalances/index.ts` doc + `validateOpeningBatch`) | PROTECTED. Changing it re-buckets reports even when no ledger amount changes. |
| `statementSection` | **AUTH** for consolidated statement placement and sign | `consolidatedFinancialStatements.ts:763-768` (template section wins over template name/type), `:797-800` (own-row explicit section), `:815-825` (fallback classify), `:975`/`:1030-1031` (`SECTION_META` drives normalBalance/contra/label), `:1143`/`:1210` statement filters, `:1149-1153` P&L math, `:1217`/`:1260` BS math + `reconciled`; `accountMappingValidation.ts:35-42` `sectionOk`/`contraOk`; `closingReadiness.ts:238-250` section-vs-closing-role; `src/collections/Accounts/index.ts:1143-1148` consistency vs `financialStatement`; templates `src/collections/CoaTemplateAccounts/index.ts:98-121` | **Not protected** today (`accountIntegrity.ts:58-68` omits it). Classification changes presentation and mapping activation, not ledger amounts — recommend *editable with warning + audit trail*, protected once the account is a closing account with a posted closing entry (see 04 COA-011, 08 §3.3). |
| `financialStatement` | **VAL / legacy** | `accountMappingValidation.ts:29` `fsOk`; `consolidatedTrialBalance.ts:211`; `validateSectionForStatement` `src/utilities/statementSections.ts:263-284`; classification consistency `statementClassification.ts:264-290`; **never** used to place a row in consolidated statements (placement comes from section) | Protected by `accountIntegrity.ts:58` but semantically redundant where section is set. Null tolerated by both validators (`fsOk` null-tolerant, `validateSectionForStatement` early-returns). 520/627 rows null (see 04 COA-013). |
| `normalBalance` | **AUTH for legacy endpoints only; legacy/redundant for consolidated** | legacy sign `src/collections/JournalEntries/index.ts:430`, `:442`, `:617-650` (P&L, BS, Dashboard all use `/profit-loss` + `/balance-sheet`); WARNING-only validation `accountingValidation.ts:186-192` ACCT-008; mapping `nbOk` `accountMappingValidation.ts:32` is **not** in `isMappingActivatable` (`:67-78`); consolidated statements ignore it and use `SECTION_META` (`:201`, `:975`) | PROTECTED (`accountIntegrity.ts:58-68`), but seed data already violates it (62 conflicts each in tenants 10 and 11). Correcting it changes live legacy reports — requires a data fix + report regression, not a UI edit. |
| `closingRole` | **AUTH** for year-end closing | `src/collections/ClosingBatches/index.ts:313-340` (per-branch `retained_earnings`/`accumulated_fund`, throws when missing); `closingReadiness.ts:124`, `:168-172`, `:192-271`, `:450-473`; expected section `src/utilities/statementSections.ts:250-256`; classification `statementClassification.ts:231-240`, `:320-328` | Not protected. Recommend protected **once a closing entry is posted** for the account; before that it is configuration. Currently `'none'` on all 627 rows (04 COA-001). |
| `postingAllowed` | **VAL** for mappings/opening balances; **not enforced at posting** | `accountMappingValidation.ts:33` `postingOk` (part of activatable); `src/collections/OpeningBalances/index.ts:130` and `accountingValidation.ts:342` (non-posting account cannot receive opening balance), `:440`; **no** check in `journalValidation.ts` (65 lines: balance/non-negative/one-side only) nor in `src/collections/JournalEntries/index.ts` posting path nor `src/collections/Documents/index.ts` | PROTECTED by update guard; posting gate missing (04 COA-002). |
| `controlAccount` | **LEGACY / unenforced** | Field defined `src/collections/Accounts/index.ts:1045`; only other src reference is the protected-field list `accountIntegrity.ts:67`. No consumer in posting, reports, mappings, or closing. | Effectively decorative; protecting it is harmless but it should not be presented as an enforcement control. |
| `allowManualPosting` | **LEGACY / unenforced** | Field defined `src/collections/Accounts/index.ts:948`; zero consumers in `src/` outside the field definition (`grep` confirms only generated schema). | Decorative. Either implement or remove/stop documenting. |
| `active` / `status` | **VAL for system accounts only; not enforced at posting/reporting** | `accountIntegrity.ts:284-290` blocks deactivating a system account; `status` column is used by `active` semantics in UI. No filter in `journalValidation.ts`, `JournalEntries` beforeValidate, `Documents` posting, consolidated loads (`consolidatedFinancialStatements.ts:462`, `:482`, `:555` filter only `status: posted` on JEs, not account status), or TB (`sumPostedByAccount`) | Lifecycle is unused in data (0 inactive, 0 non-active accounts in DB). 1 account with `posting_allowed=false` already carries 2 posted lines (04 COA-002). |
| `currencyCode` | **VAL only** (mono-currency product) | `accountMappingValidation.ts:30-31` compatibility; seeding forces `NPR` (`statementTemplateSeeding.ts:45`, templates `CoaTemplateAccounts/index.ts:123`); no FX conversion anywhere in reporting | SAFE-UI while all rows are NPR; no report arithmetic depends on it. |
| `group` | **DISP + classification fallback + grouping** | classification `GROUP_RULES` `statementClassification.ts:84+` (group name trail), group trail loader `consolidatedFinancialStatements.ts:631-700`; template grouping by `parentTemplateGroup` (a `coa-template-groups` relation, distinct collection); account groups have no effect on consolidated statement placement except through the classifier | PROTECTED. Note relation/collection mismatch hazard in the clone endpoint (04 COA-010). |
| `parent` | **VAL + classification hint + display hierarchy** | ACCT-006/007/009 `accountingValidation.ts:145-213`; own-parent guard `Accounts/index.ts:108-111`; cycles/level; `hasChildren` delete guard `accountingValidation.ts:215-226`; parent trail via `group` only in reporting (no report walks `parent`) | PROTECTED once activity exists (04 COA-011). |
| `level` | DISP | computed from parent chain; not used in reports | SAFE-UI (derived). |
| `sourceTemplateAccount` | LINEAGE / seeding provenance | `src/utilities/statementTemplateSeeding.ts`; clone endpoint `Accounts/index.ts:1108-1116`; account reporting does not read it | SAFE-UI (lineage only); currently 16/627 rows linked (04 COA-015). |
| `isSystem` | VAL | deletion/update guards `accountIntegrity.ts:190-283` | PROTECTED. |
| `openingBalance` | DISP/legacy | account-level field is superseded by the `opening-balances` collection in reports (`consolidatedFinancialStatements.ts:357-505`); `ClosingBatches` reads it as a fallback `:355-360` | Legacy field; provenance gap is in the collection, not this field (04 COA-003). |
| `effectiveFrom` / `effectiveTo` | **LEGACY / unused** | Defined in schema only; no consumer in `src/` | Decorative (same class as `controlAccount`). |

---

## 3. Phase 5.3.1 compatibility rules (what must stay true)

`src/utilities/statementSections.ts` is the single source of truth (16 sections, `:12-28`;
`SECTION_META` `:79-207`; canonical templates `:300-452`).

1. **Section ↔ statement**: `validateSectionForStatement` (`:263-284`) rejects an explicit
   contradiction (`sectionFinancialStatement(section) !== financialStatement`) and tolerates a
   null statement on either side. Enforced on gl-accounts at `src/collections/Accounts/index.ts:1143-1148`
   and templates at `src/collections/CoaTemplateAccounts/index.ts:98`.
2. **Section ↔ type**: each section declares `defaultType`; the classifier ranks explicit
   section first, then contra-name, then group hierarchy, then `closingRole`, then `type`
   (precedence documented `statementClassification.ts:1-18`; closing-role rule `:231-240`,
   `:320-328`).
3. **Contra semantics**: `isContra` and per-section `normalBalance` live in `SECTION_META`
   (`:79-207`). Consolidated P&L subtracts `contra_income` from income (`:1149`) and
   `contra_cost_of_sales` from cost of sales (`:1150`); BS subtracts `contra_asset` from
   assets (`:1217-1220`). A contra row presented in a non-contra section is silently
   mis-signed (04 COA-007).
4. **Closing role ↔ section**: `expectedSectionForClosingRole` (`:250-256`):
   `retained_earnings → equity_retained_earnings`, `accumulated_fund → equity_accumulated_fund`.
   `closingReadiness.ts:238-250` reports `CLOSING_ACCOUNT_SECTION_MISMATCH` /
   `CLOSING_ACCOUNT_SECTION_UNRESOLVED`.
5. **Mapping activation** (`accountMappingValidation.ts:67-78`) requires: source/template type,
   financial statement, currency, template active, **section**, contra flag. It does **not**
   require `normalBalance` match (`nbOk` is informational) and does **not** require the
   template to belong to the mapping's `parentTenant`.
6. **Consolidated TB mapping validity** is weaker than the mapping activation policy
   (`consolidatedTrialBalance.ts:211`): only `typeCompatible && financialStatementCompatible &&
   currencyCompatible && templateActive`. Section/contra mismatches do not invalidate the TB.
7. **Unresolved classification is never silently dropped** in the consolidated statements:
   rows with null section are collected and returned as `unclassified`, excluded from totals
   and from `reconciled` (`consolidatedFinancialStatements.ts:1143`, `:1180`, `:1210`, `:1260`,
   `:1310`). A section that exists but is wrong *is* silently presented.

---

## 4. Derived authority rules (for the audit conclusion)

- Treat **`statementSection` as the presentation authority**, **`type` as the classification
  fallback and opening-balance sign authority**, **`normalBalance` as the legacy-report sign
  authority**, and **`closingRole` as the closing authority**. These four can disagree, and
  today some do (04 COA-007/COA-011/COA-013).
- **`financialStatement`, `controlAccount`, `allowManualPosting`, `effectiveFrom/To`, `level`
  are not calculation inputs.** Do not build new logic on them, and do not claim their UI
  presence means enforcement.
- **`postingAllowed` is not a posting control.** It is a mapping/opening-balance validation
  input only. Likewise `active`/`status` do not gate posting.
- **`currencyCode` is validation-only** because the product assumes NPR throughout reporting.

## 5. Unverifiable / open claims

- Whether the React UI can set `statementSection`/`closingRole` directly: the fields exist on
  `gl-accounts` (`Accounts/index.ts:965`, `:1025`) and `CoaTemplateAccounts` (`:118-123`);
  access is role-based (`isBillingUser` variants). No test asserts the UI path; treat as
  "editable through the generic collection API" rather than a designed workflow.
- `normalBalance` intent for contra accounts: `SECTION_META` expects contra sections to carry
  the *opposite* normal balance (`contra_income` = debit, `contra_cost_of_sales` = credit), and
  the DB has tenant 3 exactly in that shape while tenant 10/11 income/liability/equity are
  all-debit. Both are "wrong" for plain sections and "right" for contra sections; cannot say
  which seeding script produced tenant 10/11 without re-running the seed (not done — read-only).
