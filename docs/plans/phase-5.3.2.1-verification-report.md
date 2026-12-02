# Phase 5.3.2.1 — Final Acceptance Verification Report

**Status:** Completed — **verdict: READY TO FREEZE PHASE 5.3.2**
**Date:** 2026-12-02 (Asia/Kathmandu)
**Mode:** Verification only. No production accounting logic, API, UI, database schema, or migration changes were authorized or made.
**Working tree at verification time:** `main` @ `b8f5c424` (latest commit is Phase 5.1.2; all Phase 5.2.x / 5.3.x work is uncommitted, as in the preceding phases).

---

## 1. Scope and constraints

This phase re-runs and reconciles the Phase 5.2.1 regression baseline, performs a live
authenticated HTTP smoke against the running Docker stack for both consolidated statements, and
confirms that the verification itself caused no working-tree changes. Constraints honored:

- No edits to `src/utilities/consolidatedFinancialStatements.ts`, `src/collections/JournalEntries/index.ts`,
  SPA files, schema, migrations, or docs describing behavior.
- Database access read-only (`SELECT` only) for the live smoke; no users, tenants, mappings,
  classifications, or accounting rows created or updated.
- No permanent users created and no tenant data altered. Existing acceptance fixtures only.
- Jest invocations re-used the existing integration harness and its own test-scoped fixture
  slugs (see §5 for side effects).

---

## 2. Deliverable 1 — Phase 5.2.1 regression reconciliation

### 2.1 Fresh execution (exact counts)

Command (same as Phase 5.3.2 §5):

```bash
docker compose exec -T app env SEED_LOCAL=true NODE_OPTIONS=--experimental-vm-modules \
  node_modules/.bin/jest --config jest.integration.config.cjs \
  --forceExit --runInBand --colors=false \
  src/utilities/balance-sheet-provenance.integration.test.ts \
  src/utilities/balance-sheet-endpoint.integration.test.ts \
  src/utilities/consolidated-tb-reconciliation.integration.test.ts
```

| Suite | Tests | Pass | Fail |
| --- | --- | --- | --- |
| `src/utilities/balance-sheet-provenance.integration.test.ts` | 3 | 3 | 0 |
| `src/utilities/balance-sheet-endpoint.integration.test.ts` | 7 | 6 | **1** |
| `src/utilities/consolidated-tb-reconciliation.integration.test.ts` | 7 | 7 | 0 |
| **Total** | **17** | **16** | **1** |

Result: `Test Suites: 1 failed, 2 passed, 3 total` / `Tests: 1 failed, 16 passed, 17 total`.
(JSON run: `/tmp/reg5321.json`, log `/tmp/reg5321.log`.)

### 2.2 Exact failing suite and test

- Suite: `src/utilities/balance-sheet-endpoint.integration.test.ts`
- Test: `Balance Sheet endpoint (actual handler) › 5) unposted OB (postedToJournal=false) included as unposted opening balance`
- Assertion (line 103): `expect(assetBalance(body)).toBe(400)`
- Observed: `Expected: 400`, `Received: 0`.

Standalone re-run of the single test (`jest -t "unposted OB"`): **1 failed, 6 skipped**
(`/tmp/reg5321-isolated.log`). The failure is deterministic and not caused by cross-test fixture
pollution.

### 2.3 Comparison with the Phase 5.3.1.2 passing baseline

The Phase 5.3.1.2 regression evidence is preserved in `/tmp/phase5312-regression.log`
(2026-12-02 22:38) and companion logs:

| Phase 5.3.1.2 evidence | Suites | Tests | Result |
| --- | --- | --- | --- |
| `/tmp/phase5312-regression.log` (CTB, fiscal-boundary, balance-sheet-provenance) | 3 | 17 | 17/17 pass |
| `/tmp/phase5312-mapping-payload.log` | 1 | 5 | 5/5 pass |
| `/tmp/phase5312-focused.log` (phase531Classification + mapping validation) | 2 | 26 | 26/26 pass |

Key point: the Phase 5.3.1.2 regression selection did **not** include
`balance-sheet-endpoint.integration.test.ts`. The overlapping suite (`balance-sheet-provenance`)
passes in both runs. `consolidated-tb-reconciliation` was green in the earlier 8-suite / 56-test
baseline (`/tmp/regFinal.log`, matching Phase 5.3.1 completion report §8) and is green again now.

The failing suite is **not a Phase 5.3.2 regression**:

1. It was already recorded as failing in the **Phase 5.3.1 completion report §9** (2026-12-02),
   before Phase 5.3.2 began: *"`balance-sheet-endpoint.integration.test.ts` — 'unposted OB included
   as unposted opening balance': handler returns 0 instead of 400 (the shared fiscal-period /
   opening-balance boundary defect excluded from scope). The other 6 tests pass…"* — the same
   suite, same test, same expectation, same symptom.
2. Phase 5.3.2 did not modify the single-tenant `/balance-sheet` handler
   (`src/collections/JournalEntries/index.ts` line ~485), the opening-balance provenance block,
   or `src/utilities/fiscalPeriod.ts`. The only production edit to `JournalEntries/index.ts` in
   Phase 5.3.2 was appending the two central-only consolidated endpoints (lines ~200–269).
3. Both the test file and the implementation are uncommitted pre-existing work; no Phase 5.3.2
   artifact touches them.
4. A no-`SEED_LOCAL`/older run (`/tmp/all.log`, 12-02 09:59) shows this suite green at a time
   when other failures existed; the deterministic failure appears in the post-Phase-5.2.x
   state and is already documented at the Phase 5.3.1 freeze. The relevant baseline for 5.3.2
   is Phase 5.3.1, where it is a known, excluded defect.

**Conclusion:** the single failure is the same pre-existing, already-documented
fiscal-period/opening-balance boundary defect; Phase 5.3.2 introduces no new regression
(16/17 with the same single known failure; all other suites 10/10).

> Note on the earlier "8 suites / 81 tests" recollection: no repo or `/tmp` artifact records an
> 81-test Phase 5.3.1.2 run. The artifact-backed baselines are 3 suites / 17 tests (5.3.1.2
> regression) and 8 suites / 56 tests (5.3.1 core regression, `/tmp/regFinal.log`). The
> reconciliation above relies on those artifacts.

---

## 3. Deliverable 2 — live authenticated HTTP smoke

### 3.1 Method

Running stack (`docker compose ps`): `proxy`, `app`, `billing`, `db` all Up. Canonical origin
`https://sysyah.local` with `Origin: https://sysyah.local` on every request (required by the
better-auth guard), `NODE_TLS_REJECT_UNAUTHORIZED=0` for the local certificate. Session cookie
from `POST /api/auth/sign-in/email`, then `GET`:

- `/api/journal-entries/consolidated-balance-sheet`
- `/api/journal-entries/consolidated-profit-loss`

Users (existing acceptance/seed fixtures only; no user created):

| User | Role | Scope |
| --- | --- | --- |
| `acc.central.a@test.local` | central-treasurer | ACC-A (tenant 41) + branches ACC-A1 (42), ACC-A2 (43), FY ACT-2026 (id 32) |
| `acc.central.b@test.local` | central-treasurer | ACC-B (tenant 44) + branch B1 (45), FY ACT-B-2026 (id 37) |
| `acc.branch.a1@test.local` | illaka-accountant | branch user — must be rejected |
| anonymous | — | must be rejected |

Script: `/tmp/p5321-live-verify.mjs`; evidence JSON: `/tmp/p5321-live-evidence.json`.
**Result: 38/38 checks pass.**

### 3.2 Results

| Area | Checks | Result |
| --- | --- | --- |
| Auth gate | anonymous BS/P&L → 401 `{"error":"Unauthorized"}`; branch-user BS/P&L → 403 | PASS |
| HTTP/JSON | Both endpoints 200 with `application/json` for authorized central users | PASS |
| Envelope/structure | BS: `statement`, `financialStatement`, `scope`, `period`, `sections` (9 sections), `totals`, `resultBasis`, `exceptions`, `unclassified`, `unclassifiedTotals`, `disclosures`, `integrityWarnings`, `balanced`, `reconciled`, `metadata`. P&L: `statement:'profit-loss'`, `financialStatement:'income-statement'`, `sections`, `totals`, `exceptions`, `unclassified`, `disclosures`, `integrityWarnings`, `reconciled`, `metadata` | PASS |
| Scope (parent + branches) | BS/P&L `scope.parentTenant.id = 41`; `scope.tenants = [41 parent, 42 branch, 43 branch]`; `model:'commercial'`, `mixedModel:false`, `branchFilter:null` | PASS |
| Period | `fiscalYearId:32`, `fiscalYearLabel:'ACT-2026'`, local `+05:45` period and `asOf: 2026-12-31T23:59:59.999+05:45`; `resultBasis.basis='fiscal-year-to-date'` | PASS |
| Totals arithmetic | All totals keys numeric; identities hold: `currentAssets = netAssets − nonCurrentAssets`, `assets = netAssets`, `totalEquity = equity + currentYearResult`, `liabilitiesAndEquity = liabilities + totalEquity`, `assets = liabilitiesAndEquity`; P&L `netIncome`, `netCostOfSales`, `grossProfit`, `operatingResult`, `netProfit` identities hold | PASS |
| Data reconciliation | ACC-A response totals reconcile exactly to DB posted entries for scope tenants 41+42+43, FY32: **debit 2520 / credit 2520**; branch-only `branch=42` reconciles to **700/700** (tenant 42 only); ACC-B reconciles to its own **4421/4421** | PASS |
| Cross-parent isolation | `tenant=44` query parameter does not widen scope (still 41/42/43, ACC-A only; totals unchanged, no ACC-B account ids in rows). Foreign `branch=45` → **403 `UNAUTHORIZED_TENANT`**. ACC-B response contains no ACC-A account ids (and vice versa) | PASS |
| Branch filter | `branch=42` → 200, scope only `[42]`, `branchFilter:42`, parent scope retained, amounts 700/700 | PASS |
| Mixed model | Not exercisable over live HTTP in this environment — see §3.3 | Deferred (handler-level evidence) |

### 3.3 Dataset limitation and mixed-model deferral

- **ACC fixture chart classification:** the acceptance tenants (41–45) seeded by the Phase 5.2.2.2
  fixture have **no `statementSection` classification** on their GL accounts (0 of 5/3/3/3/2
  classified) and their active mappings point at template accounts that also have no statement
  section. The engine therefore correctly reports `totals` all `0`, `balanced:false`,
  `reconciled:false`, **6 unclassified accounts** and `unclassifiedTotals { debit: 2520,
  credit: 2520 }` with `classification-unresolved` exceptions. Statement *structure, scope,
  arithmetic, and amount reconciliation* are verified live; non-zero **classified** section
  totals cannot be demonstrated on this dev dataset without altering fixture data (forbidden).
  Non-zero classified totals are covered by the Phase 5.3.2 handler-level integration suite
  (15/15, tests A1–A12; e.g. assets 1985, liabilities+equity 1985, net profit 910 on the P532
  fixture).
- **Mixed model (`MIXED_ORGANISATION_MODEL`):** the mixed fixture user
  `pmix532@test.local` (tenant 194 commercial parent + 195 non-profit branch) has **no
  better-auth credential row**, so live login returns 401; creating/repairing credentials is a
  database write and is outside this verification mandate. All other credentialed users are
  ACC-A/ACC-B, whose scopes are entirely commercial. The 409 default-deny and
  `allowMixedModel=true` opt-in (200, `scope.model:'mixed'`) remain substantiated by the
  handler-level integration tests (Phase 5.3.2 suite, "409 mixed + opt-in" cases). No code defect
  is inferred from the inability to exercise this path over HTTP; it is an environment limitation.

---

## 4. Deliverable 3 — "suitable central user" handling

No permanent users were created and no tenant data was altered. Existing acceptance central
users with credentials and accounting entities were available (ACC-A / ACC-B) and used. The
mixed-model scope had no credentialed user; per the task instructions this was reported as a
limitation rather than worked around by writing to the database.

Two findings explain why other candidate users were not usable and are **not** Phase 5.3.2
defects:

- Production-style dev users (`aayurtshrestha@gmail.com`, `admin@syasyahsamaj.com`,
  `demo@syasyahsamaj.com`) have no accounting-entity assignment (`tenant_id` null), so the
  endpoint returns the documented structured `400 NO_ACCOUNTING_ENTITY` (recorded in the Phase
  5.3.2 completion report §5). This is a dev-data/seeding limitation.
- The P532/POB532/PMIX532 integration-fixture users exist in the DB but have no better-auth
  credential rows (the Payload local-API fixtures rely on handler-level calls, not HTTP login).

---

## 5. Working tree and side effects

- **Working tree:** `git status --short` before and after verification shows the same **81
  entries** (28 modified + 53 untracked), all pre-existing Phase 5.2.x / 5.3.x work. This
  verification added **no** production, API, UI, schema, or migration changes. The only new
  file is this report (`docs/plans/phase-5.3.2.1-verification-report.md`, untracked until
  committed) — a documentation artifact, not implementation.
- **No code changes / no Graphify run:** no source edit was made, so `graphify update .` was not
  required; dirty `graphify-out/` entries are the pre-existing Phase 5.3.2 refresh.
- **Database side effects:** live HTTP sign-ins created better-auth `sessions` rows (87 total at
  end vs 81 before this verification) — standard auth telemetry, no accounting/tenant rows
  changed (`users=20`, `tenants=30`, `journal_entries=68`, `gl_accounts=627` unchanged). Re-running
  the regression suites re-created their own test-scoped fixture tenants/accounts (BSEP/P532
  etc.) via the existing `SEED_LOCAL=true` harness — fixture-only behavior, unchanged from prior
  phases.
- **Live evidence artifacts** stay outside the repo (`/tmp/p5321-live-verify.mjs`,
  `/tmp/p5321-live-evidence.json`, `/tmp/reg5321*.log|json`), matching prior-phase practice.

---

## 6. Observations (non-blocking, no action taken)

1. **Balance-sheet warning wording when only unclassified accounts exist.** With all section
   totals equal (0 = 0) but 6 unclassified accounts, the engine emits `"Balance Sheet does not
   balance: assets 0 vs liabilities + equity 0."` in addition to the unclassified warning. The
   flags are correct (`balanced:false`, `reconciled:false`), but the message text is misleading in
   this unclassified-only case. Cosmetic API-message observation, not an accounting or contract
   defect; fixing it would be a behavior/message change outside this verification mandate.
2. **P&L unclassified disclosure.** The P&L response exposes `unclassified` rows and
   classification exceptions and sets `reconciled:false`, but does not add an explanatory
   `integrityWarnings` entry as the BS does. Data is still disclosed; observation only.
3. **Which fixture state drives zero totals.** As described in §3.3, the ACC acceptance chart was
   seeded before classification backfill; the engine correctly reports the amounts as
   unclassified rather than fabricating section totals. This is a dev-fixture state, not a code
   defect, and is why the live smoke validates structure/scope/isolation/amount-reconciliation
   while classified totals remain covered by the handler-level suite.

---

## 7. Final verdict

**READY TO FREEZE PHASE 5.3.2.**

Rationale:

- New Phase 5.3.2 evidence stands: integration suite 15/15; SPA typecheck and build pass; live
  HTTP now confirms both consolidated endpoints over the running stack with a genuine
  authenticated central user and accounting entity: HTTP 200, correct envelope/structure, parent
  + branch scope (41/42/43), FY period in accounting-local time, arithmetic-consistent statement
  totals, exact reconciliation to posted DB amounts (2520/2520; branch-only 700/700), cross-parent
  isolation (no ACC-B data; `tenant=44` ignored; foreign branch 403), and correct 401/403 auth
  gates (38/38 checks).
- The one Phase 5.2.1 regression failure is the **same, previously documented, pre-existing**
  fiscal-period/opening-balance boundary defect (`balance-sheet-endpoint` test 5, 6/7), not caused
  by Phase 5.3.2; no other suite changed status (all 10 other regression tests pass).
- No working-tree/production changes were made by this verification.

**Carried limitations (do not block the freeze; no defects found):** live mixed-model 409/opt-in
path is deferred to handler-level evidence because no credentialed user exists for the mixed
fixture scope and creating one is outside the read-only mandate; the ACC acceptance dataset lacks
chart classification, so live section totals are zero-consistent rather than non-zero (classified
totals are covered by integration tests A1–A12). The pre-existing `balance-sheet-endpoint` test 5
failure and the Phase 5.3.1-recorded `fiscalPeriod.ts` boundary defect remain tracked as separate
maintenance work, explicitly excluded from Phase 5.3.2.

---

## Evidence index

| Artifact | Purpose |
| --- | --- |
| `/tmp/p5321-live-verify.mjs` | Live authenticated HTTP verification script (read-only) |
| `/tmp/p5321-live-evidence.json` | 38/38 check results + response snapshots |
| `/tmp/reg5321.log`, `/tmp/reg5321.json` | Fresh Phase 5.2.1 regression run + per-suite/test JSON |
| `/tmp/reg5321-isolated.log` | Standalone failing-test re-run (deterministic) |
| `/tmp/phase5312-regression.log` | Phase 5.3.1.2 baseline evidence (3 suites / 17 tests pass) |
| `/tmp/regFinal.log` | Phase 5.3.1 core regression baseline (8 suites / 56 tests pass) |
| `docs/plans/phase-5.3.1-completion-report.md` §8–§9 | Documented pre-existing failure |
| `docs/plans/phase-5.3.2-completion-report.md` §5–§6 | Phase 5.3.2 evidence carried into this verdict |
