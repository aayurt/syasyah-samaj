# Regression Runs and Confirmed Defects

This page records what was actually executed against the local Syasyah Samaj
stack, not what the suites are expected to do. Raw evidence for every run is in
`reports/<runId>/report.json` and `report.md`.

- Application: `https://sysyah.local` (local Docker stack, PostgreSQL 16 on
  `localhost:5433`)
- Application git commit: `4325e39687959e97a4dc6aa70bc753bf4b919a00`
- Toolkit: `tools/api-mcp` (standalone Node package, not part of the pnpm
  workspace)
- Run date: 2026-12-04 UTC (2026-12-05 Asia/Kathmandu)
- Environment flag: `API_MCP_ENV=test`, `API_MCP_ALLOW_DESTRUCTIVE=1` for
  scenario runs; cleanup execution left disabled.

## Latest verified runs

| Run id | Suite | Scenarios | Checks | Failed | Result |
| --- | --- | --- | --- | --- | --- |
| `lead-full-1` | `full` | 9/9 | 421 | 0 blocking (17 low observations) | **passed** |
| `lead-accounting-5` | `accounting` | 5/5 | 391 | 0 blocking (17 low observations) | **passed** |
| `lead-security-5` | `security` | 3/3 | 21 | 0 | **passed** |
| `lead-smoke-16` | `smoke` | 3/3 | 111 | 0 blocking (4 low observations) | **passed** |
| vitest (`tests/validation`, `tests/testkit`, `tests/db`) | unit/integration | 12 files | 169 passed, 2 skipped | 0 | **passed** |
| `scripts/mcp-stdio-smoke.ts` | MCP stdio transport | — | 74 tools listed, handshake + read-only calls | 0 | **passed** |

`full` covers: basic organisation setup, basic accounting cycle, sales and
payment, purchase and payment, multi-company isolation, fiscal-year transition,
non-profit organisation, negative testing, and the RBAC permission matrix.

Reproduce any run:

```bash
cd tools/api-mcp
API_MCP_ALLOW_DESTRUCTIVE=1 npx tsx src/cli.ts run full --run-id=local-full-1
npx vitest run
node --import tsx scripts/mcp-stdio-smoke.ts
```

## Severity policy

A scenario fails only for failed checks of severity `critical`, `high` or
`medium`. Failed `low`/`info` checks are persisted as `observations` and shown
in the Markdown report, because they describe known application limitations or
review items rather than blocked business behaviour. They are never silently
dropped: `checksFailed` in the report counts them and each one keeps its
expected/actual values.

## Confirmed application defects (open)

### D1 — Multi-tax documents cannot be posted (critical) — **fixed**

`POST /api/documents/:id/post` returned
`400 Tax "additive" on this voucher references an unknown tax type` for any
voucher created with the `taxes` array. `buildPostingLines` requires
`tl.taxType`, but the persisted `documents_tax_lines` table had no
`tax_type_id` column and the Payload `taxLines` array had no `taxType` field, so
the value could never survive persistence.

- Fix: `taxType` relationship restored on `documents.taxLines`
  (`src/collections/Documents/index.ts`), migration
  `20261213_120000_documents_tax_lines_tax_type` adds `tax_type_id`, its index
  and foreign key, and backfills legacy rows only where exactly one tax type in
  the document's tenant matches the line's rate and nature.
- Probe: `sales-and-payment` → `MULTITAX-POSTING` now posts a real multi-tax
  invoice and asserts a journal entry was written. It runs last so the extra
  invoice does not disturb the scenario's reconciliation checks.
- Verified 2026-12-05: `accounting` suite, 5/5 scenarios, 391 checks, 0 blocking,
  17 low observations; `MULTITAX-POSTING` passed with journal entry 1288.

### D2 — No cash-flow activity classification (medium)

The application does not classify cash movements into operating/investing/
financing. Independent cash-flow checks compute the movement correctly but
report `CF-CLASSIFICATION` and `CF-UNCLASSIFIED-COUNTERPARTS` as low-severity
observations; the app report also cannot supply the classification.

- Evidence: every scenario with cash or bank activity in `lead-full-1`
  (e.g. `basic-accounting-cycle` → `INDEPENDENT-CF-CLASSIFICATION`,
  actual `{operating: 95000, investing: 0, financing: 0}`).
- Impact: a cash-flow statement cannot be produced from the app today without a
  classification rule set.

### D3 — P&L and balance-sheet fallback classification (low)

The seeded chart relies on account `type`/`class` values that the report
endpoints do not map for every account, so some rows fall into fallback
classification. The independent engine reports the accounts affected
(`PL-FALLBACK-CLASSIFICATION`, `BS-FALLBACK-CLASSIFICATION`).

- Evidence: `lead-full-1`; examples include `5201 Rent`, `1101 Bank Account`,
  `3001 Capital`, `4001 Sales Revenue`, `2001 Accounts Payable`.
- Impact: statement grouping is correct in totals but attribution depends on
  fallback heuristics; new accounts may be mis-grouped.

### D4 — Trial-balance sign convention differs from GL balances (low)

`/api/journal-entries/trial-balance` returns signed rows (`debit - credit`)
while `/api/gl-accounts/balances` uses natural (credit-positive) semantics. The
validator accepts both, and `TB-NORMAL-SIGNS` reports accounts whose signed
balance is on the non-normal side (e.g. an overdrawn bank, input VAT in a
payable account) as low-severity review items.

- Evidence: `lead-full-1`, `purchase-and-payment` →
  `INDEPENDENT-TB-NORMAL-SIGNS`.
- Impact: integrations that mix the two endpoints will double-count signs;
  documenting and normalising would remove the ambiguity.

### D5 — Fiscal-year close requires manual temporary-account closure and a manual opening-balance post (medium)

`POST /fiscal-years/:id/close` rejects a year whose temporary positions do not
net to zero, so the caller must post a closing entry first. It then writes
carry-forward positions as **draft** `opening-balances` rows; they appear in the
successor year only after `approve` + `post` (the toolkit's
`post_opening_balances` tool). The scenarios implement both steps explicitly.

- Evidence: `lead-full-1`, scenario `fiscal-year-transition`, checks
  `OPENING-BALANCES-POSTED`, `CARRY-FORWARD-ASSETS`, `CARRY-FORWARD-EQUITY`.
- Impact: an operator following only the close endpoint sees a zero successor
  trial balance. Either close should post the carry-forward entry atomically, or
  the API/docs must make the two-step workflow explicit.

### D6 — `GET /api/gl-accounts/:id/children` and `/:id/ledger` return 500 (medium)

Both nested account endpoints fail; the working equivalent is
`GET /api/journal-entries/ledger?account=<id>`. Tools use the working endpoint.

- Impact: account drill-down UI/API clients relying on the nested endpoints will
  see errors.

### D7 — Opening balances / chart initialisation reject string relationship ids (medium)

`initialize-chart` and `opening-balances/save-wizard` reject string relation ids
in some payloads while other collections accept them. The MCP tools therefore
convert tenant/account/group/parent ids to numbers before sending.

- Impact: API consumers must send numeric relationship ids inconsistently;
  schema-level validation should be uniform.

### D8 — Company-admin email uniqueness is global (low)

A company-admin email cannot be reused in another tenant. Test provisioning
must generate unique emails per run (`mcp-test+<runId>-<org>@example.test`).

### D9 — `tenants` has no `name` column (low)

Organisation names are exposed through derived/configured fields rather than a
`name` column. `list_organizations` and discovery normalise this, but raw SQL or
other clients expecting `tenants.name` will fail.

### D10 — `/api/items` returns 403 when the inventory module is disabled (low)

Item reads are gated by module configuration. The toolkit treats this as a
documented capability gate, not a data defect.

### D11 — Integrity check `OB-POSTED-NO-JE` (medium)

`inspect_database_integrity` reports opening-balance rows marked posted with no
linked opening journal entry (6 rows in the local database). This is consistent
with D5: posting state can be persisted without the corresponding journal entry
when the workflow is interrupted or bypassed.

- Evidence: `reports/lead-full-1` scenario `multi-company-isolation` includes
  `inspect_database_integrity`; the check is also reproducible directly with
  `list_integrity_checks` / `inspect_database_integrity`.

### D12 — Tenant deletion stalls cleanup (high) — **fixed**

The original report said every single-record `DELETE` took ~45 s. Re-measured,
that was wrong: ordinary deletes run in **30–60 ms** (e.g.
`DELETE /api/gl-accounts/5318 200 in 63ms`). The 45 s figure is the toolkit's
client timeout (`REQUEST_TIMEOUT_MS = 45_000` in `src/testkit/index.ts`), which
aborted while a **tenant** delete was still running.

Two real defects produced it:

1. `DELETE /api/tenants/:id` is usually illegal. 39 `tenant_id`/`company_id`
   columns are `NOT NULL` while their foreign keys are `ON DELETE SET NULL`, so
   Postgres raises
   `null value in column "tenant_id" of relation "gl_accounts" violates not-null constraint`
   (`tenants` 537 and 655 in the logs). The toolkit retried, and each abort left
   a transaction open.
2. Abandoned transactions stayed `idle in transaction` holding row locks, on a
   pool of only 4 connections. `pg_stat_activity` showed two sessions 27 minutes
   old, one `delete from users` blocked behind a `payload_preferences` delete,
   and unrelated calls (including `sign-in`) stalling until a container
   restart.

- Fix 1: `POST /api/data-ops/purge-tenant` — one admin-only purge that deletes
  the tenant's rows in dependency order (including account groups leaf-first),
  detaches users, removes child companies when opted in, and deletes the tenant
  row last. `DELETE /api/tenants/:id` is no longer used by cleanup. It is a
  sequence of scoped deletes rather than one SQL transaction: Payload's local
  API does not expose a transaction wrapper here, and a partial path-tenant
  `req` broke hook context.
  Because it cannot be atomic, it is **resumable and safe to re-run**: every
  step is a tenant-filtered delete (idempotent), a failed step does not abort
  the rest, and after the sequence the endpoint counts what still belongs to
  the tenant. The tenant row, user links and audit entry are only written when
  nothing remains; otherwise the response is `200` with `ok: false`,
  `status: "partial"`, `resumable: true`, `remaining` (rows left per
  collection), `failedSteps` and `incomplete` (per organisation). Re-sending
  the same request finishes the purge; re-running it after success is a no-op.
  The toolkit keeps a partial organisation in its registry and reports the
  leftovers instead of recording it as cleaned.
- Fix 2: `src/payload.config.ts` pool raised to 10 connections with
  `idle_in_transaction_session_timeout=15s`, `lock_timeout=10s` and
  `statement_timeout=120s`, so an aborted request can no longer wedge the app
  until a restart.
- Toolkit: `execute_cleanup` makes one `purge-tenant` call per organisation
  instead of hundreds of per-record REST deletes.
- Verified 2026-12-05: a seeded company (172 GL accounts, 9 groups, 4 tax types)
  purged in **~1.0 s** in one request, response `200` with `ok: true`,
  zero reported failures, tenant gone (404 afterwards), no
  `idle in transaction` sessions; the app pool now shows
  `application_name = syasyah-app` and only idle connections.
- Covered by `src/collections/DataOps/purgeTenant.test.ts`: a delete failing
  midway returns `partial`, keeps the tenant row and leaves `remaining` for a
  re-run; the re-run completes; a completed purge re-run is a no-op.
- Users: the multi-tenant plugin's `Assigned Tenant` field is required, so it
  is never set to null. A user who also belongs to another company gets that
  company as primary and loses the purged link; a user whose only company is
  being deleted has the account removed (its `accounts`/`sessions`/`apikeys`
  rows first — `accounts.user_id` is `NOT NULL` with an
  `ON DELETE SET NULL` FK, the same trap as the tenant columns) and is reported
  as `usersDeleted`.
- Known limitation: `payroll-slips` cannot be deleted through Payload's own
  delete path (Drizzle relation collision in `payroll_slips_additional_salary`);
  the purge removes them with one scoped SQL statement because every child
  table cascades.
- Purged 2026-12-05: every leftover `MCP-TEST` company went in one pass with
  `scripts/purge-leftovers.ts` (deepest sub-companies first, one retry for a
  partial result) — 128/128 `complete`, zero failures; tenants 148 → 20, users
  157 → 13, registry 1168 → 0 entries, no orphan accounts/sessions and no
  `idle in transaction` sessions afterwards.

## Corrections to earlier observations

- **Cross-tenant reads are not confirmed as an app leak.** An earlier probe used
  the system-session `list_organizations` tool and concluded that a branch
  accountant could see every tenant. That tool intentionally lists with the
  service account; it does not impersonate the actor. Re-tested through the app
  API with the actor session (`get_trial_balance` for a foreign tenant, plus
  RBAC read/post checks), the application blocks foreign reads and writes.
  `NEG-CROSS-TENANT-READ` and the security suite now pass. Discovery tools must
  not be used as evidence of per-user authorisation.

## Known limitations of the test toolkit (not app defects)

- The billing-settings global is shared by every tenant; document scenarios
  snapshot it, repoint it, and restore it in `finally`. A crashed run can leave
  it repointed until the next restore.
- Cleanup is registry- and marker-gated and only removes `MCP-TEST` records;
  it is intentionally not a generic delete tool.
- The database inspector is SELECT-only and cannot repair anything; it reports,
  it does not fix.
- Vitest `tests/validation/live.test.ts` is skipped by default so the unit suite
  stays hermetic; live coverage is provided by the scenario suites above.
