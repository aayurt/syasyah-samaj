# MEMORY.md - Durable Facts and Decisions

- Syasyah Samaj local stack: canonical origin `https://sysyah.local`, app container `syasyah-samaj-app-1`, Postgres 16 on host port 5433 (`postgres/postgres`, db `syasyah`). Repo-root `.env` points at the remote production DB — never write to it.
- API MCP testing toolkit lives in `tools/api-mcp` (standalone package, build to `dist/`, MCP over stdio). Latest verified state (2026-12-04/05): `full` suite 9/9 scenarios, 421 checks; `security` 21/21; vitest 169 pass/2 skipped; stdio smoke 74 tools. Evidence in `tools/api-mcp/reports/<runId>/`, curated defects in `tools/api-mcp/docs/REGRESSION_RUNS.md`.
- Application defects confirmed: multi-tax `taxLines` vouchers cannot post (no `taxType` persisted); no cash-flow activity classification; P&L/BS fallback classification; trial-balance signed vs GL natural sign conventions; fiscal close needs manual temporary-account closing entry and manual opening-balance posting; `gl-accounts/:id/children|ledger` 500; string relationship ids rejected by chart/opening-balance endpoints; global company-admin email uniqueness; `tenants` has no `name` column; `OB-POSTED-NO-JE` rows; single-record deletes take ~45 s (D12), so bulk test-org cleanup must be an offline maintenance job and aborted cleanup runs leave Postgres `idle in transaction` locks until the app container is restarted.
- Actor-based authorisation must be evidenced through normal app endpoints, not discovery tools: `list_organizations` intentionally uses the system session.
- Suite status rule: scenario fails only on failed checks with severity critical/high/medium; low/info failures are observations.
- When long-running API calls time out while deletes/creates are in flight, check `pg_stat_activity` for `idle in transaction` and restart the app container to release locks; do not point a second cleanup loop at the same tenants.

## UI QA infrastructure (syasyah-samaj, Dec 2026)

- Live harness lives in `tools/ui-qa/` (MCP scripts + reports) and `apps/billing/e2e-real/` (Playwright Test).
  131 tests in 11 files; `VISUAL=1` opts into 6 pixel baselines.
- **Critical open defect F-018**: outbox writes are rejected by `/api/sync` ("The following field is invalid:
  Tenant") and then dropped from the queue, while the UI reports success. Cause: partial `req` passed to
  `payload.create` in `src/app/api/sync/route.ts#processOperation`. Nothing written through the offline-first
  path reaches the server, so always verify writes against `/api/...` rather than trusting the toast.
- Never trust a success notification in this app: verify through the API. That rule came from a real failure.
