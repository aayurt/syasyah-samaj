# Database inspector — implementation notes

Read-only integrity inspector for the Syasyah Samaj PostgreSQL database (and a
guarded SQLite fallback). Contract: [`contract.ts`](./contract.ts) (owner: Lead —
do not edit).

Entrypoint: `import { dbInspector } from './src/db/index.js'` — a
`DbInspectorApi` with `describeTarget()` (sync), `inspectIntegrity(options?)`,
`inspectRecord(collection, id)` and `listChecks()`.

## Files

| File | Purpose |
| --- | --- |
| `schema.ts` | 15-check catalogue (code, name, severity, description, remediation), safe identifier quoting, dynamic table/column resolution, severity summary |
| `index.ts` | target description, read-only Postgres session, all checks, SQLite fallback, record inspection |

## Connection & read-only guarantees

- Target comes from `config.databaseUrl` (`.env` → `API_MCP_DATABASE_URL`,
  default local Docker Postgres `postgresql://…@localhost:5433/syasyah`).
- `describeTarget()` is **synchronous** by contract. It reports a redacted
  `host:port/database` and probes reachability with a short-lived TCP
  `connect` child process (2 s timeout), cached for 10 s. That is a TCP-level
  probe — it does **not** authenticate; `error` is set for malformed config.
  After a successful `inspectIntegrity()` the cached flag is marked reachable.
- Every inspection runs in `BEGIN TRANSACTION READ ONLY` with
  `SET LOCAL statement_timeout = '15000'`, verifies `SHOW transaction_read_only
  = on`, and always `ROLLBACK`s + closes the client in `finally`. No INSERT /
  UPDATE / DELETE / DDL is ever issued; only `SELECT`, `SHOW`, savepoints and a
  rollback.
- Each check runs inside its own `SAVEPOINT`, rolled back on error. This was a
  live bug: one failing check (assumption about `tenants.name`) aborted the
  transaction and made **every later check** fail with "current transaction is
  aborted". A failing check now degrades to a skipped check with a warning and
  the rest of the report stays valid.
- Schema is discovered from `information_schema.columns` on every inspection and
  cached per process. Logical tables are resolved through candidate lists
  (`gl_accounts`/`accounts`, `journal_entries_lines`/`journal_entries_line_items`,
  …); missing tables/columns produce skipped checks and warnings — never a
  crash. Identifiers are interpolated only after the strict
  `/^[a-z_][a-z0-9_]*$/` guard; values are always parameterised.

## Check catalogue (live result on the local snapshot)

`listChecks()` returns exactly the 15 contract codes, in catalogue order.
Live run (2026-12-04): **14 passed, 1 failed (critical)**.

| # | Code | Severity | Semantics | Live |
| --- | --- | --- | --- | --- |
| 1 | FK-JOURNAL-LINE-ACCOUNT | critical | posted JE lines whose `account_id` has no `gl_accounts` row (soft-deleted counts as missing) | pass |
| 2 | FK-JOURNAL-TENANT | critical | journal entries whose `tenant_id` has no `tenants` row | pass |
| 3 | FK-JOURNAL-FY | high | posted JE with missing fiscal year or date outside that year's range | pass |
| 4 | JE-UNBALANCED | critical | posted JE where `abs(sum(debit) - sum(credit)) > 0.01` | pass |
| 5 | JE-DUPLICATE-POSTING | high | two posted JEs sharing `reference_doc_id` within a tenant | pass |
| 6 | JE-VOID-REVERSAL | high | voided JE without a posted reversal whose lines net to zero (matched by `transfer_ref`, `reference_doc_id` or a `VOID` narration, same tenant) | pass |
| 7 | JE-DRAFT-LEAK | medium | draft JE with `posted_at`/posting metadata set | pass |
| 8 | DOC-POSTED-NO-JE | critical | posted document without `journal_entry_id` | pass (0 documents) |
| 9 | DOC-TENANT-MISMATCH | high | document tenant differs from its journal entry tenant | pass |
| 10 | DOC-DUPLICATE-VOUCHER | high | duplicate `(tenant, doc_type, number)` among non-void documents | pass |
| 11 | OB-POSTED-NO-JE | critical | opening balance `status='posted'` but `posted_journal_entry_id IS NULL` (or `posted_to_journal` false) | **FAIL — 6 rows** |
| 12 | STOCK-ORPHAN-ITEM | high | stock movement referencing a missing item | pass |
| 13 | USER-ORPHAN-TENANT | medium | `users_tenants` link pointing at a missing tenant | pass |
| 14 | TENANT-CHILD-ORPHAN | medium | tenant whose `parent_id` no longer exists | pass |
| 15 | AUDIT-MISSING | low | posted document without a matching `audit_logs` entry | pass |

`ent` checks are tenant-filterable: passing `tenantId` adds
`tenant_id = $n` where the table has a tenant column
(`strictTenantScope` tightens this to skip checks it cannot scope).

## Real integrity findings

**OB-POSTED-NO-JE — 6 rows (critical).** Opening balances marked posted but with
no journal entry:

| OB id | tenant | account | status | `posted_journal_entry_id` | `posted_to_journal` |
| --- | --- | --- | --- | --- | --- |
| 32 | 41 | — | posted | NULL | true |
| 33 | 41 | 671 | posted | NULL | false |
| 34 | 41 | 671 | posted | NULL | false |
| 35 | 41 | 672 | posted | NULL | true |
| 1411 | 532 | 2558 | posted | NULL | true |
| 1421 | 533 | 2562 | posted | NULL | false |

Remediation: re-run `/opening-balances/post` for those fiscal years (idempotent
when a journal already exists) or reset them to draft and repost through the UI.

**JE-VOID-REVERSAL — currently clean**, but the live snapshot exercises the
matcher: voided entries 2 and 10 are paired with posted reversals 8 and 13 by
`transfer_ref` (`TXF-mx4gt964`, `TXF-mx4h738c`) and `VOID` narration. Both pairs
net to zero per account, so the check reports 0 — which is the correct outcome
and proves the matcher works against real data.

`schema.json`-level findings: the `tenants` table has **no `name` column**
(only `code`, `slug`, …), which is why the TENANT-CHILD-ORPHAN sample projection
is chosen from introspected columns (`code` when present, otherwise `id`). The
`gl_accounts` table has soft-delete `deleted_at`, and journal lines live in
`journal_entries_lines` with `_parent_id` pointing at the entry.

## `inspectRecord`

`inspectRecord('journal-entries', '2')` returns the row plus:

- `related`: positive relationship references resolved to their table and
  existence (`tenant_id → tenants/8 exists`, `fiscal_year_id → fiscal_years/1
  exists`, `party_id`, `item_id`, `account_id`, `journal_entry_id`,
  `posted_journal_entry_id`, `reference_doc_id`, `created_by_id`, `group_id`,
  `parent_id` where present);
- `orphanReferences`: relationships whose target row no longer exists;
- `warnings`: e.g. records referencing soft-deleted accounts, unknown
  collections ("No table found …").

The lookup uses the same read-only transaction/savepoint discipline and casts
the id to the introspected column type, so numeric and string ids both work.

## SQLite fallback

If `config.databaseUrl` is absent but `config.sqlitePath` is set, the inspector
opens the file through `node:sqlite` with `{ readOnly: true }` (guarded by
try/catch — the module is available in the local Node 26 build but is still
experimental; a missing module yields `kind:'none'`/`reachable:false` with
`error:'not supported in this build'`). A dialect-neutral subset of checks runs
(JE-UNBALANCED, FK-JOURNAL-LINE-ACCOUNT, FK-JOURNAL-TENANT, DOC-POSTED-NO-JE,
DOC-TENANT-MISMATCH, OB-POSTED-NO-JE, STOCK-ORPHAN-ITEM, USER-ORPHAN-TENANT,
TENANT-CHILD-ORPHAN); the rest are reported as skipped with a warning. No new
dependency (`better-sqlite3` is deliberately **not** added).

## Limitations

- One connection per `inspectIntegrity()` call; no pooling or retries beyond the
  single rollback-safe session. `statement_timeout` is 15 s per statement — a
  huge table with no index can still make that check time out (it then degrades
  to a skipped check with a warning).
- Check semantics are structural, not accounting-policy validation: e.g.
  JE-DUPLICATE-POSTING treats two posted entries with the same
  `reference_doc_id` as suspicious even if the app allowed it by design.
- `describeTarget()` reachability is TCP-only (see above) and cached for 10 s;
  the `error` field describes configuration problems, not authentication.
- The inspector is intentionally read-only: there is no repair/execute mode.
- Tenant scoping requires numeric tenant ids; non-numeric input is ignored and
  the report falls back to the global scope (recorded in `warnings`).
- SQLite support is best-effort and has not been exercised against a real
  app-generated SQLite file (the project runs Postgres).

## Verification

```
cd tools/api-mcp
npx vitest run tests/testkit tests/db          # 68 tests
npx tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext \
  --strict --skipLibCheck src/testkit/index.ts src/db/index.ts
```

Live snapshot output (2026-12-04, `sampleLimit: 5`):
`target {kind:'postgres', target:'localhost:5433/syasyah', reachable:true,
readOnly:true, error:null}`, `summary {total:15, failed:1, critical:1,
high:0, medium:0, low:0}`, `warnings: []`; the single failure is
OB-POSTED-NO-JE (6 rows, sample shown above).
