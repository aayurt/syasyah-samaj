# Dependency matrix — modules, transactions and settings areas

Source of truth: [`src/lib/capabilities.ts`](../../../src/lib/capabilities.ts) (`MODULES`, `TRANSACTIONS`, `dependentModules`, `withModuleEnabled`).

## 1. Module dependencies

A module can be enabled but unavailable when a dependency is disabled. `resolveModules()` reports:

```ts
{ key, label, enabled, available, reason, missingDependencies }
```

`reason` is one of `core`, `disabled`, `dependency`, `module-disabled`, `module-unavailable`, `enabled`.

| Module | Depends on | Core | Default (general) |
| --- | --- | --- | --- |
| `sales` | — | yes | on |
| `purchases` | — | yes | on |
| `inventory` | `sales`, `purchases` | — | on |
| `fixedAssets` | `purchases` | — | on |
| `expenses` | — | — | on |
| `bankReconciliation` | — | — | off |
| `payroll` | — | — | on |
| `membership` | — | — | on |
| `donations` | — | — | on |
| `grants` | `donations` | — | off |
| `projectAccounting` | — | — | off |
| `costCentres` | — | — | off |
| `departments` | — | — | off |

`dependentModules('donations')` → `['grants']`; `dependentModules('sales')` → `['inventory']`; `dependentModules('payroll')` → `[]`.

## 2. Transactions by module

`enabled` comes from the saved flag; `available = enabled && moduleAvailable`.

| Transaction | Module | Core | Default | Hidden |
| --- | --- | --- | --- | --- |
| `sales-quote` | sales | — | on | — |
| `sales-order` | sales | — | on | — |
| `sales-invoice` | sales | — | on | — |
| `credit-note` | sales | — | on | — |
| `purchase-order` | purchases | — | on | — |
| `purchase-invoice` | purchases | — | on | — |
| `debit-note` | purchases | — | on | — |
| `grn` | inventory | — | on | — |
| `delivery-challan` | inventory | — | on | — |
| `receipt-voucher` | sales | yes | on | — |
| `payment-voucher` | purchases | yes | on | — |
| `journal-voucher` | sales | yes | on | — |
| `contra` | sales | yes | on | — |
| `contra-voucher` | sales | yes | on | yes (legacy) |
| `petty-cash-voucher` | expenses | — | on | — |
| `membership-receipt` | membership | — | on | — |
| `donation-receipt` | donations | — | on | — |

Rules:

- Disabling a module force-disables its non-core transactions (`normaliseCompanyConfiguration`).
- Re-enabling a module restores its default-enabled transactions **only** when the caller uses `withModuleEnabled` / preset application. A raw PATCH with explicit `false` values keeps them off.
- Core transactions cannot be disabled by any configuration.
- `contra-voucher` resolves as available for posted history but stays `hidden: true`, so creation menus omit it.

## 3. Settings areas by module

Each Settings card or navigation entry is shown only when its module is available.

| Settings area / nav entry | Module / capability |
| --- | --- |
| Company Profile, Fiscal Settings, Calendar, Accounting Configuration | always |
| Features & Modules, Transaction Types | always (they are the configuration surface) |
| Tax & Billing | always; non-profit VAT hint uses `isNonProfit` |
| Inventory | `inventory` |
| Fixed Assets + Fixed Asset Summary + Depreciation Schedule | `fixedAssets` |
| Expenses / Expense Claims | `expenses` |
| Bank Management + bank statements | `bankReconciliation` |
| Payroll + registers | `payroll` (`payrollEnabled` in legacy) |
| Members, Membership Types, Membership Fee Collection | `membership` |
| Donations + Donation Summary | `donations` |
| Grants | `grants` (requires donations) |
| Projects, cost centres, departments | matching module |
| Chart of Accounts | `coaUnifiedUi` / `coaLegacyUi` (existing, not module-gated) |

`App.tsx` nav items carry a `feature` key resolved by `useCompanyConfiguration().isModuleEnabled`, with legacy `payrollEnabled`/`bankReconciliationEnabled` still honoured through the fallback configuration.

## 4. Preset matrix

| Module | general | trading | service | non-profit | membership | other |
| --- | --- | --- | --- | --- | --- | --- |
| sales | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| purchases | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| expenses | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| inventory | — | ✓ | — | — | — | — |
| fixedAssets | — | ✓ | ✓ | — | — | — |
| bankReconciliation | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| payroll | — | — | — | — | ✓ | — |
| membership | — | — | — | ✓ | ✓ | — |
| donations | — | — | — | ✓ | ✓ | — |
| grants | — | — | — | ✓ | — | — |
| projectAccounting | — | — | ✓ | — | — | — |
| costCentres | — | — | — | — | — | — |
| departments | — | — | — | — | — | — |

Application rules:

1. The user explicitly picks a type or toggles a module in Settings.
2. `applyPreset(type)` produces a complete configuration, including default transactions and approval defaults.
3. The PATCH endpoint normalises the result, so core modules/transactions stay on and disabled modules force their transactions off.
4. `configPreset` records the chosen preset; `configVersion` increments.
5. Nothing is deleted: disabling a module only hides/denies future use, while posted documents and entries remain readable.

## 5. Dependency enforcement

`withModuleEnabled(config, key, enabled)`:

1. Copies the configuration.
2. Sets the module flag (core modules stay on).
3. When disabling, disables dependent modules recursively and their non-core transactions.
4. When enabling, applies the module's default transaction flags (core transactions stay on).
5. Returns a normalised configuration.

Server guards call `assertModuleEnabled` before the transaction guard, so a request for an inventory document in a company without inventory fails with `FEATURE_DISABLED` (module) rather than a confusing document error.

## 6. Additive safety rules

- Adding a module requires: a `MODULES` entry, any transactions in `TRANSACTIONS`, a Settings switch, a nav feature flag, and a server guard where the module owns write endpoints.
- Adding a transaction requires: a `TRANSACTIONS` entry with its module, a `TRANSACTION_FIELD_NAMES` mapping, a `tenants.configuration.transactions` column, and guard coverage in the document endpoint that creates/posts it.
- Adding a company role requires: `COMPANY_ROLES`, `ROLE_LABELS`, `COMPANY_ROLE_PRESETS`, `users.tenants[].roles` options, and a migration enum value.
- Never add UI-only gating. If a toggle hides a workflow, the corresponding backend path must reject it with the same condition.
