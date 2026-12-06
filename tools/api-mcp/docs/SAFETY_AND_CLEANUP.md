# Safety and Cleanup

The toolkit creates real accounting records in a real database. Safety is not a
single switch; it is a set of independent gates, each of which must pass before
a destructive operation runs.

## 1. Non-negotiable rules

1. **Never point the toolkit at production.** `API_MCP_ENV=test` is required for
   every write and destructive operation.
2. **Never connect the database inspector to a production or remote database.**
   It is read-only, but a read-only query against live financial data is still an
   unnecessary exposure.
3. **Never delete anything the registry does not prove this toolkit created.**
4. **Never leave the shared billing settings pointed at a disposable company.**
5. **Never run cleanup to make a failing test pass.** Preserve the evidence.
6. **Never weaken authentication or RBAC to get a run to complete.**

## 2. Environment flags

Configuration is loaded from `tools/api-mcp/.env` and `.env.local`, with the
process environment taking precedence. The server does not guess the
environment; an unrecognised label resolves to `unknown`, which is treated as
non-test and blocks destructive work.

| Variable | Default | Effect |
| --- | --- | --- |
| `API_MCP_APP_URL` | `https://sysyah.local` | Application origin. Do not substitute a production host. |
| `API_MCP_ENV` | unset -> `unknown` | `test`, `local`, `development` or `dev` resolve to `test`; `staging` and `production` are distinct; anything else is `unknown`. Destructive work requires `test`. |
| `API_MCP_READ_ONLY` | `0` | When `1`, `assertWritable()` rejects every mutating tool with `SAFETY_READ_ONLY`. Read-only tools still work. |
| `API_MCP_ALLOW_DESTRUCTIVE` | `0` | Combined with `API_MCP_ENV=test`, enables destructive tools. Without it, they fail with `SAFETY_DESTRUCTIVE_DISABLED`. |
| `API_MCP_CLEANUP_EXECUTE` | `0` | Second switch for `execute_cleanup` only. Without it, cleanup execution is refused even when destructive tools are enabled. |
| `API_MCP_TEST_ORG_PREFIX` | `MCP-TEST` | Marker required in the name or code of every test company. |
| `API_MCP_MAX_CLEANUP_ORGS` | `5` | Maximum organisations one cleanup call may delete. |
| `API_MCP_DATABASE_URL` | unset | PostgreSQL target for the read-only inspector. |
| `API_MCP_SQLITE_PATH` | unset | Optional SQLite target, opened read-only. |
| `API_MCP_INSECURE_TLS` | auto for `*.local` | Disables TLS verification for non-production `*.local` or loopback origins. Ignored for `production`. |
| `API_MCP_USER_EMAIL` / `API_MCP_USER_PASSWORD` | unset | Service credentials. Required for any authenticated call. |
| `API_MCP_TENANT_ID` | unset | Optional default company hint; tools still require explicit tenant ids. |

`API_MCP_ALLOW_DESTRUCTIVE` alone is not enough. `config.safety.allowDestructive`
is computed as `flag(API_MCP_ALLOW_DESTRUCTIVE) && environment === 'test'`, so a
production or staging label disables it even when the flag is `1`.

## 3. Test-company marker

Every company created by `create_test_organization`, `setupTenant()` or a
baseline must contain `API_MCP_TEST_ORG_PREFIX` in its name or code.
`assertTestOrganizationName()` rejects an unmarked name with
`SAFETY_TEST_MARKER_REQUIRED` before any request is sent.

The marker is necessary but not sufficient. Cleanup additionally requires:

- a registration entry in `.state/registry.json` with the same tenant id;
- a matching run id when one is supplied;
- every child company registered and marked;
- an organisation count within the configured cap;
- both destructive flags and a `test` environment.

This two-key design means a production company that happens to contain the
string `MCP-TEST` is still not eligible, because it has no registration proving
this toolkit created it.

## 4. Destructive tool behaviour

A tool declared `destructive` calls `assertDestructiveAllowed()` before doing
anything. Failures use stable codes:

| Code | Meaning |
| --- | --- |
| `SAFETY_TEST_MARKER_REQUIRED` | A new company name/code lacks the configured marker. |
| `SAFETY_READ_ONLY` | The server is in read-only mode. |
| `SAFETY_DESTRUCTIVE_DISABLED` | `API_MCP_ALLOW_DESTRUCTIVE` is not enabled or the environment is not `test`. |
| `SAFETY_NOT_TEST_ENV` | An operation was attempted outside a `test` environment. |

The 25 destructive tools cover company creation, accounting setup, document
posting, billing-settings changes, baselines, cleanup execution and
`run_test_suite`. `run_test_suite` is destructive because it creates companies
and posts records, not because it deletes anything.

Read-only mode is useful for an agent that only needs to inspect an existing
system. It blocks all writes but leaves discovery, reports, validation and
database inspection available.

## 5. Shared billing settings

`billing-settings` is a Payload global, not a tenant-scoped collection. It holds
the default account mappings used when posting documents, and every company uses
the same document. Changing it for one test company changes posting for every
company.

The 19 account-valued fields are:

```
receivableAccount          payableAccount
revenueAccount             expenseAccount
taxAccount                 cashAccount
bankAccount                pettyCashAccount
membershipFeeAccount       donationAccount
inventoryAccount           cogsAccount
interIllakaClearingAccount returnsAccount
accruedPayableAccount      depreciationAccount
accumulatedDepreciationAccount
fixedAssetCostAccount      disposalGainLossAccount
```

A safe scenario or agent operation follows this sequence:

1. `get_billing_settings` and keep the returned `snapshot`
   (`{ capturedAt, tenantId, accounts }`).
2. Do the posting work that needs the test company's account mappings.
3. `restore_billing_settings({ snapshot })` in a `finally` block, so it runs even
   when the scenario fails.
4. Check `BILLING-SETTINGS-RESTORED` and the returned `mismatches`; a non-empty
   mismatch list is a high-severity failure.

`restore_billing_settings` only writes fields present in the snapshot and only
accepts the known account fields. It verifies the result by re-reading the
global. The scenario helper `withBillingSettings()` implements this sequence.

If a run is interrupted before restore, run `get_billing_settings` immediately
and restore the last known snapshot before doing anything else. A stale mapping
pointing at a deleted test company breaks document posting for real users.

## 6. Cleanup model

Cleanup is a two-phase operation: preview, then execute.

### 6.1 Preview (read-only)

`preview_cleanup` performs no writes. It returns:

- `organizationName`, `eligible`, `blockedReasons`;
- per-collection `counts` for the tenant;
- `totalRecords`;
- `organizations` (the tenant plus eligible child companies);
- `usersToDetach` and `userRecords`;
- `notes`, including globals that are not deleted automatically.

Preview also emits `CLEANUP-DRY-RUN`, `CLEANUP-ELIGIBLE` and
`CLEANUP-PREFIX-SAFE` checks. An ineligible preview is still a successful
read-only call; `eligible: false` and `blockedReasons` explain why.

### 6.2 Eligibility

All of the following must hold:

1. The organisation exists via `GET /api/tenants/:id`.
2. It has a registration entry in `.state/registry.json`.
3. Its name or code contains the configured prefix (case-insensitive).
4. If `runId` is supplied, the registration's run id matches exactly.
5. Every child company is registered and carries the marker.
6. The number of organisations to delete does not exceed the cap.
7. `API_MCP_ENV=test`, `API_MCP_ALLOW_DESTRUCTIVE=1` and
   `API_MCP_CLEANUP_EXECUTE=1`.

If any child is unregistered or unmarked, the parent is not eligible. The
toolkit refuses to orphan a child company rather than deleting the parent
alone.

### 6.3 Delete order

Deletion is dependency-safe and proceeds from child companies to the parent,
collection by collection:

```
documents
journal-entries
stock-movements
opening-balances
fixed-assets
members
membership-types        (global; reported as not applicable)
items
parties
tax-types
gl-accounts
account-groups
fiscal-years
doc-sequences
audit-logs
tenants                 (last)
```

`membership-types` is a global collection without a tenant column, so it is
reported as zero and never deleted automatically.

### 6.4 Execute

`execute_cleanup` requires `confirm: true` in addition to the flags. It
re-evaluates eligibility immediately before deleting, so a stale preview cannot
be used to delete a changed company. It then:

- deletes the eligible child companies first, then the parent;
- detaches users from the organisation where applicable;
- records counts, detached users and failures in an audit object;
- returns `executed: true` and a `CLEANUP-EXECUTED` check when the run was not a
  dry run.

The tool's `maxOrgs` parameter is clamped to `API_MCP_MAX_CLEANUP_ORGS`. Raising
the per-call value never raises the configured cap.

**Deletion throughput is currently poor:** each tenant-owned record delete takes
roughly 45 seconds in the application (see defect D12 in
[REGRESSION_RUNS.md](REGRESSION_RUNS.md)). A company with a seeded chart of
accounts therefore takes hours to remove. Plan cleanup as an offline maintenance
window, run it a few organisations at a time, and restart the app container if
aborted requests leave `idle in transaction` sessions. Do not run several cleanup
loops against the same tenants concurrently.

`execute_cleanup` does not delete MCP-created users, actor sessions or the local
registry entries. Those are separate state and can be reviewed with
`list_test_users`. Deleting a user that owns records elsewhere is intentionally
out of scope.

## 7. Database access

The database inspector is a verification aid, not an administration channel.

- PostgreSQL sessions start with `BEGIN TRANSACTION READ ONLY`, set a local
  `statement_timeout` of 15 seconds, issue only SELECT statements, and always
  roll back in `finally`.
- SQLite is opened with `readOnly: true` through `node:sqlite`.
- Schema introspection reads `information_schema`. Checks whose tables or
  columns cannot be resolved are skipped with a warning rather than throwing.
- `allowDirectDbWrites` is hard-coded `false` in `src/config.ts`; there is no
  environment variable that turns it on.
- Connection strings are reduced to `host:port/database` in results. Credentials
  are never returned.
- `inspect_database_record` shows one record and its related rows, including
  orphan references. It does not update them.

The inspector performs 15 integrity checks:

```
FK-JOURNAL-LINE-ACCOUNT     FK-JOURNAL-TENANT
FK-JOURNAL-FY               JE-UNBALANCED
JE-DUPLICATE-POSTING        JE-VOID-REVERSAL
JE-DRAFT-LEAK               DOC-POSTED-NO-JE
DOC-TENANT-MISMATCH         DOC-DUPLICATE-VOUCHER
OB-POSTED-NO-JE             STOCK-ORPHAN-ITEM
USER-ORPHAN-TENANT          TENANT-CHILD-ORPHAN
AUDIT-MISSING
```

Use the inspector only against a local, disposable copy of the application
database. A read-only transaction is still a connection to live data; keep it
off production and off remote hosts.

## 8. Failure handling

When a scenario fails:

1. Do not run cleanup. The company and its records are the reproduction.
2. Read `reports/<runId>/report.json`; use the failed checks, record ids and
   repro steps.
3. Re-run the single scenario with `--scenario=<id>` and a distinct run id.
4. Confirm whether the defect is in the application or in the expectation. A
   wrong expectation is fixed in the scenario, never by editing the report.
5. Convert a confirmed application defect into a regression check before fixing
   it.
6. Clean up only after the evidence has been captured and reviewed.

If a run is interrupted, the registry may contain companies with no report.
`list_organizations({ testOnly: true })` and `preview_cleanup` show them; delete
them individually after confirming the run id.

## 9. Logs and reports

- Tool responses redact passwords, tokens and credential-like fields.
- Reports include record ids and selected request/response evidence. Treat
  `reports/` as internal test data and do not commit it with real customer data.
- The registry under `.state/` is the proof of provenance. Do not hand-edit it
  to make a company eligible.
- Logs under `logs/` may contain request paths and error messages; rotate or
  delete them as part of routine hygiene.
