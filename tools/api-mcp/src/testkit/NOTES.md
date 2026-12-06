# Testkit — implementation notes

Test-data factory for the Syasyah Samaj API-MCP package. It creates disposable,
fully-registered organisations **through the application APIs only** (never SQL
inserts) and can preview/execute their removal. Contract:
[`contract.ts`](./contract.ts) (owner: Lead — do not edit).

Entrypoint: `import { testkit } from './src/testkit/index.js'` — a
`TestkitApi` object with `createBaseline`, `previewCleanup`, `cleanupOrganization`,
`listBaselines`, `baselineSpec`.

## Files

| File | Purpose |
| --- | --- |
| `index.ts` | `testkit` implementation (baseline creation, cleanup, persistence, exports) |
| `spec.ts` | the six `BASELINE_SPECS`, deterministic names/codes/slugs/admin emails, marker helpers |
| `accounts.ts` | semantic account resolution (`ACCOUNT_MATCHERS` → `accounts` map) and opening-balance pair selection |
| `manual-coa.ts` | minimal 9-group / 17-account chart used if `/gl-accounts/seed-defaults` fails |
| `cleanup-plan.ts` | tenant collection list, delete order, eligibility rules, execution guards |
| `persist.ts` | `.state/baselines.json` persistence used by `listBaselines()` |

## Live-verified creation flow (2026-12-04, local app)

All six kinds were created end to end against `https://sysyah.local`. Each org
took 90–125 s (the app is slow; `REQUEST_TIMEOUT_MS` inside the testkit is 45 s).

| Step | Request | Verified payload / response |
| --- | --- | --- |
| 1. Organisation | `POST /tenants` | `{name, code, slug, type:'central', active:true, enabled:true, allowSubCompanies:false, isNonProfit, vatEnabled, configuration:{organisationType, modules:{...}}}` → document. **`slug` is required** (400 without it). |
| 2. Company admin | `POST /company-users` | `{tenantId, email, name, password:'MCP-Test-Passw0rd!', roles:['company-admin']}` → `{user:{...}}` (not `{doc}`). Emails are **globally unique**. |
| 3. Fiscal year | `POST /fiscal-years` | `{tenant, bs_year:2082, startDate:'2025-07-17', endDate:'2026-07-16', status:'active', isActive:true}`; `label` is generated (`2082-83`). |
| 4. Chart of accounts | `POST /gl-accounts/seed-defaults` | `{tenant:<numeric>}` → 27 accounts + 25 groups. Used because `/initialize-chart` is broken (see Defects). Results are re-listed and matched, never assumed. |
| 5. Semantic accounts | `GET /gl-accounts` | Resolves 15 of the 17 contract keys; see Limitations. |
| 6. Tax type | `POST /tax-types` | `{code, name, nature:'additive', rate:13, salesAccount, purchaseAccount, active:true, tenant}` for VAT kinds, `rate:0` Exempt for non-VAT kinds. `nature` is mandatory. |
| 7. Parties | `POST /parties` | `{type:'customer'|'vendor', name, email, tenant}`. The field is `vendor`, not `supplier`. |
| 8. Items | `POST /items` | `{code, name, unit, itemType:'inventory'|'non-inventory', valuationMethod, salePrice, purchasePrice, tenant}` — **only when the inventory module is enabled** (see Defects). |
| 9. Opening balances | `POST /opening-balances` (drafts) → `POST /opening-balances/approve` → `POST /opening-balances/post` | balance-sheet pair: debit cash/bank/AR/inventory, credit capital/retained earnings/AP. Post returns `{posted:true, journalId, status}`; the testkit re-reads the journal entry to verify `postedJournalEntryId`. |
| 10. Provenance | in-process | Every created document is registered via `registerCreated()` in `.state/registry.json`; the full result is saved by `saveBaseline()` in `.state/baselines.json`. |

Results of the six live runs (kind → tenant id, code, tax type, parties,
opening-balance JE; tracked/service items only where inventory is on):

| Kind | Tenant | VAT | Tax type | Parties | Items | Opening JE |
| --- | --- | --- | --- | --- | --- | --- |
| normal-business | 535 `MCP-TEST-NB-VERIFYRUNA1` | 13% id 30 | id 30 | 61/62 | 21/22 | 1169 |
| non-profit | 536 `MCP-TEST-NP-VERIFYRUNA1` | Exempt 0% | id 31 | 63/64 | — | 1170 |
| vat-registered | 537 `MCP-TEST-VR-VERIFYRUNA1` | 13% | id 32 | 65/66 | — | 1171 |
| non-vat | 539 `MCP-TEST-NV-VERIFYRUNA1` | Exempt 0% | id 33 | 67/68 | — | 1172 |
| inventory-enabled | 540 `MCP-TEST-IE-VERIFYRUNA1` | 13% | id 34 | 69/70 | 23/24 | 1173 |
| inventory-disabled | 542 `MCP-TEST-ID-VERIFYRUNA1` | 13% | id 35 | 71/72 | — | 1174 |

Names, codes, slugs and admin emails are deterministic for a `(kind, runId)`
pair, and all carry the `MCP-TEST` marker (`MCP-TEST-<KIND>-<TOKEN>`), which the
cleanup eligibility rules require.

## Defects found in the application (live evidence)

1. **`POST /gl-accounts/initialize-chart` and `POST /opening-balances/save-wizard`
   reject the tenant.** Both return `400 {"error":"The following field is invalid:
   Tenant"}` because `resolveScopedTenant()` in `src/access/tenantScoped.ts`
   returns `String(explicit)` and the relationship column is numeric. The
   testkit falls back to `POST /gl-accounts/seed-defaults` (numeric tenant) and
   `POST /opening-balances` drafts, and records a warning. Reproduced for all
   six baselines.
2. **Items require the inventory module even for `itemType:'non-inventory'`.**
   `POST /items` → `403 "The Inventory module is turned off for this company.
   Enable it in Settings → Features & Modules to use this feature."`. Profiles
   without `modules.inventory` therefore skip items (with a warning) instead of
   emitting two expected failures.
3. **Company-admin emails are unique across the whole installation.** Reusing
   one `runId` for several kinds made the second `POST /company-users` return
   `409 "A user with this email already exists."`. Fixed by putting the kind in
   the address: `mcp-test+<kind>-<token>-admin@example.test`. Callers should
   still use a different `runId` per baseline when they need fresh admins.
4. **Cleanup tenant reads must not carry a tenant context.** `GET /tenants/:id`
   and `DELETE /tenants/:id` are called with `{tenantId:null, omitTenantQuery:true}`;
   every tenant-scoped child collection is filtered with
   `where[tenant][equals]=<id>` (see next note).

## List-response shape (saved us from a silent bug)

Payload in this app returns pagination **at the top level** of list responses:
`{ docs, totalDocs, limit, page, totalPages, hasNextPage }`. An earlier version
of `countTenantCollection()` read `data.pagination.totalDocs`, which silently
reported every collection as empty even though the rows existed. It now accepts
both shapes, and the unit test fixture mirrors the live top-level shape.

Bracket `where[field][equals]=` is the reliable filter form; the JSON
`where={...}` form is ignored by the deployed build, and `whereQuery()` cannot
express `and` arrays. Load-bearing filters therefore use one equality per
request and filter in JS when necessary.

## Cleanup semantics (public API)

- `previewCleanup(client, {tenantId})` returns a `CleanupPlan` with
  `eligible`/`blockedReasons`, per-collection `docs` counts (15 collections),
  `totalRecords`, `usersToDetach` and notes. It is always a dry run.
- `cleanupOrganization(client, {tenantId, execute})` adds the execution guards:
  `execute===true` **and** `config.safety.allowDestructive` **and**
  `config.safety.allowCleanupExecute` **and** `environment !== 'production'`;
  otherwise it returns a dry-run plan whose `blockedReasons` explain why.
- Eligibility: the organisation must exist, be registered in the provenance
  registry, contain the `MCP-TEST` marker in name/code, and any sub-companies
  must themselves be registered + marked. Execution is capped by
  `config.safety.maxCleanupOrganizations` (default 5).
- Execution deletes children in dependency order (`documents` →
  `journal-entries` → `stock-movements` → `opening-balances` → … →
  `gl-accounts` → `account-groups` → `fiscal-years`), detaches users (never
  deletes them) by rewriting their `tenants` links, deletes the tenant last,
  writes an audit file `logs/cleanup-<timestamp>.json`, and removes registry
  entries plus the persisted baseline on success.
- `membership-types` is a **global** collection without a tenant column: it is
  reported as 0 with a note and never deleted automatically.

Verified live while the `.env` flags are off:

```
GUARD_CHECK {"dryRun":true,"eligible":false,
 "blockedReasons":["API_MCP_ALLOW_DESTRUCTIVE is not enabled; destructive operations are blocked.",
                   "API_MCP_CLEANUP_EXECUTE is not enabled; cleanup execution is blocked."]}
```

A partial execution was observed with the gates flipped in-memory (scratch run
only): for tenant 535 it deleted 18 GL accounts, 25 account groups and 1 fiscal
year and detached user 309 (44 records total in the plan) before the shared app
became saturated and `DELETE /tenants/535` timed out (502). The failure was
recorded in the plan/audit and did not abort the run; the tenant row remains,
which is why the create-only stages are safe to verify but deletion should be
re-run later.

## Limitations / open points

- **15 of 17 semantic keys resolve** against the seeded chart. `purchaseExpense`
  (code 5002) and `vatInput` (code 2102) are absent from
  `defaultChartOfAccounts`; the manual fallback chart covers them. Baselines
  still succeed because opening balances only need the resolved
  cash/asset + capital/equity pair.
- Items have no `inventoryAccount`/`cogsAccount` fields in the current schema,
  so those cannot be wired by the testkit.
- Only the inventory-enabled profile can currently own items (see Defect 2).
- Non-VAT profiles still get an Exempt 0% tax type — deliberate, so sales/purchase
  tax fields have a valid id.
- `.state/registry.json` and `.state/baselines.json` currently still reference
  the scratch organisations from the live verification runs (they were not all
  deleted because execution was interrupted). Tenants 535 and 536 have no child
  rows left but their tenant rows remain; 537, 539, 540, 542 still have
  accounts/groups/FY/JE/OB/parties/tax types. They are all registered and
  `MCP-TEST`-marked, so `testkit.cleanupOrganization({execute:true})` removes
  them once `API_MCP_ALLOW_DESTRUCTIVE=1` and `API_MCP_CLEANUP_EXECUTE=1` are set
  (and the app is quiet — deletes take ~5 s each on the local container).
- `ACCOUNT_MATCHERS` is name/code based: a chart that renames every account
  without codes would resolve fewer keys; warnings are emitted when a critical
  key is missing.

## Tests

```
cd tools/api-mcp
npx vitest run tests/testkit tests/db
npx tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext \
  --strict --skipLibCheck src/testkit/index.ts src/db/index.ts
```

`tests/testkit/*` covers spec determinism/markers, semantic account resolution
(exact code beats name, soft-deleted/non-postable excluded, balance-sheet pair
selection), cleanup ordering/eligibility/guards and `previewCleanup` against a
fake client — no network, no state writes except a registry entry that is
removed in `afterAll`.
