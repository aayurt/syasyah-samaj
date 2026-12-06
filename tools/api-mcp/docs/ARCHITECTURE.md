# Architecture

`tools/api-mcp` is a Model Context Protocol server plus an executable backend
regression harness for the Syasyah Samaj application. It talks to the running
application over the public HTTP API, provisions disposable test companies,
exercises real workflows, and independently recomputes the accounting result
from the raw posted data.

The server targets the canonical local origin `https://sysyah.local`. It never
uses a direct database connection for application writes.

## 1. System context

```
┌─────────────────┐        stdio / JSON-RPC        ┌──────────────────────────┐
│ MCP client      │ ◄────────────────────────────► │ api-mcp server           │
│ (AI agent, CLI) │                                │ src/index.ts             │
└─────────────────┘                                └────────────┬─────────────┘
                                                              │
                        ┌─────────────────────────────────────┼──────────────────────────────┐
                        │                                     │                              │
                        ▼                                     ▼                              ▼
              ┌──────────────────┐                  ┌──────────────────┐          ┌──────────────────┐
              │ Tool layer       │                  │ Runner +         │          │ Read-only DB     │
              │ src/tools        │                  │ scenarios        │          │ inspector        │
              └────────┬─────────┘                  └────────┬─────────┘          └────────┬─────────┘
                       │                                     │                             │
                       └──────────────────┬──────────────────┘                             │
                                          ▼                                                │
                               ┌──────────────────────┐                                   │
                               │ HTTP client          │                                   │
                               │ src/http/client.ts   │                                   │
                               └──────────┬───────────┘                                   │
                                          │ HTTPS REST                                    │
                                          ▼                                               ▼
                               ┌──────────────────────┐                         ┌──────────────────────┐
                               │ Syasyah Samaj app    │                         │ PostgreSQL / SQLite  │
                               │ Payload + Next.js    │                         │ SELECT-only session  │
                               └──────────────────────┘                         └──────────────────────┘
```

The MCP server is a client of the application, not part of it. It has no
application source imports and no privileged write path into the database.

## 2. Layers

| Layer | Location | Responsibility |
| --- | --- | --- |
| Transport and registration | `src/index.ts`, `src/mcp/toolIndex.ts`, `src/mcp/registry.ts` | Create the `@modelcontextprotocol/sdk` server, register every tool, expose the stdio transport, convert handler results to MCP content. |
| Tool layer | `src/tools/*.ts` | Validate arguments, apply safety guards, call the HTTP client, shape the response envelope and checks. |
| HTTP client | `src/http/client.ts`, `src/http/errors.ts` | Per-session cookie jars, bearer/cookie auth, tenant headers and query parameters, retries for transient gateway errors, typed `ApiError`. |
| Discovery | `src/discovery/*.ts` | Static route/module/entity catalogues, business rules, environment metadata. |
| Runner | `src/runner/index.ts`, `src/runner/context.ts`, `src/runner/report.ts` | Suite selection, per-scenario context, timeouts, check collection, evidence capture, report rendering and persistence. |
| Scenarios | `src/scenarios/*.ts` | Executable business workflows with documented expected behaviour and explicit assertions. |
| Validation engine | `src/validation/*.ts` | Pure TypeScript recomputation of accounting statements from raw journal/document data, comparison with application report endpoints, expectation checks. |
| Testkit | `src/testkit/*.ts` | Test-company and baseline provisioning, chart seeding, opening balances, cleanup planning and execution. |
| DB inspector | `src/db/*.ts` | Strictly read-only schema introspection and integrity checks against PostgreSQL or SQLite. |
| Persistence | `src/state/registry.ts`, `src/runner/report.ts`, `src/utils/fs.ts` | Local registry of created records, run reports under `reports/`, logs under `logs/`, state under `.state/`. |

The tool layer never reaches into the validation engine's internals for its
business inputs. It passes the HTTP-loaded dataset in, receives computed
statements and checks, and returns them unchanged.

## 3. Tool call lifecycle

1. An MCP client sends `tools/call` over stdio.
2. `McpServer` dispatches to the handler registered by
   `registerAllToolsOnServer` in `src/mcp/toolIndex.ts`.
3. The tool's zod schema parses and validates arguments.
4. Shared guards run, where applicable:
   - `assertWritable()` rejects calls when `API_MCP_READ_ONLY=1`;
   - `assertDestructiveAllowed(action)` requires both
     `API_MCP_ALLOW_DESTRUCTIVE=1` and a resolved `test` environment;
   - `assertTestOrganizationName()` requires the configured test marker for
     test-company creation.
5. The handler calls `appClient` with the service or actor session. The client
   attaches the session cookie, `Origin`, `x-active-company-id` and `?tenant=`
   context.
6. The handler returns a `ToolResponse` envelope:
   `{ ok, operation, operationId, data?, checks?, errors?, meta? }`.
7. `runTool` converts thrown `ToolFailure` values into structured errors.
   `registry.ts` redacts secrets and returns both text and structured content.

Every response carries an `operationId` for log correlation. Errors use stable
codes such as `SAFETY_READ_ONLY`, `SAFETY_DESTRUCTIVE_DISABLED`,
`SAFETY_TEST_MARKER_REQUIRED`, `APP_HTTP_403` and `MISSING_ARGUMENT`.

## 4. Test-run data flow

A run is executed by `runSuite` (`src/runner/index.ts`), whether invoked through
the MCP tool `run_test_suite` or the developer CLI.

1. **Select the suite.** `smoke`, `accounting`, `security` or `full`; an optional
   `scenarioIds` list narrows the selection. The suite definition decides the
   order.
2. **Authenticate the service session.** `ensureSystemSession()` signs in with
   `API_MCP_USER_EMAIL` / `API_MCP_USER_PASSWORD` through
   `POST /api/auth/sign-in/email` and keeps the cookie jar in memory.
3. **Create the scenario context.** Each scenario gets a run id, its own
   evidence buffer, check list and report subdirectory.
4. **Invoke tools in-process.** `ScenarioContext.tool()` resolves the same
   `toolHandler` used by the MCP surface. Scenarios therefore exercise the same
   argument validation, safety guards and HTTP paths an external agent uses.
5. **Provision data.** Scenarios create a company whose name contains the test
   prefix and the run id, seed a chart of accounts, open a fiscal year, create
   parties/items, then create and post documents or journal entries.
6. **Validate independently.** `validate_accounting` loads raw data with GET
   requests, recomputes all statements, compares them with application report
   endpoints, and evaluates scenario expectations computed from the raw inputs.
7. **Record evidence.** Tool calls, truncated responses, created record ids,
   notes and artefacts are attached to the scenario report. A failure includes
   repro steps and a suggested root cause.
8. **Persist the report.** `reports/<runId>/report.json` and
   `reports/<runId>/report.md` are written. Scenario-level artefacts, when
   produced, live under `reports/<runId>/<scenarioId>/`.
9. **Retain the registry.** Created records are recorded in
   `.state/registry.json`; cleanup eligibility depends on that registration,
   not on name matching alone.

Scenarios do not share a company. Each one provisions its own isolated company
so failures cannot cascade through shared state. The billing-settings global is
the exception: it is shared application-wide, so scenarios that post documents
snapshot it, point it at their company's accounts, and restore it in a `finally`
block.

## 5. Why the validation engine is independent

The validation engine (`src/validation/`) is deliberately separate from the
application's report code.

- **No source imports.** It imports only types and utilities from this package.
  It does not import Payload collections, hooks, posting services or report
  handlers.
- **No database reads.** Its only input is a dataset assembled from public GET
  endpoints (`gl-accounts`, `fiscal-years`, `journal-entries`, `tax-types`,
  `documents`, `stock-movements`, `fixed-assets`, `opening-balances`).
- **Recomputation from first principles.** Trial balance, P&L, balance sheet,
  cash reconciliation, VAT, inventory, fixed assets and opening/closing
  balances are derived from journal lines and document records, not copied from
  an API response.
- **Explicit comparison.** The engine calls the application's report endpoints
  and compares their values with its own. A disagreement is reported as a
  failed check, not hidden.
- **Expectations from inputs.** Scenarios pass amounts they can derive from the
  transactions they created (`revenue`, `netIncome`, `totalAssets`, and so on).
  They never read the application's total and feed it back as the expectation.
- **Deterministic output.** Given the same dataset and range, the engine returns
  the same statements and checks. It is pure computation over the dataset.

This separation is what makes a passing run meaningful. If both the assertion
and the implementation came from the same code, a defect in that code would
also change the expected value and the test would still pass.

## 6. Safety architecture

Safety is layered, not a single flag.

| Layer | Mechanism |
| --- | --- |
| Target labelling | `API_MCP_ENV` resolves to `test`, `staging`, `production` or `unknown`. Destructive execution requires `test`. |
| Global write switch | `API_MCP_READ_ONLY=1` blocks all mutating tools. |
| Destructive switch | `API_MCP_ALLOW_DESTRUCTIVE=1`, together with `API_MCP_ENV=test`, enables destructive tools. |
| Test marker | Test companies must include `API_MCP_TEST_ORG_PREFIX` (default `MCP-TEST`) in the name or code. |
| Registry | The local registry proves which records this toolkit created. Cleanup requires registration. |
| Cleanup confirmation | `execute_cleanup` requires `confirm=true` and `API_MCP_CLEANUP_EXECUTE=1`, and is capped by `API_MCP_MAX_CLEANUP_ORGS`. |
| Database access | The DB inspector opens read-only transactions and SELECT-only queries; `allowDirectDbWrites` is hard-coded `false`. |
| Evidence preservation | Failures keep record ids and repro steps; cleanup is never run automatically at the end of a failed scenario. |

The full operator procedure is in [SAFETY_AND_CLEANUP.md](SAFETY_AND_CLEANUP.md).

## 7. Reporting model

A `RunReport` contains:

- run identity: `runId`, suite id/title, scenario ids, start/finish, duration;
- status: `passed`, `failed` or `blocked`;
- totals: scenarios, passed, failed, blocked, checks, checks passed/failed;
- severity counts for failed checks;
- environment: app URL, environment label, git commit/branch/dirty, Node
  version, package version, safety mode;
- per scenario: status, checks, verified expected behaviour, evidence, notes,
  severity, and a failure block with message, suggested root cause, repro steps
  and record ids;
- artefact paths for the JSON and Markdown reports.

Scenario status rules:

- `failed` if any check failed or the scenario threw;
- `blocked` if it timed out, threw `ScenarioBlocked`, or produced no checks;
- `passed` only when it produced at least one check and all checks passed.

## 8. Extension points

- **New tool:** register it in the relevant `src/tools/*.ts` module; the module's
  registrar is already included in `src/mcp/toolIndex.ts`. Duplicate names throw
  at index build time.
- **New validation rule:** add it to the appropriate `src/validation/*.ts`
  computer or validator and return a `CheckResult` with a stable check name and
  severity.
- **New scenario:** implement a `ScenarioDefinition` with `id`, `title`,
  `description`, `expectedBehaviour` and `run(context)`, then add it to
  `src/scenarios/index.ts` and to the suites that should include it.
- **New suite:** add a `SuiteDefinition` in `src/runner/suites.ts`.

## 9. Non-goals

- The MCP server does not replace the application's own test suite or UI tests.
- The validation engine does not repair data; it reports discrepancies.
- The DB inspector does not migrate, truncate, backfill or write.
- The toolkit does not provision production data or production credentials.
