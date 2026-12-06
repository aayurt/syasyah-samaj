# Settings Reorganisation — Phase 1 Current-State Audit

Date: 2026-12-04 (BS 2082-08-18)
Scope: Settings experience across the Payload CMS backend (`src/`) and the billing SPA (`apps/billing/`).
Mode: read-only. No production file was changed before this audit was written.

---

## 1. Executive summary

The application currently has **one organisation-wide settings document** (`BillingSettings` global) and **one global per-user role field** (`users.role`). There is **no company-scoped configuration model**, **no module dependency engine**, and **no granular permission system**. Company (tenant) records carry only a handful of profile flags (`isNonProfit`, `vatEnabled`, `allowSubCompanies`).

The Settings screen is a **single 3,104-line component** that renders a flat grid of 9 cards grouped into three headings. Feature visibility in navigation is derived from the same global flags, with some hardcoded checks (`bankReconciliationEnabled`, `payrollEnabled`). Several requested modules (approvals, integrations, notifications preferences) **do not exist yet** and are therefore not represented by fake UI.

The reorganisation can be delivered without rewriting accounting logic by:

1. Adding a company-owned `configuration` group to `Tenants` (modules, transactions, role overrides, approval rules) with **global fallback** for existing records.
2. Introducing one pure-TypeScript capability + permission registry shared by server and client.
3. Enforcing capabilities and permissions in collection `beforeValidate` / `beforeChange` and endpoint handlers (not in the UI only).
4. Replacing the flat Settings grid with grouped navigation that is filtered by the resolved company configuration and effective permissions.
5. Adding focused settings pages (Features & Modules, Transaction Types, Roles & Permissions, Users, Tax & Billing, Inventory, Fixed Assets, Approval Workflows, Accounting landing) while reusing the existing section implementations for profile, fiscal year, calendar, default accounts, COA, sequences, language and account.

---

## 2. Evidence inventory

### 2.1 Key files and sizes

| File | Lines | Role |
| --- | ---: | --- |
| `apps/billing/src/pages/Settings.tsx` | 3,104 | Monolithic Settings UI and state |
| `apps/billing/src/App.tsx` | 755 | Shell, nav groups, route table, feature loading |
| `apps/billing/src/lib/types.ts` | 979 | SPA types incl. `BillingSettings`, `DocType`, `TenantOption` |
| `src/globals/BillingSettings.ts` | 493 | Organisation-wide settings singleton |
| `src/collections/Tenants/index.ts` | 598 | Company model, hierarchy, tax profile |
| `src/collections/Documents/index.ts` | 2,906 | Transactions, posting engine, document endpoints |
| `src/collections/JournalEntries/index.ts` | 1,496 | Manual journals and contra entries |
| `src/collections/Users/index.ts` | 194 | Auth users; global `role` + per-company `tenants[].roles` |
| `src/access/tenantScoped.ts` | 101 | Tenant scope + central/illaka role helpers |
| `src/utilities/filterTransactionTypes.ts` | 79 | Global-only document-type toggle filter |
| `src/collections/AuditLogs/index.ts` | 138 | Append-only audit trail |

Tests: 95 Vitest files (850 tests, all passing at audit time) under `apps/billing/src`; 45 Jest files under `src` (45 unit tests pass; integration suites require a running Postgres and fail closed in this environment — 115 failures are all the DB guard, not regressions).

### 2.2 Settings routes currently exposed

`/settings` root and `/settings/:section` (`apps/billing/src/App.tsx:723-724`). Sections implemented inside `Settings.tsx`:

- `company` — name, PAN, contact, email, address, logo, default currency, profit-making flag
- `fiscal` — fiscal-year CRUD, working year, close/reopen
- `calendar` — AD/BS calendar, date/time format
- `features` — payroll, bank reconciliation, simplified invoice, Nepali digits, Nepali words, tooltips, multi-company
- `default-accounts` — 24 posting-role → GL account mappings, drag order
- `coa` — chart-of-accounts summary
- `sequences` — document-number series CRUD
- `language` — English/Nepali
- `account` — tutorial and sign-out

Root cards and groups are hardcoded at `Settings.tsx:1344-1430`; group titles are `Organisation`, `Accounting Setup`, `Preferences`. The root test (`apps/billing/src/pages/Settings.root.test.tsx`) asserts those exact titles, card hrefs and Nepali headings.

### 2.3 Where settings are read

- `apps/billing/src/lib/useCachedGlobals.ts` — cache-first singleton reader (localStorage).
- `apps/billing/src/App.tsx:460-489` — loads `BillingSettings`, derives `features` and `companyName`, refreshes on every route change and on the `billing-settings-changed` event.
- `apps/billing/src/pages/VoucherForm.tsx:708-718` — reads `simplifiedInvoiceEnabled`, `simplifiedInvoiceThreshold`, `nepaliWordsOnPrintEnabled`.
- `apps/billing/src/pages/Vouchers.tsx` — reads simplified-invoice threshold.
- `src/collections/Documents/index.ts:238-248` — server-side `getSettings()`; posting resolves accounts and VAT from the global.
- `src/collections/ExpenseClaims/index.ts:45-49`, `src/collections/PayrollRuns/handlers.ts:34` — same pattern.
- `src/utilities/filterTransactionTypes.ts` — maps global `transactionTypeToggles` to Payload admin `docType` options (currently **unused** by the billing SPA forms and not enforced when posting).

### 2.4 Company model

`src/collections/Tenants/index.ts` fields:

- `name` (localized), `slug`, `code` (unique), `pan`, `parent` (self relationship), `type` (`central|illaka`), `active`, `description`, `coverImage`, `domain`, `gallery`, `allowPublicRead`
- `allowSubCompanies`, `isNonProfit`, `vatEnabled`
- `contactInfo.phone/email`, `location.*`
- onboarding flags `accountGroupsConfigured`, `chartOfAccountsConfigured`, `fiscalYearConfigured`, UI `accountingReady`

Hooks enforce super-admin-only parent creation/edits, unique names, and block disabling sub-companies while children exist. Read access is central = all, others = assigned tenants only. No company-scoped feature, transaction or permission data exists.

### 2.5 Roles and access today

Global `users.role` options (`src/collections/Users/index.ts:75-89`):
`user`, `admin`, `super-admin`, `central-treasurer`, `central-auditor`, `central-exec`, `illaka-chair`, `illaka-treasurer`, `illaka-secretary`, `illaka-accountant`, `illaka-member-officer`, `viewer`.

Per-company roles (`tenants[].roles`) are limited to `tenant-admin` and `tenant-viewer` (`src/collections/Users/index.ts:20-22`).

Access helpers (`src/access/tenantScoped.ts`) provide `isBillingUser`, `isCentralUser`, `isIllakaUser`, `CENTRAL_ROLES`, `ILLAKA_ROLES`, plus `scopedRead/Create/Update/Delete` and `resolveScopedTenant`. There is **no action-level permission** (view/create/edit/delete/submit/approve/reject/post/reverse/export/configure); collection access is tenant- and role-class-based only. Endpoint handlers guard with `isBillingUser` / `isBillingReq`.

### 2.6 Transaction types

Canonical list `DOC_TYPE_OPTIONS` lives in `src/collections/DocSequences/index.ts` (17 values including legacy `contra-voucher`). `Documents` duplicates a 16-item list (`DOC_TYPES` at `Documents/index.ts:23-40`). The SPA duplicates a third list (`DocType` union in `apps/billing/src/lib/types.ts`, `DOC_TYPE_META` in `VoucherForm.tsx:124-230`). Number series are per `docType:fiscalYear:tenant` and posted series cannot be deleted.

Global toggles exist for 10 types under `BillingSettings.transactionTypeToggles`; `grn`, `delivery-challan`, quotes, orders, petty cash, membership and donation receipts are **not toggleable** today. Toggles are **not enforced** when a document is created or posted.

### 2.7 Navigation and dynamic visibility

`App.tsx:66-198` defines accounting `navGroups` and payroll `navGroups`. Only three dynamic hooks exist:

- `bankReconciliationEnabled` on `/bank-reconciliation`
- `coaUnifiedUi` / `coaLegacyUi` on the two COA variants
- `centralOnly` on consolidated reports
- `/approvals` is hardcoded `disabled: true`

There is no capability-driven filter, so every other module is always visible.

### 2.8 Audit logging

`AuditLogs` is append-only, readable by central roles, with `action`, `entityType`, `entityId`, `entityLabel`, `tenant`, `userName`, `userRole`, `before`, `after`, `meta`. `Documents` writes an audit row in its `afterChange` hook (best-effort, never blocks the write). Settings and role changes are **not** audited today.

### 2.9 Gaps against the requested target

| Requirement | Current state | Gap |
| --- | --- | --- |
| Company-specific configuration | Global singleton only | No per-company storage, no fallback resolution |
| Modules with dependency engine | None | No registry, no dependency checks, no presets |
| Company-specific roles/permissions | 2 per-company roles, no actions | No permission registry, no action enforcement |
| Granular actions | Class-level access only | view/create/edit/delete/submit/approve/reject/post/reverse/export/configure missing |
| Transaction-type configuration | Global toggles, 10 types, unused | Not company-scoped, incomplete list, unenforced |
| Dynamic navigation | 3 hardcoded feature flags | Nav ignores company config and permissions |
| Settings navigation | Flat 9-card grid, 3 groups | No Company / Access / System grouping |
| Audit of config changes | Not logged | No audit entries for feature/role changes |
| Backward compatibility | N/A | Needs global fallback + defaults = current behaviour |
| Organisation presets | None | No `organisationType` on company |
| Approval workflows | `/approvals` disabled, no config | Not implemented (must not fake) |
| Integrations & notification preferences | No settings pages | Not implemented (must not fake) |

### 2.10 Constraints discovered

- **Vite app root** is `apps/billing`; root `src/` is not importable without a new alias. Vitest already aliases `@/` → repository root `src` (`apps/billing/vitest.config.ts`), but the Vite build must be given an explicit `@shared` alias to share the registry. Root `tsconfig.json` already maps `@/*` → `./src/*`.
- `BillingSettings` is a **global** in Payload; reading it is a DB hit per operation. Company config must be resolved alongside it but cached within a request where practical.
- `scopedCreate/scopedUpdate` are used by every billing collection; any new enforcement must **not** break local-API seeds (`process.env.SEED_LOCAL === 'true'`, no `req.user`).
- Parent/child companies are separate `tenants` rows, so company-owned fields naturally isolate configuration. Do **not** add inheritance from parent to child.
- The SPA offline queue (`api.ts`) must not treat a `403 FEATURE_DISABLED` response as a network failure; enforcement errors must surface as normal API errors.
- `billing.selectedCompany`, `billing.settingsCache`, `billing.tenant` localStorage keys and the `billing-settings-changed` event already exist; the company-config context must reuse them for cache invalidation.
- Settings tests render with `LangContext.Provider` and mocks for `api`, `auth`, `tenant`, `fiscalYear`, toast. New pages must follow the same pattern.
- Existing data must remain editable: defaults must resolve to today's behaviour (payroll on, bank reconciliation off, all document types enabled) when a company has no explicit configuration.

---

## 3. Proposed architecture (detail in `02-target-architecture.md`)

### Layer 1 — Company configuration

`Tenants.configuration` group:

- `organisationType`: `general | trading | service | non-profit | membership | other`
- `modules`: explicit booleans for the 14 modules
- `transactions`: explicit booleans for every document type
- `rolePermissions`: JSON overrides keyed by company role
- `approvalRules`: JSON (expense-claim approval requirement/threshold)
- provenance: `configPreset`, `configVersion`, `configUpdatedAt`, `configUpdatedBy`

`src/utilities/companyConfiguration.ts` resolves `company config → global BillingSettings fallback → safe defaults` and exposes `getCompanyConfiguration`, `resolveEnabledModules`, `resolveEnabledTransactions`, `validateConfiguration`, `assertModuleEnabled`, `assertTransactionEnabled`.

### Layer 2 — Transaction configuration

One registry describes every document type (`key`, label, module, category, default enabled). The Documents/JournalEntries collections and the SPA both consume it; server rejects creates/posts for disabled types with `{ error: 'TRANSACTION_DISABLED', code }`.

### Layer 3 — Roles & permissions

`src/lib/permissions.ts` defines 11 actions, role presets and a resolver that unions the global role preset with the user's per-company role(s) and company overrides. `assertPermission` runs in collection hooks and posting endpoints for `post`, `reverse`, `approve`, `reject`, `configure`, and in document create/update/delete. Company Administrators can manage configuration and users **for their company only**.

### Layer 4 — Personal preferences

Language, calendar display preferences and account actions remain per-user (browser storage). They are grouped under "System & Personal" and do not require company permission.

### Settings navigation target

- **Company Configuration**: Company Profile, Features & Modules, Transaction Types, Accounting Configuration, Tax & Billing, Inventory, Fixed Assets
- **Access Management**: Users, Roles & Permissions, Approval Workflows
- **System & Personal**: Notifications, My Preferences, Audit Log, Data Management, Integrations (only if a real integration surface exists)

New pages are independent components under `apps/billing/src/features/settings/`; existing sections stay in `Settings.tsx` but are routed from the new grouped index. The root test is updated deliberately, not deleted.

---

## 4. Out of scope for this phase (documented, not faked)

- **Approval workflow editor beyond expense claims** — only the existing expense-claim approve/reject flow is configurable and enforced. No multi-step approval builder is added.
- **Integrations** — no integration surface exists in the app; no settings card is shown.
- **Notification preferences** — the `Notifications` collection is read-only in-app and has no delivery channel preferences; personal preferences are limited to what exists (language, calendar) plus a read-only notification centre link.
- **Payroll module configuration** — payroll has its own settings workspace (`/payroll/settings`) and is only gated by `payrollEnabled`; no payroll fields are duplicated.

---

## 5. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Existing companies lose capabilities | Resolution defaults reproduce today's flags; migration writes explicit snapshots only for companies that exist and are active |
| Parent/child leakage | Configuration fields live on each `tenants` row; resolution never walks `parent` |
| Permission lock-out | `super-admin`/`admin` always resolve all permissions; global role presets remain permissive; configure requires explicit tenant-admin |
| Seeds and migrations break | Enforcement skips when `SEED_LOCAL=true` or `req.user` is absent |
| Offline queue misclassifies 403 | New error shape includes HTTP 403 + code; `api.ts` treats non-network errors as action failures |
| Tests weakened | Existing 850 tests must pass; permission/feature tests added; only the intentionally changed root-group assertions are updated |
| Duplicated registries | All UI lists import the shared TypeScript registry via `@shared` |
| Settings page regressions | Existing section components are retained; only group metadata and the card list change |

---

## 6. Acceptance criteria mapping

| Criterion | Verification |
| --- | --- |
| Organised navigation | Settings root renders three new groups; snapshot/test updated |
| Independent company config | Two tenants with different toggles resolve different modules/transactions |
| Safe module toggles | Disabling a module auto-disables its transactions and is rejected server-side |
| Independent transaction config | Per-company transaction boolean + posting guard test |
| Central dependency enforcement | Shared engine tests for dependencies, presets, validation |
| Company-specific permissions | Effective-permission resolver test with two tenants/roles |
| Backend enforcement | Collection hook and endpoint tests (unit, DB-free) |
| Navigation reflects capabilities | Nav item hidden when module/permission unavailable |
| Existing data preserved | Migration adds nullable columns + snapshot backfill; no record deleted |
| Accounting workflows continue | Baseline Vitest + Jest suites pass |
| Docs match implementation | The seven documents in this folder describe the shipped design |
