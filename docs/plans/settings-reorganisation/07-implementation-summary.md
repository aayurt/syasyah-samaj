# Implementation summary — settings reorganisation

Date: 2026-12-04
Status: implemented for Layers 1–3, the Settings UI, and company-scoped user creation.

## 1. Delivered

### Shared capability registry

`src/lib/capabilities.ts` — single source of truth for:

- 13 modules and 17 transaction types with labels, dependencies, core/default/hidden flags;
- organisation types and presets;
- full `CompanyConfiguration` type and normaliser;
- `legacyCompanyConfiguration(settings)` for backward compatibility;
- `resolveCapabilities`, `resolveModules`, `resolveTransactions`;
- `withModuleEnabled`, `dependentModules`, validation warnings.

Imported by the backend and the SPA through `@shared` (`apps/billing/vite.config.ts`, `vitest.config.ts`, `tsconfig.json`).

### Shared permission engine

`src/lib/permissions.ts` — `PERMISSION_ACTIONS`, `RESOURCES`, `SPECIAL_RESOURCES`, `GLOBAL_ROLE_PRESETS`, `COMPANY_ROLE_PRESETS`, wildcard matching, module-gated `availableResources`, `resolveEffectivePermissions`, `canConfigureCompany`.

### Persistence

`src/collections/Tenants/index.ts` — `configuration` group:

- organisation type, 13 module checkboxes, 17 transaction checkboxes;
- `rolePermissions` JSON, approval rules, preset/version/updated metadata.

`src/collections/Users/index.ts` — company role options: legacy `tenant-admin`/`tenant-viewer` plus `company-admin`, `accountant`, `manager`, `data-entry`, `inventory-manager`, `auditor`.

`src/migrations/20261212_120000_company_configuration.ts` — nullable columns and enum values; registered in `src/migrations/index.ts`.

### Backend enforcement

`src/utilities/companyConfiguration.ts`:

- tenant resolution (`requestTenantId`);
- configuration resolution with legacy fallback and per-instance caching;
- `assertModuleEnabled`, `assertTransactionEnabled`, `assertPermission`;
- effective permissions and `saveCompanyConfiguration`;
- `clearCompanyConfigurationCache` for tests/seeds.

`src/endpoints/companyConfiguration/index.ts` — `GET/PATCH /api/company-configuration`; PATCH checks `canConfigureCompany`, normalises, saves and writes an audit row best-effort.

`src/endpoints/companyUsers/index.ts` — `POST /api/company-users`; authenticated creation with `users:create`, tenant-membership checks for non-global admins, Better Auth password hashing/credential linking, company-role assignment, duplicate-email `409`, rollback on failure, and best-effort audit.

`src/payload.config.ts` — registers both endpoint groups.

`src/collections/Documents/index.ts` — enforces transaction type + `create`/`edit` on writes, and `post`/`reverse` on post/void endpoints.

`src/collections/ExpenseClaims/index.ts` — enforces `expenses` module + `create`/`approve`/`reject`/`post` permissions on submit/approve/reject/reimburse.

`src/collections/Items/index.ts`, `Members/index.ts`, `FixedAssets/index.ts` — `assertCompanyAccess` enforces the owning module plus create/edit/delete permission on direct writes.

`src/collections/Users/access/*`, `src/collections/Tenants/access/updateAndDelete.ts` — recognise `company-admin`.

### Settings UI

`apps/billing/src/pages/Settings.tsx`:

- four groups: Company Configuration, Access Management, Accounting Configuration, System & Personal;
- Features & Modules with module grid, preset guidance and organisation-wide preferences;
- Transaction Types with core/hidden badges and module dependency reasons;
- Accounting Configuration landing, Tax & Billing, Inventory, Fixed Assets;
- Users panel (`CompanyUsersPanel`), Roles & Permissions overrides, Approval Workflows;
- Add user button on the Users card and section; opens an accessible in-app dialog with full name, email, optional phone, temporary password and company roles (Data Entry by default);
- dialog writes immediately through `/api/company-users`, keeps server errors inline, closes and dispatches `billing-users-changed` on success, and refreshes the tenant-scoped user list;
- existing cards and deep links preserved.

`apps/billing/src/lib/companyConfiguration.tsx` — provider/hook:

- loads `/company-configuration`, caches per tenant in localStorage;
- listens to `billing-settings-changed`, `billing-tenant-changed` and its own change event;
- exposes `modules`, `transactions`, `capabilities`, `permissions`, `can`, `isModuleEnabled`, `isTransactionEnabled`, `saveConfiguration`, `refresh`, `canConfigure`.

`apps/billing/src/App.tsx` — provider wiring and navigation flags derived from resolved modules; removed duplicated feature state/list.

`apps/billing/src/lib/i18n/en.ts`, `ne.ts` — new group labels and Settings strings.

## 2. Verification

| Check | Result |
| --- | --- |
| Billing Vitest | 97 files / 868 tests passed, exit 0 |
| New capability tests | 9 passed |
| New permission tests | 7 passed |
| Settings root / Add-user tests | 7 passed |
| Company-user endpoint tests | 6 passed |
| Server configuration tests | 12 passed |
| Backend typecheck | no errors |
| SPA typecheck | no errors |
| ESLint changed files | 0 errors |
| Migration applied to local DB | columns and enum values present |
| `GET /api/company-configuration` | 200 (signed in), 401 (anonymous) |
| `POST /api/company-users` | 200 created login + company role; 409 duplicate; 401 anonymous |

## 3. Behaviour preserved

- Unconfigured companies resolve `source: 'legacy'` and keep today's capability flags.
- Core modules and core voucher types cannot be disabled.
- Posted journal entries, documents, fiscal years and balances are untouched.
- Existing collection access controls and tenant isolation remain in force.
- Seed runs (`SEED_LOCAL=true`) and requests without `req.user` bypass capability guards.
- Legacy `tenant-admin`/`tenant-viewer` roles remain valid.
- No accounting logic, posting engine or report query was rewritten.

## 4. Known limits / follow-ups

1. **Direct journal-entry writes** are not separately guarded; they are created by the voucher/posting engine, whose document path is guarded. A dedicated guard would need a server-only bypass for engine postings.
2. **Master data** (Items, Members, Fixed Assets records) now rejects direct create/update/delete when its module or permission is missing. Stock movements created by the posting engine remain internal and are not separately guarded.
3. **Existing-user editing** and account deletion still link to Payload Admin; the billing SPA creates users but does not inline-edit profiles or remove logins.
4. **Integrations / Notifications** remain out of scope; no placeholder screens were added.
5. **Approval threshold** is stored and surfaced but not yet used to auto-skip approval for claims below the threshold; the workflow currently requires an explicit approve action.
6. **Visual browser pass** was completed through the live Chrome CDP endpoint on `https://sysyah.local/app/settings`: four groups, all cards, the Features & Modules grid, and the Add user dialog rendered correctly with a clean console. See `06-test-plan.md` for the exact command and remaining manual checks. Screenshots: [`settings-root.png`](./settings-root.png), [`add-user-dialog.png`](./add-user-dialog.png).
7. **Approval audit** writes are best-effort. If the audit collection is unavailable, the configuration save still succeeds.

## 5. Definition of done check

| Requirement | Status |
| --- | --- |
| Organised Settings navigation | ✓ four groups, cards and deep links preserved |
| Independent per-company configuration | ✓ `tenants.configuration`, explicit versioning |
| Safe module toggles | ✓ core protection, dependency cascade, no data deletion |
| Independent transaction configuration | ✓ per-company flags, hidden legacy type |
| Centralised dependency enforcement | ✓ `capabilities.ts` + server guards |
| Per-company differences | ✓ tenant resolution and provider refresh |
| Company-specific roles and permissions | ✓ `users.tenants[].roles` + overrides |
| Backend enforcement | ✓ documents and expense claims; master data follow-up |
| Navigation reflects capabilities | ✓ `useCompanyConfiguration` flags in `App.tsx` |
| Existing data/history preserved | ✓ additive migration, legacy fallback |
| Existing workflows continue | ✓ regression suites and typecheck |
| New + regression tests | ✓ new unit/server/UI tests |
| Docs match implementation | ✓ docs 01–07 |
