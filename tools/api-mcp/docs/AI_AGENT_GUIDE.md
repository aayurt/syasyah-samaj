# AI Agent Operating Guide

This guide is the operator manual for an AI agent using the Syasyah Samaj MCP
server. It covers setup, the first calls to make, a safe end-to-end workflow and
the rules that keep a run trustworthy.

The server speaks MCP over stdio. It is not an HTTP service and it exposes no
network listener.

## 1. Requirements

- Node.js `>=20.11.0`
- pnpm (or npm with equivalent commands)
- A running Syasyah Samaj application at `https://sysyah.local`
- A test super-admin account in that application
- A disposable local database if you intend to use the database inspector

Do not configure the toolkit against production.

## 2. Install and build

```bash
cd tools/api-mcp
pnpm install
cp .env.example .env
# edit .env with the test credentials
pnpm build
```

`pnpm build` compiles TypeScript to `dist/`. The server entry point is
`dist/index.js`.

For development without a build:

```bash
pnpm dev
```

`pnpm dev` starts the same stdio server through `tsx`. It is not an interactive
prompt; it waits for an MCP client on stdin.

Run the type checker and unit tests:

```bash
pnpm typecheck
pnpm test
```

## 3. Environment

At minimum, set:

```dotenv
API_MCP_APP_URL=https://sysyah.local
API_MCP_ENV=test
API_MCP_USER_EMAIL=admin@example.test
API_MCP_USER_PASSWORD=change-me
API_MCP_ALLOW_DESTRUCTIVE=1
API_MCP_READ_ONLY=0
```

Add `API_MCP_DATABASE_URL` only for a local, disposable database:

```dotenv
API_MCP_DATABASE_URL=postgresql://postgres:postgres@localhost:5433/syasyah
```

Keep `API_MCP_CLEANUP_EXECUTE=0` until you have reviewed a cleanup preview and
actually intend to delete test companies.

The server loads `.env` and `.env.local` from `tools/api-mcp/`, so an MCP client
does not need to pass secrets in its configuration. Never commit `.env`.

## 4. MCP client configuration

Register the server as a stdio server. Use an absolute path to `dist/index.js`:

```json
{
  "mcpServers": {
    "syasyah-api": {
      "command": "node",
      "args": [
        "/absolute/path/to/syasyah-samaj/tools/api-mcp/dist/index.js"
      ]
    }
  }
}
```

Some clients use a different top-level key or a TOML format; the command and
arguments are the same. If the client does not inherit the shell environment,
add an `env` block with `API_MCP_ENV`, `API_MCP_ALLOW_DESTRUCTIVE` and the
non-secret paths, and keep credentials in `.env`.

Do not launch the server with `node dist/index.js` and expect a prompt. Over a
terminal it will appear to hang because it is waiting for JSON-RPC frames.

## 5. Recommended first calls

Call these before creating anything:

| Call | Why |
| --- | --- |
| `get_business_rules` | Load the documented posting, fiscal-year, VAT, inventory, tenancy and permission rules. Do not infer them from endpoint names. |
| `list_test_suites` | See the available suites and their scenario ids before choosing a run. |
| `describe_database_target` | Confirm which database the inspector would read, and that it is the local disposable target. |
| `get_health` | Confirm the app is reachable and service authentication is configured. |

Example:

```json
{ "name": "get_business_rules", "arguments": {} }
```

```json
{ "name": "list_test_suites", "arguments": {} }
```

```json
{ "name": "describe_database_target", "arguments": {} }
```

If `get_health` returns a failed `credentials-configured` check, stop and fix
`.env`. Do not attempt to create data with an unauthenticated session.

## 6. Golden workflow

The following sequence proves the toolkit and the application agree on a small,
controlled accounting flow. Replace `<...>` values with ids returned by the
previous call.

### Step 1 — create an isolated test company

```json
{
  "name": "MCP-TEST Agent Validation",
  "code": "MCP-TEST-AGENT",
  "organisationType": "general",
  "seedChartOfAccounts": true,
  "createAdmin": false
}
```

Call `create_test_organization`. The name and code both carry `MCP-TEST`. The
call returns the organisation id and the seeded chart. Record the id as
`tenantId`.

Do not reuse a company from another run. Each run gets its own company so
failures cannot contaminate the next run.

### Step 2 — open a fiscal year containing today

```json
{
  "tenantId": "<tenantId>",
  "startDate": "2026-07-17",
  "endDate": "2027-07-16",
  "makeActive": true
}
```

Call `setup_fiscal_year`. Use a range that actually contains the date you will
post. The application requires a fiscal year for posting; a date outside every
year is rejected.

### Step 3 — create a party

```json
{
  "tenantId": "<tenantId>",
  "type": "customer",
  "name": "MCP-TEST Agent Customer",
  "receivableAccountCode": "1201"
}
```

Call `create_party`. The optional account code links the party to the receivable
control account from the seeded chart.

### Step 4 — confirm billing settings

Call `get_billing_settings`. Document posting uses the global
`billing-settings` account mappings, and that global is shared by every company.

- If the mappings already point at this test company's accounts, continue.
- If not, capture the returned `snapshot`, call `configure_billing_settings`
  with this company's account codes, and plan to call
  `restore_billing_settings({ snapshot })` in a `finally` block.

Never leave the global pointed at a disposable company. See
[SAFETY_AND_CLEANUP.md](SAFETY_AND_CLEANUP.md).

### Step 5 — create a sales invoice

```json
{
  "tenantId": "<tenantId>",
  "docType": "sales-invoice",
  "date": "2026-08-01",
  "partyId": "<partyId>",
  "narration": "Agent validation invoice",
  "lines": [
    {
      "description": "Consulting services",
      "accountCode": "4001",
      "amount": 10000
    }
  ]
}
```

Call `create_document`. Amounts are positive; the application computes totals
and the ledger sides. Use a date inside the fiscal year from step 2.

### Step 6 — post the document

```json
{
  "tenantId": "<tenantId>",
  "documentId": "<documentId>"
}
```

Call `post_document`. A document that is created but not posted has no ledger
effect; validation would correctly report zero revenue.

### Step 7 — validate independently

```json
{
  "tenantId": "<tenantId>",
  "fiscalYearId": "<fiscalYearId>",
  "expectations": {
    "revenue": 10000,
    "netIncome": 10000,
    "receivable": 10000,
    "totalAssets": 10000,
    "totalLiabilities": 0,
    "totalEquity": 0,
    "tolerance": 0.02
  }
}
```

Call `validate_accounting`. Read every failed check, not just `ok`. The
expectations are the amounts implied by the invoice you created, not values
copied from the application's report.

If you used VAT, add the tax type and include the VAT amounts in the
expectations; the net and gross will differ.

### Step 8 — inspect database integrity

```json
{
  "tenantId": "<tenantId>",
  "includeCrossTenantChecks": true
}
```

Call `inspect_database_integrity`. This is optional if no database is
configured. It is read-only and reports orphan references, unbalanced entries,
duplicate vouchers and tenant mismatches.

### Step 9 — preview cleanup, then stop

```json
{
  "tenantId": "<tenantId>",
  "runId": "<runId>"
}
```

Call `preview_cleanup`. Review the counts, eligibility and blocked reasons.
Do not execute cleanup as part of the validation workflow; keep the company
until the evidence has been reviewed.

Only after review, with `API_MCP_CLEANUP_EXECUTE=1`, call `execute_cleanup`
with `confirm: true`.

## 7. Running a suite instead

For a broader check, use the built-in scenarios:

```json
{
  "suiteId": "full",
  "notes": ["agent validation run"]
}
```

Call `run_test_suite`. It creates isolated companies per scenario and writes a
report. This is the preferred way to validate after a change; the golden
workflow above is for a quick, targeted check.

## 8. Operating rules

### Rule 1 — Inspect before you act

Call discovery and read the current state before creating or changing anything.
`get_business_rules`, `list_test_suites`, `get_organization`, `list_documents`
and `get_billing_settings` exist so you do not have to guess.

### Rule 2 — Never assume an API shape

Read the result of each call. Ids, nested `doc` wrappers, pagination and field
names vary between endpoints. Use the returned id or code; do not construct one
from a pattern.

### Rule 3 — Never bypass the application's services

Create data through the MCP tools, which call the application's REST API and
therefore its hooks, validation, posting engine and audit logging. Do not write
accounting rows directly to the database, and do not fake a posted document with
a hand-built journal entry when a document workflow is what you are testing.

### Rule 4 — Never touch production

Use `API_MCP_ENV=test` and the canonical local origin. Never point
`API_MCP_APP_URL` or `API_MCP_DATABASE_URL` at production or a shared remote
database. If an app URL does not resolve to the local stack, stop.

### Rule 5 — Verify independently

A `200` response is not proof. Use `validate_accounting`, which recomputes the
statements from raw posted data and compares them with the application's
reports. For a single entry, use `validate_journal_entry`.

### Rule 6 — Preserve failed evidence

When a scenario fails, do not clean up the company first. The records, document
ids and report are the reproduction. Capture the report, the failed check's
`expected`/`actual` and the record ids before deleting anything.

### Rule 7 — Distinguish a defect from a missing requirement

A failed check can mean the application is wrong, the scenario's expectation is
wrong, or the feature does not exist yet. Read the check note and the business
rules. If the behaviour is undefined, report it as a missing requirement, not as
a regression.

### Rule 8 — Turn confirmed bugs into regression tests

When you confirm an application defect, add or extend a scenario check that
fails for the right reason before changing the implementation. A fix without a
regression check is not verified.

### Rule 9 — Keep test data inside the prefix

Every company you create must contain `MCP-TEST` (or the configured
`API_MCP_TEST_ORG_PREFIX`) in its name or code. Every party, item and document
should carry the run id where the tool allows it. Do not create data in an
existing real company.

### Rule 10 — No direct database writes

The database inspector is SELECT-only by construction. Do not use `psql`, a
migration, or an ad-hoc script to insert, update or delete application data. If
the API cannot produce the state, that is a finding to report.

### Rule 11 — Do not weaken authentication or RBAC

Do not disable a permission check, widen a role, reuse a super-admin session to
fake a branch user, or turn off tenancy to make a test pass. Authenticate as the
principal the scenario is about and assert the real allow/deny outcome.

### Rule 12 — Report honestly

State what ran, what passed, what failed and what was not verified. Do not call a
run green when checks were skipped, blocked, truncated or never executed. Do not
paste a stale report as the result of a new run.

## 9. Reading a run report

`run_test_suite` returns a summary and writes:

```
reports/<runId>/report.json
reports/<runId>/report.md
```

The JSON report has this shape:

```json
{
  "runId": "run-...",
  "suite": { "id": "full", "title": "Full backend regression suite" },
  "startedAt": "2026-12-05T10:00:00.000Z",
  "finishedAt": "2026-12-05T10:12:00.000Z",
  "durationMs": 720000,
  "status": "failed",
  "totals": {
    "scenarios": 9,
    "passed": 8,
    "failed": 1,
    "blocked": 0,
    "checks": 120,
    "checksPassed": 118,
    "checksFailed": 2
  },
  "severityCounts": { "critical": 1, "high": 1, "medium": 0, "low": 0, "info": 0 },
  "environment": {
    "appUrl": "https://sysyah.local",
    "environment": "test",
    "gitCommit": "...",
    "safety": { "readOnly": false, "allowDestructive": true }
  },
  "scenarios": [
    {
      "id": "basic-accounting-cycle",
      "status": "failed",
      "severity": "critical",
      "checks": [
        {
          "name": "TRIAL-BALANCE-EXPECTED-TOTALS",
          "passed": false,
          "expected": { "debit": 105000, "credit": 105000 },
          "actual": { "debit": 105000, "credit": 104000 },
          "difference": 1000,
          "severity": "critical"
        }
      ],
      "failure": {
        "message": "Trial balance totals do not match the independent expectation",
        "suggestedRootCause": "A posted line is missing from the trial balance or an entry was partially posted.",
        "reproSteps": ["..."],
        "recordIds": ["..."]
      }
    }
  ],
  "artefacts": {
    "json": "reports/run-.../report.json",
    "markdown": "reports/run-.../report.md"
  }
}
```

The example values are illustrative; read the actual report.

How to interpret it:

- **`status`** — `passed`, `failed` or `blocked`. A run with any failed or blocked
  scenario is not green.
- **`totals`** — how many scenarios and checks ran. A suite with zero checks did
  not verify anything.
- **`severityCounts`** — start with `critical`, then `high`. A critical failure
  means financial corruption, cross-tenant exposure or an unverifiable report
  endpoint.
- **`scenarios[].checks`** — read failed checks first, then their `expected`,
  `actual`, `difference` and `note`. The note states the rule and the tolerated
  difference.
- **`scenarios[].failure`** — message, suggested root cause, repro steps and
  record ids. Use the record ids with `get_document` or
  `inspect_database_record` for a narrower investigation.
- **`blocked`** — a scenario that timed out or could not run lacks evidence. It
  is not a pass.
- **`environment`** — confirm `appUrl` and `environment` are the test target
  before trusting any result.

Use `get_run_report`, `get_latest_run_report` or `export_run_report_markdown`
over MCP, or `pnpm cli report <runId>` locally. Compare runs only when the
application commit and database state are comparable.
