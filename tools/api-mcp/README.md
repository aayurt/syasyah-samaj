# Syasyah Samaj API MCP

An MCP server and backend validation harness for the Syasyah Samaj accounting
application (Payload CMS + Next.js + better-auth + PostgreSQL).

The server exposes the application's API to an AI agent over the Model Context
Protocol, and it runs executable accounting scenarios that provision disposable
test companies, post real documents, and independently recompute the financial
statements from raw journal data. It is a client of the running application at
`https://sysyah.local`; it does not embed the application and it never writes
directly to the database.

## Quick start

Requirements: Node.js `>=20.11.0`, pnpm, and a running local application.

```bash
cd tools/api-mcp
pnpm install
cp .env.example .env
# set API_MCP_USER_EMAIL and API_MCP_USER_PASSWORD for a test super-admin
pnpm build
pnpm cli run smoke
```

`.env` is loaded from this package. Never point it at production.

To run the MCP server over stdio:

```bash
node dist/index.js
```

The process waits for JSON-RPC on stdin, so it is normally launched by an MCP
client rather than used interactively. A client configuration looks like:

```json
{
  "mcpServers": {
    "syasyah-api": {
      "command": "node",
      "args": ["/absolute/path/to/tools/api-mcp/dist/index.js"]
    }
  }
}
```

The SDK is `@modelcontextprotocol/sdk`, using `McpServer` and
`StdioServerTransport`. Server logs go to stderr; stdout is reserved for the
protocol.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm build` | Compile TypeScript to `dist/`. |
| `pnpm dev` | Run the stdio MCP server from source with `tsx`. |
| `pnpm start` | Run the compiled server (`node dist/index.js`). |
| `pnpm typecheck` | Type-check without emitting. |
| `pnpm test` | Run the vitest unit suite. |
| `pnpm cli` | Developer CLI: tools, env, suites, run, report, cleanup. |

CLI examples:

```bash
pnpm cli tools
pnpm cli suites
pnpm cli run full
pnpm cli run accounting --scenario=sales-and-payment
pnpm cli report <runId>
pnpm cli cleanup preview <tenantId>
```

## What is implemented

- **MCP tool layer** — 74 tools in 11 groups: discovery, authentication and
  users, organisations, accounting setup, transactions and documents, reports,
  billing settings, independent validation, database inspection, cleanup, and
  test execution/reporting. 43 are read-only, 26 are destructive and 5 are
  non-destructive writes.
- **Runner and suites** — `smoke`, `accounting`, `security` and `full`, with
  per-scenario timeouts, failure isolation, evidence capture and persisted
  Markdown/JSON reports under `reports/<runId>/`.
- **Scenarios** — eight documented backend validation scenarios plus an RBAC
  permission matrix. Each provisions its own isolated company and records the
  expected behaviour and named checks it asserts.
- **Independent validation engine** — recomputes double-entry integrity, trial
  balance, P&L, balance sheet, cash flow, VAT, inventory, fixed assets and
  opening/closing balances from raw posted data, compares them with the
  application's report endpoints, and checks scenario expectations derived from
  the inputs. It imports no application report code and has no database access.
- **Testkit and cleanup** — test-company provisioning, seeded charts, baselines,
  a provenance registry, dry-run cleanup previews and guarded execution.
- **Read-only database inspector** — SELECT-only PostgreSQL/SQLite inspection
  with 15 integrity checks, redacted targets and a hard-coded no-write policy.

The tool inventory is in [docs/MCP_TOOLS.md](docs/MCP_TOOLS.md). The scenario
catalogue is in [docs/SCENARIOS.md](docs/SCENARIOS.md).

## Current status

The tool layer, runner, the eight backend scenarios plus the RBAC matrix, the
independent validation engine, the testkit and the read-only database inspector
are implemented and pass end to end.

Latest verified runs (2026-12-04, application commit `4325e396`):

| Run | Suite | Scenarios | Checks | Result |
| --- | --- | --- | --- | --- |
| `lead-full-1` | full | 9/9 | 421 (404 passed) | **passed** |
| `lead-accounting-5` | accounting | 5/5 | 391 (374 passed) | **passed** |
| `lead-security-5` | security | 3/3 | 21/21 | **passed** |
| `lead-smoke-16` | smoke | 3/3 | 111 (107 passed) | **passed** |
| unit/integration | vitest | — | 169 passed, 2 skipped | **passed** |
| `scripts/mcp-stdio-smoke.ts` | stdio MCP | — | 74 tools listed, read-only calls | **passed** |

The 17 non-passing checks in the full run are all severity `low`: the
independent engine records them as observations for known application
limitations (no cash-flow activity classification, fallback P&L/balance-sheet
classification, normal-balance sign reviews). They do not mark a scenario
failed. Raw evidence is in `reports/<runId>/report.json` and `report.md`;
curated results and confirmed defects are in
[docs/REGRESSION_RUNS.md](docs/REGRESSION_RUNS.md).

## Safety

Destructive work requires `API_MCP_ENV=test` and
`API_MCP_ALLOW_DESTRUCTIVE=1`; cleanup execution additionally requires
`API_MCP_CLEANUP_EXECUTE=1` and an explicit `confirm: true`. Every test company
must contain `API_MCP_TEST_ORG_PREFIX` (default `MCP-TEST`) in its name or code,
and cleanup requires a matching entry in `.state/registry.json`. The billing
settings global is shared by all companies, so scenarios snapshot and restore it.

Never run the toolkit or the database inspector against production or a remote
database. The full procedure is in
[docs/SAFETY_AND_CLEANUP.md](docs/SAFETY_AND_CLEANUP.md).

## Documentation

| Document | Contents |
| --- | --- |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layers, request and run data flow, safety model, independence of the validation engine. |
| [MCP_TOOLS.md](docs/MCP_TOOLS.md) | All 74 tools by capability, with read-only/destructive classification. |
| [REGRESSION_RUNS.md](docs/REGRESSION_RUNS.md) | Verified run results and confirmed application defects. |
| [SCENARIOS.md](docs/SCENARIOS.md) | Scenario ids, expected behaviour, check names, suites and how to run them. |
| [ACCOUNTING_VALIDATION.md](docs/ACCOUNTING_VALIDATION.md) | Recomputation rules, expectations, API comparison and severity semantics. |
| [SAFETY_AND_CLEANUP.md](docs/SAFETY_AND_CLEANUP.md) | Environment flags, test marker, billing snapshot/restore, cleanup workflow, database read-only policy. |
| [AI_AGENT_GUIDE.md](docs/AI_AGENT_GUIDE.md) | Setup, first calls, golden workflow, operating rules and report reading. |
| [BUSINESS_RULES.md](docs/BUSINESS_RULES.md) | Application accounting and posting rules. |
| [API_SURFACE_MAP.md](docs/API_SURFACE_MAP.md) | Endpoint, auth, collection and payload map. |

## Layout

```
tools/api-mcp
├── src/
│   ├── index.ts              stdio MCP entry point
│   ├── cli.ts                developer CLI
│   ├── tools/                MCP tool implementations
│   ├── runner/               suite execution and report persistence
│   ├── scenarios/            executable business scenarios
│   ├── validation/           independent accounting engine
│   ├── testkit/              provisioning, baselines, cleanup
│   ├── db/                   read-only database inspector
│   └── state/                provenance registry
├── docs/
├── reports/<runId>/          generated run evidence
├── .state/                   local registry and baselines
└── logs/
```
