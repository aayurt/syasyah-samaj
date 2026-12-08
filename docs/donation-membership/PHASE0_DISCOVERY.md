# Phase 0 — Repository & Architecture Discovery

Scope: Donation Management + Membership Fee Management for Syasya Samaj (Syasya Accounting).
Date: 2026-12-08. Author: implementation lead.

This document records what exists **before** any change, so the new modules extend the
existing system instead of creating a parallel accounting stack.

---

## 1. Existing architecture summary

| Layer | Technology | Location |
|---|---|---|
| CMS / API / ORM | Payload CMS 3.75 on Next.js 15 (App Router), PostgreSQL (`@payloadcms/db-postgres`) | `src/` |
| Auth | better-auth + Payload access control | `src/lib/auth`, `src/access` |
| Admin UI | Payload Admin (English + Nepali i18n) | `src/components/admin`, `src/app/(payload)` |
| Operational SPA | Vite + React 19 + react-router 7 (offline-first, Tauri shell) | `apps/billing` |
| Offline engine | IndexedDB outbox + `/api/sync` | `apps/billing/src/lib/offline`, `src/app/api/sync` |
| Tests — server | Jest (unit) + Jest ESM (`.integration.test.ts`, real Postgres) | `jest.config.cjs`, `jest.integration.config.cjs` |
| Tests — SPA | Vitest (unit) + Playwright (`e2e-real/`) | `apps/billing/vitest.config.ts`, `apps/billing/e2e-real` |
| API validation | Standalone MCP tool over stdio (`tools/api-mcp`) | build to `dist/`, reports in `reports/<runId>/` |
| UI QA | MCP scripts + Playwright personas | `tools/ui-qa/` |

Both server and SPA share pure-TS modules through the `@shared/*` alias
(`apps/billing/vite.config.ts` → `src/lib/*`), e.g. `transactionCatalog`. This is the
established way to avoid duplicated constants.

## 2. Relevant entities and relationships

```
tenants (llaka)            code C00 = central; children have parent → C00
  ├── gl_accounts          COA instances per tenant (code unique per tenant)
  ├── account_groups       headings/groups
  ├── parties              customer/vendor pool per tenant; already has `donor` flag
  ├── documents            vouchers/invoices/receipts; doc_type enum; tenant required
  │     └── documents_lines, documents_tax_lines, documents_voided_items
  ├── journal_entries      GL postings; lines(account,debit,credit); status posted/void
  ├── doc_sequences        numbering per (docType, fiscalYear, tenant)
  ├── fiscal_years         owned by the PARENT accounting entity (central owns the calendar)
  ├── items / stock_movements / fixed_assets
  ├── members              member master (tenant-aware, Google-sheet sync)
  ├── membership_types     org-wide categories (name, fee, periodMonths, active)
  ├── account_mappings     child COA → parent COA *template* account (consolidation only)
  ├── audit_logs           append-only audit trail
  ├── opening_balances, closing_batches, bank_statements, recurring_schedules
  └── billing_settings     global: cash/bank/AR/AP/revenue/expense/tax, membershipFeeAccount,
                           donationAccount, inventory, cogs, depreciation, ...
```

Key relations the new modules rely on:
- `documents.tenant` → `tenants`; `documents.fiscalYear` → `fiscal_years`;
  `documents.party` → `parties`; `documents.journalEntry` → `journal_entries`.
- `journal_entries.tenant` must equal the tenant of **every** line account (enforced).
- `fiscal_years`: central owns them. `FiscalYears.read` resolves the user's
  **accounting entity** (parent) for illaka users, so illakas read the parent calendar;
  `create/update/delete` are central-only. This is the authoritative calendar.
- `members.tenant` → illaka; `members.renewalDate`, `paymentStatus`, `lastReceipt`.

## 3. Existing services that MUST be reused

| Concern | Existing implementation | Reuse decision |
|---|---|---|
| Voucher/GL posting | `src/collections/Documents/index.ts` → `postDocument()`, `createPostingArtifacts()`, `buildPostingLines()` | **Extend only.** All new postings flow through `postDocument()`; no second GL writer. |
| Reversal | `Documents` `POST /:id/void` (line-for-line reversal + status void, closed-FY guard) | Reuse for donation/membership reversal. |
| Balanced-entry validation | `src/utilities/journalValidation.ts`, `JournalEntries` hooks | Reuse. |
| Numbering | `DocSequences` + `formatDocumentNumber` + `transactionCatalog` (`DON`, `MR` prefixes exist) | Reuse. |
| Account resolution | `resolveAccount()` / `resolveControlAccount()` / `pickCashOrBank()` in `Documents/index.ts`, backed by `billing_settings` | Extend with policy resolution; no hard-coded account ids. |
| Fiscal-year resolution | `findFiscalYearForDate()` + `resolveFiscalYear()` in `Documents/index.ts` | Reuse. |
| BS/AD | `src/utilities/bsDateUtils.ts` (server), `nepali-date-converter` + `apps/billing/src/lib/nepaliDate.ts` (SPA) | Reuse. |
| RBAC / tenancy | `src/access/tenantScoped.ts` (`scopedRead/Create/Update/Delete`, `resolveScopedTenant`, `isCentralUser`, `isIllakaUser`, `userTenantId`), `assignTenant`, `assertCompanyAccess`, `src/lib/capabilities.ts` | Reuse. |
| Audit | `audit_logs` collection (append-only, central read) + per-collection `afterChange` writes | Reuse pattern. |
| In-kind → fixed assets | `FixedAssets` collection + `fixedAsset...Account` settings + depreciation engine | Link, don't duplicate. |
| In-kind → inventory | `Items` + `StockMovements` (AVCO) + `computeStockPlan()` in Documents | Link, don't duplicate. |
| Reports | SPA report pages + `lib/pdf.ts` `ReportPdfOptions` + `lib/reportExcel.ts` + `ExportFormatBar` | Reuse; all totals from posted documents. |
| Existing donation surface | `GET /api/documents/donations` (register/summary), `doc_type = donation-receipt`, posting rule Cash/Bank ← Donation Income, `DonationSummary` report page | Extend. |
| Existing membership surface | `MembershipTypes`, `Members` (`POST /api/members/:id/pay-fee` creates+posts `membership-receipt`, `MembershipFeeCollection` report) | Extend and harden. |

## 4. Missing backend capabilities (the actual gap)

1. **Donor master** is only a boolean flag on `parties`; no donor code, donor type,
   PAN/registration, country, contact person, status, attachments.
2. **Donation transaction fields** do not exist: `documents` has no donation type,
   category, fund, restriction, project/program/purpose, payment mode, in-kind details,
   valuation evidence. `GET /api/documents/donations` already reads `doc.donationPurpose`
   and `doc.paymentMethod` — **both fields are missing, so they silently fall back to
   `'other'`/`'bank'`.** (Confirmed: no such columns in the live schema.)
3. **No fund master and no fund ledger.** No restricted/unrestricted tracking, no fund
   balances derived from postings, no utilization, no restriction release.
4. **No approval lifecycle.** `documents.status` is only `draft | posted | void`;
   no submitted/approved/rejected, no threshold, no approver tracking.
5. **Membership is fee-only:** no member code, no join date BS/AD, no category on the
   member, no effective-dated fee schedules, no discounts/overrides (with authorization),
   no validity start/end, no lifetime handling, no overlap prevention, no transaction
   history, no renewal proper (pay-fee hard-codes `today` and `fee`).
6. **`pay-fee` writes raw SQL** to `documents`/`documents_lines` and auto-posts, bypassing
   validation hooks, approval, audit and idempotency. Must be replaced by the proper
   transaction path.
7. **No idempotency keys** on donation/membership creation (prompt requires duplicate-post
   protection).
8. **No configurable accounting policy** for restricted donations, deferral, in-kind,
   donated services, membership deferral. Posting is hard-wired Cash/Bank ← income.

## 5. Proposed implementation plan (this delivery)

**Backend first, frontend second, validation third** — as required.

### Shared foundations (Lead)
- `src/utilities/fundLedger.ts` — immutable fund ledger append + derived balances
  (balances ALWAYS derived from ledger/journal, never a mutable aggregate column).
- `src/utilities/donationPosting.ts` — donation posting policy resolution
  (income vs deferred liability vs refundable advance; in-kind asset/inventory/expense/service).
- `src/utilities/membershipPolicy.ts` — validity computation, overlap detection,
  fee-schedule resolution, deferral split.
- `src/collections/Documents/index.ts` — new donation/membership fields, approval group,
  posting legs, approval endpoints, idempotency, fund ledger events (atomic with post).
- `src/globals/BillingSettings.ts` — policy groups (donations, membership, funds).
- `src/payload.config.ts` — register new collections.
- DB migrations (safe, reversible) + `src/migrations/index.ts` registration.

### New collections
- `funds` — fund master (classification, restrictions, account mappings, tenant).
- `fund-ledger-entries` — append-only fund events (contribution/utilisation/release/adjustment/reversal).
- `membership-fee-schedules` — effective-dated fees per category (+ discounts/override policy).
- `membership-transactions` — membership business transactions (registration/renewal/lifetime),
  validity window, gross/discount/net, payment info, approval, document link.

### Extended collections
- `parties` — donor master fields (code, type, contact person, country, PAN, status, notes).
- `membership-types` — category code, duration, lifetime flag, org-wide/clone semantics.
- `members` — member code, join date BS/AD, category, status, validity.
- `documents` — donation group (type/category/fund/restriction/project/program/purpose/
  payment/in-kind/valuation), membership link, approval lifecycle, idempotency key.

### Frontend (`apps/billing`)
- Donation: dashboard, register, donor management, dynamic new-donation form, detail, receipt,
  fund management/ledger/utilization, reports.
- Membership: dashboard, member register/profile, categories, fee configuration,
  new membership/renewal/lifetime forms, payment history, receipts, expiry/renewal reports.
- Reuse existing components (`ExportFormatBar`, `useT`, `api()`, pagination, BS date input),
  routes in `App.tsx`, nav in `lib/navigation.tsx`, i18n in `lib/i18n/{en,ne}*`.

### Validation
- Root Jest unit tests (posting math, fund ledger, validity, schedules, policy).
- Payload integration tests (`.integration.test.ts`) for posting/reversal/fund reconciliation.
- `tools/api-mcp` scenarios for donation + membership incl. all negative cases listed in the brief.
- Playwright e2e journeys in `apps/billing/e2e-real/specs/`.

## 6. Integration risks & decisions

| Risk | Mitigation |
|---|---|
| `documents` is a very large, shared collection (3k-line config); adding fields touches every doc type | Fields grouped and only shown/required for `donation-receipt`/`membership-receipt` via `admin.condition`; posting rules changed only inside those two `case` branches |
| Local dev DB is schema-push (`payload_migrations` contains only `dev`) | Add real SQL migrations; verify by migration run on a scratch DB, and by `payload migrate:status` |
| `pay-fee` raw-SQL path | Replaced with proper collection/endpoint path inside this delivery; raw SQL removed |
| Fund balances drifting from GL | Fund ledger is written **only** in the same transaction as the journal entry; reconciliation endpoint compares ledger vs mapped GL accounts |
| Approval workflow retrofit could block existing posting | Approval enforcement is **policy-gated** (default off) so existing companies keep posting; enabled per company in settings |
| Two teammates editing `Documents/index.ts` | Single-writer rule: Lead owns it; teammates own their own collection dirs |
| BS dates | Store AD `date` (existing) + BS string fields validated through `parseBsDate`; never derive AD by naive offset |
| Tenant scoping | Every new collection carries `tenant` + `assignTenant` + `scoped*` access + hooks |

**Do not proceed with destructive migrations or architectural rewrites.** All changes are
additive; the only removals are the raw-SQL `pay-fee` implementation (replaced) and no
existing table/column is dropped.
