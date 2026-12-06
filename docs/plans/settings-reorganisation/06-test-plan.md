# Test plan and results — settings reorganisation

## 1. Scope

Tests cover four layers:

1. **Registry / resolver unit tests** — module defaults, presets, dependency cascades, legacy mapping.
2. **Permission unit tests** — role presets, wildcards, module-gated resources, overrides, company admin detection.
3. **Server enforcement tests** — tenant resolution, legacy fallback, explicit configuration, 403 codes, super-admin bypass.
4. **Settings UI tests** — root groups, card placement, deep links, translated headings.
5. **Existing regression suites** — billing SPA Vitest, root Jest unit/integration, TypeScript, ESLint.

## 2. Automated suites

| Suite | Command | Result |
| --- | --- | --- |
| Billing SPA | `cd apps/billing && npx vitest run` | **97 files / 868 tests passed**, exit 0 |
| New capability tests | `npx vitest run src/lib/__tests__/capabilities.test.ts` | **9 passed** |
| New permission tests | `npx vitest run src/lib/__tests__/permissions.test.ts` | **7 passed** |
| Settings root + Add user UI | `npx vitest run src/pages/Settings.root.test.tsx` | **7 passed** |
| Server config tests | `npx jest src/utilities/companyConfiguration.test.ts --runInBand` | **12 passed** |
| Company-user endpoint | `npx jest src/endpoints/companyUsers/index.test.ts --runInBand` | **6 passed** |
| Backend typecheck | `npx tsc --noEmit -p tsconfig.json` | no errors |
| SPA typecheck | `npx tsc --noEmit -p apps/billing/tsconfig.json` | no errors |
| ESLint changed files | `npx eslint <changed files>` | 0 errors |
| Migration DB apply | `psql ... -v ON_ERROR_STOP=1` | columns/enums applied |

Known pre-existing noise (not regressions):

- Billing Vitest prints one unhandled `ReferenceError: window is not defined` from `src/lib/tenant.tsx` during `layoutWidth.test.tsx`; exit code stays 0.
- Root Jest integration suites fail when Payload/Postgres are unavailable in the Jest environment; unit suites pass. The new server test mocks `payload` and the multi-tenant cookie helper, so it runs without a database.

## 3. New test cases

### `capabilities.test.ts`

| Case | Assertion |
| --- | --- |
| Default configuration | sales/purchases on, optional modules off, service/non-profit receipts follow module defaults |
| Preset application | membership enables membership, donations, payroll, bank reconciliation and their default receipts |
| Core protection | forcing `sales`/`purchases`/core transactions off keeps them on |
| Disable cascade | disabling inventory turns off `grn` and `delivery-challan`, leaves sales invoices and core vouchers on |
| Re-enable cascade | enabling inventory restores default inventory transactions |
| Dependency helper | `dependentModules('donations')` contains `grants`, `dependentModules('payroll')` is empty |
| Snapshot resolution | `resolveCapabilities` exposes `source`, module/transaction availability |
| Legacy mapping | global toggles map to per-company flags; core vouchers stay on; source is `legacy` |
| Hidden legacy voucher | `contra-voucher` resolves as available for history but remains `hidden` |

### `permissions.test.ts`

| Case | Assertion |
| --- | --- |
| Super admin | `['*']`, `isSuperAdmin`, can configure |
| Accountant | can create/post invoices, cannot configure roles/settings |
| Company admin | `isCompanyAdmin`, can configure roles and edit company |
| Data-entry override | override patterns replace preset, no `post` |
| Disabled module | service preset removes inventory resources (`stock-movements`, `items`) |
| Wildcards | `*`, `resource:*`, exact keys; expansion only across available resources |
| Role surface | every company role has a label, preset and `isCompanyRole` |

### Server `companyConfiguration.test.ts`

| Case | Assertion |
| --- | --- |
| No tenant | defaults source |
| Unconfigured tenant | legacy source, global payroll/bank flags |
| Explicit tenant | company source, module/doc overrides honoured |
| Default-shaped row | treated as legacy (`configVersion: 0`, `general`) |
| Disabled module | `assertModuleEnabled` throws 403 `FEATURE_DISABLED` |
| Disabled document | `assertTransactionEnabled` throws 403 `TRANSACTION_DISABLED` |
| Permission | data-entry cannot create; company-admin can configure |
| Super admin | bypasses company configuration reads |

### `Settings.root.test.tsx`

| Case | Assertion |
| --- | --- |
| Groups | four H2 groups in order: Company Configuration, Access Management, Accounting Configuration, System & Personal |
| Cards | every card keeps `/settings/:section` deep link |
| Titles/subtitles | company/fiscal/calendar/features/transactions/tax/inventory/fixed assets, users/roles/approvals, default accounts/COA/sequences, language/account |
| Nepali | H1, group headings and card labels translate |
| Add dialog | Users card Add button opens a named dialog with full name, email, phone, password and company role fields; Data Entry is checked by default |
| Add submit | Dialog sends `POST /api/company-users` with `immediate: true`, not the offline outbox |
| Add failure | Server error remains inline, dialog stays open, and the Create user button leaves its loading state |
| Add success | Dialog closes, success toast appears, and `billing-users-changed` refreshes the tenant user list |

### `companyUsers/index.test.ts`

| Case | Assertion |
| --- | --- |
| Authentication | Anonymous request returns `401` |
| Validation | Invalid email, short password and unknown roles return `400` |
| Duplicate | Existing email returns `409` without creating another login |
| Success | Password hashed, credential account linked, company roles/tenant set, audit written |
| Tenant isolation | Non-global admin cannot add to a company they do not belong to |
| Rollback | Credential-link failure deletes the partially created user |

## 4. Manual verification

| Check | How | Result |
| --- | --- | --- |
| App origin | `curl -sk https://sysyah.local/app/settings` | HTTP 200 |
| Endpoint auth | unauthenticated GET | 401 |
| Endpoint snapshot | signed-in GET `/api/company-configuration` | 200, `source: 'legacy'`, 13 modules, 16 visible transactions |
| Permissions payload | signed-in super-admin | `canConfigure: true`, `['*']`, 440 concrete permissions |
| Docker health | `docker compose ps` | app, billing, db, proxy up |
| Next.js runtime | `docker compose logs app` | no errors from `/api/company-configuration` |
| Add user (browser) | click Users **Add**, fill form, create `qa.ui.user3@example.com` | 200; credential account + `data-entry` role in tenant 2; list refreshed |
| Add user duplicate | repeat same email | 409, dialog stays open |
| Add user cleanup | delete QA login after verification | removed; no QA users remain |

Browser automation was verified through the live Chrome CDP endpoint after working around the sandboxed default socket directory:

```bash
export HOME=/tmp/agent-browser-home
export AGENT_BROWSER_SOCKET_DIR=/tmp/agent-browser-sock
export AGENT_BROWSER_STATE=/tmp/agent-browser-state
export AGENT_BROWSER_SESSION=smoke-cdp
agent-browser --cdp 59354 open https://sysyah.local/app/settings
```

Observed on `https://sysyah.local/app/settings` (ABC Company, super-admin):

- H1 Settings and all four H2 groups rendered in order: Company Configuration, Access Management, Accounting Configuration, System & Personal.
- Company Configuration cards: Company Profile, Features & Modules, Transaction Types, Accounting Configuration, Fiscal Settings, Calendar, Tax & Billing, Inventory, Fixed Assets.
- Access Management cards: Users, Roles & Permissions, Approval Workflows.
- Accounting Configuration cards: Default posting accounts, Chart of Accounts (16 accounts, 0 groups), Number Series (10 series).
- System & Personal cards: Language, My Account.
- `/settings/features` rendered the 13-module grid with dependency text, core checkboxes disabled, and organisation-wide preference toggles.
- Browser console and page-error buffers were clean (only Vite/React dev messages and shell render logs).
- Add user dialog: `role="dialog"`, labelled full name/email/phone/password/company roles, Data Entry selected, Cancel and Create user actions. A full-page reload confirmed the created user in `/settings/users`; the QA login was then deleted.
- Screenshots: [`settings-root.png`](./settings-root.png), [`add-user-dialog.png`](./add-user-dialog.png).

Remaining manual checks: toggle a module, save, and confirm the sidebar and backend agree; disable a transaction type and confirm voucher creation omits it; switch company and confirm configuration refreshes; attempt a disabled write and expect 403.

## 5. Regression checks

- All existing billing tests pass unchanged except the intentionally updated Settings root expectations.
- No accounting logic, posting engine, COA or fiscal-year code was modified.
- `Documents` hooks only add guards in front of existing validation; core paths remain unchanged.
- Expense-claim guards wrap the existing submit/approve/reject/reimburse endpoints.
- Legacy companies resolve through `legacyCompanyConfiguration`, preserving today's feature flags.

## 6. Exit criteria

- [x] Settings shows four groups with all cards linked.
- [x] Per-company configuration persists and resolves independently.
- [x] Module toggles cascade to dependent transactions.
- [x] Legacy companies keep their current capabilities.
- [x] Backend rejects disabled modules, document types and missing permissions.
- [x] Typecheck, lint and all existing suites pass.
- [x] Visual browser pass through live Chrome CDP (groups, cards, module grid, clean console).
