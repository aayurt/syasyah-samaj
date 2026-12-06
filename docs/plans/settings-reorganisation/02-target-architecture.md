# Target architecture — modular company configuration

Status: implemented (see [07-implementation-summary.md](./07-implementation-summary.md)).
Scope: Settings experience, company capabilities, company roles and backend enforcement.

## 1. Design goals

1. Configuration is **company-scoped**. Central (parent) and each Illaka (child) resolve their own modules, document types, roles and approval rules.
2. A single **capability registry** is the only source of truth for module/document metadata.
3. A single **permission engine** is the only source of truth for permissions and role presets.
4. Modules and document types are **enforced server-side**; the UI merely hides what the backend already rejects.
5. Companies with no stored configuration keep **exactly today's capabilities** (legacy fallback), so existing data and workflows are untouched.
6. Navigation is derived from resolved capabilities, not from a second list of hardcoded conditions.

## 2. Four layers

| Layer | What it controls | Stored on | Read by |
| --- | --- | --- | --- |
| **1. Company configuration** | Organisation type, enabled modules | `tenants.configuration` | `/api/company-configuration`, navigation, server guards |
| **2. Transaction configuration** | Which document types may be created/posted | `tenants.configuration.transactions` | Voucher menus, document hooks, posting endpoints |
| **3. Roles & permissions** | Company-specific role assignments and per-company overrides | `users.tenants[].roles`, `tenants.configuration.rolePermissions` | Permission resolver, server endpoints, Settings → Roles |
| **4. Personal preferences** | Language, Nepali digits/words, contextual guidance | Global `billing-settings` | Settings → Language and Features (organisation-wide preferences) |

Layer 4 deliberately remains organisation-wide: language and display preferences are personal/global, not accounting policy. Layer 1 approval rules are company-scoped and stored with the company configuration.

## 3. Modules and document types

The registry lives in [`src/lib/capabilities.ts`](../../../src/lib/capabilities.ts) and is imported by both the Payload backend and the billing SPA through the `@shared` alias.

- 13 modules: `sales`, `purchases`, `inventory`, `fixedAssets`, `expenses`, `bankReconciliation`, `payroll`, `membership`, `donations`, `grants`, `projectAccounting`, `costCentres`, `departments`.
- 17 document types (16 visible + legacy `contra-voucher`), each linked to a module.
- `sales` and `purchases` are core modules. `receipt-voucher`, `payment-voucher`, `journal-voucher`, `contra` and legacy `contra-voucher` are core transactions.
- Optional modules default off; `inventory`/`fixedAssets` are on for the general/trading presets but remain independent toggles.
- A module with a disabled dependency is **enabled but unavailable**, with `reason: 'dependency'` and `missingDependencies`.

## 4. Organisation presets

`presetModuleFlags(type)` starts from a safe baseline (sales, purchases, expenses) and enables the type-specific set. Presets are applied only on explicit user action in Settings → Features & Modules; they never run implicitly during migration.

| Type | Additional modules |
| --- | --- |
| `general` | bank reconciliation |
| `trading` | inventory, fixed assets, bank reconciliation |
| `service` | fixed assets, bank reconciliation, project accounting |
| `non-profit` | donations, grants, membership, bank reconciliation |
| `membership` | membership, donations, bank reconciliation, payroll |
| `other` | none beyond the safe baseline |

## 5. Resolution flow

```
Request ──► requestTenantId(req, explicit)
              ├─ explicit query/param
              ├─ req.context.tenant
              ├─ x-tenant header
              ├─ multi-tenant cookie
              └─ first tenant assigned to the user
           │
           ▼
     getCompanyConfiguration(payload, tenantId)
           ├─ tenants.configuration has data? ──► normalise + apply preset
           └─ otherwise ─────────────────────► legacyCompanyConfiguration(billing-settings)
           │
           ▼
     resolveCapabilities(config, source)
           ├─ resolveModules: enabled + dependency availability
           └─ resolveTransactions: document availability
           │
           ▼
     resolveEffectivePermissions({globalRole, companyRoles, capabilities, roleOverrides})
           │
           ▼
     Navigation · Settings · API guards
```

`configurationFromTenant` treats a row as "configured" only when `configVersion > 0`, a non-`general` organisation type, or any explicit module/transaction/role/approval data is present. A default-shaped row (`organisationType: 'general'`, `configVersion: 0`, empty groups) deliberately falls back to legacy behaviour.

## 6. Server enforcement

[`src/utilities/companyConfiguration.ts`](../../../src/utilities/companyConfiguration.ts) exports:

- `requestTenantId(req, explicit?)` — tenant resolution described above.
- `getCompanyConfiguration(payload, tenantId?)` / `getRequestCompanyConfiguration(req, explicit?)` — resolves and caches the global settings read per Payload instance.
- `assertModuleEnabled(payload, tenantId, moduleKey)` — 403 `FEATURE_DISABLED`.
- `assertTransactionEnabled(payload, tenantId, transactionKey)` — 403 `TRANSACTION_DISABLED`.
- `assertPermission(payload, user, tenantId, resource, action)` — 401 when unauthenticated, 403 `PERMISSION_DENIED`.
- `effectivePermissionsForUser`, `companyRolesForUser`, `canConfigureCompany`, `saveCompanyConfiguration`.
- `clearCompanyConfigurationCache()` — used by tests/seeds.

Enforcement is currently wired into:

| Area | Guard |
| --- | --- |
| `Documents` create/update | Transaction type + `create`/`edit` permission |
| `POST /documents/:id/post` | Transaction type + `post` permission |
| `POST /documents/:id/void` | Transaction type + `reverse` permission |
| `POST /expense-claims/:id/submit` | Expenses module + `expense-claims:create` |
| `POST /expense-claims/:id/approve` | Expenses module + `expense-claims:approve` |
| `POST /expense-claims/:id/reject` | Expenses module + `expense-claims:reject` |
| `POST /expense-claims/:id/reimburse` | Expenses module + `expense-claims:post` |
| `Items` create/update/delete | `inventory` module + `items:create`/`edit`/`delete` |
| `Members` create/update/delete | `membership` module + `members:create`/`edit`/`delete` |
| `FixedAssets` create/update/delete | `fixedAssets` module + `fixed-assets:create`/`edit`/`delete` |
| `GET/PATCH /api/company-configuration` | Authentication; PATCH additionally requires `canConfigureCompany` |
| `POST /api/company-users` | Authentication, `users:create` in the target company, tenant membership for non-global admins |

Requests without `req.user` and seed runs (`SEED_LOCAL=true`) bypass enforcement so migrations and seeds keep working. 403 capability errors are returned as normal API errors and are not queued by the offline outbox.

## 7. API

### `GET /api/company-configuration?tenant=<id>`

Returns:

```json
{
  "tenantId": "10",
  "source": "company | legacy | defaults",
  "organisationType": "trading",
  "configuration": { "modules": {}, "transactions": {}, "rolePermissions": {}, "approvalRules": {} },
  "modules": [{ "key": "inventory", "enabled": true, "available": true, "reason": "enabled" }],
  "transactions": [{ "key": "sales-invoice", "enabled": true, "available": true }],
  "permissions": { "patterns": [], "permissions": [], "roles": [], "isSuperAdmin": false, "isCompanyAdmin": true },
  "canConfigure": true,
  "organisationTypes": [],
  "rolePresets": { "global": [], "company": [] }
}
```

### `POST /api/company-users`

Body:

```json
{
  "tenantId": "10",
  "name": "Sita Sharma",
  "email": "sita@example.com",
  "phoneNumber": "+9779800000000",
  "password": "temporary-password",
  "roles": ["data-entry"]
}
```

- Requires an authenticated user with `users:create` in the target company. Non-global admins must also belong to that company.
- Creates the user with Better Auth's server-side password hashing and credential-account linking, then assigns `tenants[]` roles and the singular `tenant` field.
- Validates name, email, password length and known company roles; duplicate email returns `409`.
- Deletes the newly created login if credential linking or role assignment fails.
- Writes an `audit-logs` row best-effort.
- Returns `{ user: { id, name, email, phoneNumber, roles, tenant } }`.

### `PATCH /api/company-configuration`

Body: `{ "tenant": 10, "configuration": { ... }, "preset": "trading" }`.

- Requires `canConfigureCompany` (super-admin, admin, `company-admin`, or legacy `tenant-admin`).
- Normalises and validates the payload; core modules/transactions cannot be disabled.
- Persists `configuration`, `configPreset`, `configVersion`, `configUpdatedAt`, `configUpdatedBy`.
- Writes an `audit-logs` row best-effort (never fails the save because audit storage is unavailable).
- Returns the new snapshot plus validation warnings.

## 8. Navigation and Settings UI

`Settings.tsx` uses four groups:

1. **Company Configuration** — Company Profile, Features & Modules, Transaction Types, Accounting Configuration, Fiscal Settings, Calendar, Tax & Billing, Inventory, Fixed Assets.
2. **Access Management** — Users, Roles & Permissions, Approval Workflows.
3. **Accounting Configuration** — Default posting accounts, Chart of Accounts, Number Series.
4. **System & Personal** — Language, My Account.

Features & Modules contains the per-company module grid plus organisation-wide display preferences (simplified invoice, demo seed, Nepali digits/words, contextual guidance). Transaction Types shows the resolved document list with core/hidden badges and module dependency reasons. Roles & Permissions edits the selected company role overrides. Users lists users assigned to the active company and links to the admin user screen.

The Users panel lists only people assigned to the active company and exposes an **Add** button that opens an in-app dialog. The dialog sends `POST /api/company-users` immediately (not through the offline outbox), assigns the selected company roles, shows server validation errors inline, and refreshes the list after success. Managing existing users and deleting accounts still links to Payload Admin.

The sidebar feature flags in `App.tsx` are computed from `useCompanyConfiguration()` (`isModuleEnabled`) plus `coaUnifiedUi`; there is no second feature list.

## 9. Backward compatibility

- No columns are rewritten by the migration; all new columns are nullable.
- A legacy company resolves payroll from `payrollEnabled`, bank reconciliation from `bankReconciliationEnabled`, and document types from `transactionTypeToggles`.
- Core modules/transactions always resolve as enabled.
- Posted journal entries, documents and fiscal-year history are never touched.
- Presets require a user action and are recorded by `configPreset`, `configVersion` and the audit log.
- New company roles are added to the enum; legacy `tenant-admin`/`tenant-viewer` remain valid.
