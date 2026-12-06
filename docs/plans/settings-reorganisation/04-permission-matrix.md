# Permission matrix — company roles and actions

Source of truth: [`src/lib/permissions.ts`](../../../src/lib/permissions.ts).
Resolver: `resolveEffectivePermissions({ globalRole, companyRoles, capabilities, roleOverrides })`.
Enforcement: `assertPermission()` / `assertModuleEnabled()` in [`src/utilities/companyConfiguration.ts`](../../../src/utilities/companyConfiguration.ts).

## 1. Actions

`PERMISSION_ACTIONS`:

```text
view, create, edit, delete, submit, approve, reject, post, reverse, export, configure
```

A permission key is always `resource:action`, e.g. `sales-invoice:post`, `roles:configure`.

Patterns support wildcards:

| Pattern | Grants |
| --- | --- |
| `*` | everything |
| `*:view` | view on every resource |
| `sales-invoice:*` | every action on sales invoices |
| `sales-invoice:post` | exactly one action |

`availableResources(capabilities)` removes resources whose module/transaction is disabled. Special areas are mapped to their owning module:

| Special area | Owning module |
| --- | --- |
| `expense-claims` | `expenses` |
| `fixed-assets` | `fixedAssets` |
| `bank-statements` | `bankReconciliation` |
| `members` | `membership` |
| `items`, `stock-movements` | `inventory` |
| `company`, `users`, `roles`, `settings`, `reports`, `audit`, `approvals`, `parties`, `documents`, `journal-entries` | always available |

## 2. Global roles

| Role | Data | Approval | Configuration | Notes |
| --- | --- | --- | --- | --- |
| `super-admin` | all | all | all | Unrestricted; bypasses company reads |
| `admin` | all | all | all | Treated as super-admin |
| `central-exec` | view/export all | — | `company:configure`, `roles:configure`, `users:view` | Organisation-wide configuration |
| `central-treasurer` | all data actions | approve/reject | `users:view`, `roles:view` | Cross-company accounting |
| `central-auditor` | view/export all | — | `audit:view` | Read-only + audit |
| `illaka-chair` | all data actions | — | `company:edit` | Company chairperson |
| `illaka-treasurer` | all data actions | — | `company:edit` | Company treasurer |
| `illaka-secretary` | view/create/edit/delete/submit/export | — | `company:edit` | No posting/approval |
| `illaka-accountant` | view/create/edit/delete/submit/post/reverse/export | — | — | Records and posts |
| `illaka-member-officer` | view/create/edit/submit/export | — | — | Members and receipts |
| `viewer` | view/export all | — | — | Read-only |
| `user` | none | — | — | No billing access |

## 3. Company roles

Assigned per company on `users.tenants[].roles`. A user may hold different roles in different companies.

| Role | View | Create | Edit | Delete | Submit | Post | Reverse | Approve | Reject | Export | Configure |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tenant-admin` (legacy) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `tenant-viewer` (legacy) | ✓ | — | — | — | — | — | — | — | — | ✓ | — |
| `company-admin` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `accountant` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | ✓ | — |
| `manager` | ✓ | — | — | — | — | — | — | ✓ | ✓ | ✓ | — |
| `data-entry` | ✓ | ✓ | ✓ | — | ✓ | — | — | — | — | — | — |
| `inventory-manager` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | ✓ | — |
| `auditor` | ✓ | — | — | — | — | — | — | — | — | ✓ | — |

Additional notes:

- `inventory-manager` is limited to inventory-related resources: `inventory`, `items`, `stock-movements`, `grn`, `delivery-challan`, `purchase-order`, `purchase-invoice`, plus `reports:view` and `reports:export`.
- `accountant`, `data-entry` and `inventory-manager` grant data actions across the **available** resources only. If a module is disabled, its resources disappear from the resolved set.
- `auditor` and `tenant-viewer` also receive `audit:view` only when their preset includes it (`auditor` does).
- `company-admin` and legacy `tenant-admin` set `isCompanyAdmin = true`, so `canConfigureCompany()` returns true for their own company.
- `super-admin`/`admin` bypass company configuration reads and always resolve `['*']`.

## 4. Overrides

`tenants.configuration.rolePermissions` stores per-company overrides:

```json
{
  "accountant": ["sales-invoice:view", "sales-invoice:create", "sales-invoice:post"],
  "data-entry": ["sales-invoice:view", "sales-invoice:create"]
}
```

Resolution rules:

1. If a role has an override array, it **replaces** that role's preset patterns entirely.
2. Global role patterns are added first, then company-role patterns.
3. Wildcards are expanded against `availableResources(capabilities)`.
4. `isSuperAdmin` is true for global `super-admin`/`admin`.
5. `isCompanyAdmin` is true when any resolved preset has `configure: true`, or the role is `company-admin`/`tenant-admin`.

The Settings Roles & Permissions section edits this JSON via the same normaliser used by PATCH, so invalid/unknown resources are filtered before saving.

## 5. Backend enforcement points

| Endpoint | Required module | Required permission |
| --- | --- | --- |
| `POST /documents` (create) | document's module | `<docType>:create` |
| `PATCH /documents/:id` | document's module | `<docType>:edit` |
| `POST /documents/:id/post` | document's module | `<docType>:post` |
| `POST /documents/:id/void` | document's module | `<docType>:reverse` |
| `POST /expense-claims/:id/submit` | `expenses` | `expense-claims:create` |
| `POST /expense-claims/:id/approve` | `expenses` | `expense-claims:approve` |
| `POST /expense-claims/:id/reject` | `expenses` | `expense-claims:reject` |
| `POST /expense-claims/:id/reimburse` | `expenses` | `expense-claims:post` |
| `Items` create/update/delete | `inventory` | `items:create`/`edit`/`delete` |
| `Members` create/update/delete | `membership` | `members:create`/`edit`/`delete` |
| `FixedAssets` create/update/delete | `fixedAssets` | `fixed-assets:create`/`edit`/`delete` |
| `PATCH /company-configuration` | — | `canConfigureCompany` |
| `POST /company-users` | — | `users:create`; non-global admins must belong to the target company |

All guards skip when `req.user` is absent or `SEED_LOCAL=true`; the DB layer and existing collection `access` functions still apply.

## 6. Company isolation

- `companyRolesForUser(user, tenantId)` reads only the row whose `tenant` matches the active company.
- `requestTenantId` never falls back to another user's tenant; it uses the explicit request, `req.context.tenant`, `x-tenant`, cookie, then the user's own first assigned tenant.
- The multi-tenant plugin's `scopedRead/Create/Update/Delete` remain in force; permission checks are an additional gate, not a replacement.
- A parent company does not inherit permissions from a child and vice versa.
- Switching the active company refreshes `/company-configuration` and re-resolves the sidebar in `App.tsx`.

## 7. Failure semantics

| Situation | Result |
| --- | --- |
| Not signed in | `401 Unauthorized` |
| Module disabled | `403 { code: 'FEATURE_DISABLED' }` |
| Document type disabled | `403 { code: 'TRANSACTION_DISABLED' }` |
| Missing action permission | `403 { code: 'PERMISSION_DENIED' }` |
| Invalid configuration payload | `400` with validation messages |
| Audit write fails | Save still succeeds; audit is best-effort |

403 capability errors are normal HTTP responses, so the billing SPA's offline outbox never queues them as retryable writes.
