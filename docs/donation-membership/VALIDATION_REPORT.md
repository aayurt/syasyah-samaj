# Donation & Membership — Independent Validation Report

- **Role:** QA / validation engineer (independent of implementation)
- **Branch / tree:** working tree contains the uncommitted implementation under test (`src/`, `apps/billing/src/`); QA artefacts are in `tools/api-mcp/src`, `apps/billing/e2e-real`, and this report.
- **Authority / contract:** [`docs/donation-membership/IMPLEMENTATION_CONTRACT.md`](./IMPLEMENTATION_CONTRACT.md), [`docs/donation-membership/PHASE0_DISCOVERY.md`](./PHASE0_DISCOVERY.md)
- **Validation date:** 2026-12-08 → 2026-12-09 (Asia/Kathmandu)
- **Verdict:** the posting engine and both modules are **functionally sound for the exercised paths** — every posting invariant (numbering, Dr = Cr, account mapping, fiscal year, tenant/ilaka, fund ledger, fixed-asset/inventory side effects, audit fields) held. **One high-severity product defect remains open**: a free-text in-kind `assetCategory` cannot be posted (see D2).

---

## 1. Environment

| Item | Value |
| --- | --- |
| Canonical origin | `https://sysyah.local` (no `localhost`/`127.0.0.1` used for API or UI) |
| Runtime | Docker compose stack: `syasyah-samaj-app-1` (CMS/API), `syasyah-samaj-billing-1` (SPA), `syasyah-samaj-db-1` (PostgreSQL), `syasyah-samaj-proxy-1` (nginx) |
| Stack / versions | Payload CMS 3.75 · Next.js 15 App Router · PostgreSQL · Vite/React 19 SPA · better-auth |
| API auth | super-admin `aayurtshrestha@gmail.com` via `tools/api-mcp/.env` (`READ_ONLY=0`, `ALLOW_DESTRUCTIVE=0`, `CLEANUP_EXECUTE=0`, `INSECURE_TLS=1`) |
| DB access | read-only: `docker exec syasyah-samaj-db-1 psql -U postgres -d syasyah -c "…"` — no migrations, resets or `.env` DB edits |
| QA fiscal year | FY 1183 = **BS 2083-84**, `2026-07-17 → 2027-07-16`, global freeze date 2026-07-17 |
| Toolkit | `tools/api-mcp` (`pnpm cli run <suite>`, `pnpm test`) |
| UI runner | `apps/billing` Playwright `e2e-real` (`pnpm qa:real …`) |

Health check: `GET https://sysyah.local/api/users/me` → 200 (the app has no `/api/health` route by design).

---

## 2. Artefacts and run inventory

### 2.1 MCP suite

- Scenario file: `tools/api-mcp/src/scenarios/donationMembership.ts` (10 scenarios, registered in `src/scenarios/index.ts`)
- Suite: `donation-membership` in `tools/api-mcp/src/runner/suites.ts`
- New/extended MCP tools: `tools/api-mcp/src/tools/donationsMembership.ts` (funds, membership types/schedules/transactions, fixed assets, stock movements, document approval), plus additions to `tools/api-mcp/src/tools/transactions.ts` (donation fields on `create_document`, `void_document` response normalisation) and `tools/api-mcp/src/tools/billingSettings.ts` (policy groups / account relationship ids)
- Reports: `tools/api-mcp/reports/<runId>/report.{json,md}`

Run by: `pnpm --dir tools/api-mcp cli run donation-membership`

### 2.2 Run history (dev DB, run-scoped `MCP-TEST` tenants only)

| Run id | Command | Result |
| --- | --- | --- |
| `run_mxf1b0n0_1` | full suite (baseline) | 1/10 scenarios · 46/60 checks |
| `run_mxf2iej7_1` | full suite (intermediate) | 7/10 scenarios · 60 checks |
| `run_mxf2wepy_1` | **full suite (final)** | **9/10 scenarios · 103/104 checks · 1 high-severity defect** |
| `run_mxf24bg6_1` | focused: `membership-discount-override-deferral` | passed 9/9 |
| `run_mxf2h6al_1` | focused: `donation-approval-and-closed-period` | passed 11/11 |
| `run_mxf2snhr_1` | focused: `membership-controls-negative` | passed 9/9 |
| `run_mxf2vhur_1` | focused: `membership-registration-renewal-lifetime` | passed 13/13 |
| `run_mxf37sv0_1` … | focused: `non-profit-org` (accounting regression) | passed, 4 low-severity advisory differences |

Final suite `run_mxf2wepy_1` summary:

```
scenarios: 10   passed: 9   failed: 1   blocked: 0
checks:    104  passed: 103 failed: 1
severity:  critical 0 · high 1 · medium 0 · low 0 · info 0
```

| # | Scenario | Result | Checks |
| --- | --- | --- | --- |
| 1 | `donation-monetary-fund-tagging` | PASS | 19/19 |
| 2 | `donation-inkind-assets-inventory` | **FAIL (D2 only)** | 8/9 |
| 3 | `donation-restricted-service-policies` | PASS | 13/13 |
| 4 | `fund-utilisation-controls` | PASS | 9/9 |
| 5 | `donation-lifecycle-and-idempotency` | PASS | 11/11 |
| 6 | `membership-registration-renewal-lifetime` | PASS | 13/13 |
| 7 | `membership-discount-override-deferral` | PASS | 9/9 |
| 8 | `membership-controls-negative` | PASS | 9/9 |
| 9 | `donation-approval-and-closed-period` | PASS | 11/11 |
| 10 | `donation-missing-account-mappings` | PASS | 1/1 |

### 2.3 Run-scoped tenants created for `run_mxf2wepy_1`

All tenants are throwaway QA companies named `MCP-TEST <label> <runId>`; no production tenant was used for writes (tenant 761 only read, settings snapshotted/restored).

| Scenario | Tenant id |
| --- | --- |
| donation-monetary-fund-tagging | 820 |
| donation-inkind-assets-inventory | 821 |
| donation-restricted-service-policies | 822 |
| fund-utilisation-controls | 823 |
| donation-lifecycle-and-idempotency | 824 |
| membership-registration-renewal-lifetime | 825 |
| membership-discount-override-deferral | 826 |
| membership-controls-negative (primary) | 827 |
| membership-controls-negative (cross-tenant) | 828 |
| donation-approval-and-closed-period | 829 |
| donation-missing-account-mappings | 830 |

Access model exercised: central company `C00` with child Ilakas as tenants and a central fiscal-year calendar. Each run gets a fresh chart of accounts (≈2.4k GL rows exist in dev DB) and its own FYs.

---

## 3. Accounting assertion evidence (actual numbers from `run_mxf2wepy_1`)

### 3.1 Donations — unrestricted / restricted / settlement

| Assertion | Actual |
| --- | --- |
| Voucher numbering `DON-<FY>-<serial>`, assigned at **post** (draft has none) | `DON-2083-84-0001`, `…-0002`, `…-0003`, `…-0004` |
| Dr = Cr per receipt | balanced for all 4 receipts |
| Unrestricted cash donation 1000 → donation income | Dr 1001 cash 1000 / Cr 4401 Donation Income 1000 |
| Restricted bank donation 2500 with fund tag → restricted income + fund ledger | Cr 4401 2500; fund ledger contribution row 2500; fund balance 2500 |
| Unrestricted bank donation 700 (payment-method default settlement) | settlement = 1101 bank (billing settings default), Cr 4401 700 |
| Explicit settlement account override (400) | Dr explicit cash account / Cr 4401, overriding payment-method default |
| Tenant / ilaka allocation | every posted doc carries `tenant` = QA tenant and `fiscalYear` = active FY of that tenant |
| Audit fields | `status: posted`, `postedAt` timestamps, `submittedBy` / `approval` fields present where approval is enabled |

### 3.2 Restricted deferred-liability and refundable-advance

| Policy branch | Actual |
| --- | --- |
| `restrictedHandling: 'deferred-liability'` (1200) | Dr cash 1200 / **Cr 2201 Accrued Expenses (deferred liability)** 1200 |
| `restrictedHandling: 'refundable-advance'` (1500) | Dr cash 1500 / **Cr 2001 Accounts Payable (refundable advance)** 1500 |
| Policy accounts distinct | `deferredLiability 2201 ≠ refundableAdvance 2001` (also asserted separately, `POLICY:DEFERRED-AND-REFUNDABLE-DISTINCT`) |
| Restricted income branch (`income`) | Cr 4401 3000; policy account codes 4401/2201/2001/5601 all exist, active, same company chart |

### 3.3 In-kind donations

| Branch | Actual |
| --- | --- |
| Fixed asset (capitalise) 50000, category `equipment` | Dr 1501 Fixed Asset **50000** / Cr 4401 50000; fixed-asset register row `FA-DON-248` with `category: equipment`, `purchaseDate` = donation date, status active |
| Inventory 2000 (qty 20) | Dr 1301 Inventory 2000 / Cr 4401 2000; `stock-movements` row with `qtyIn: 20` for the inventory item; inventory ledger consistent |
| Consumable | Dr 5601 in-kind expense (inventory variant writes stock movement; expense variant debits expense) |
| Donated service default `memo-only` | **no GL income and no expense** created for the memo-only branch |
| Donated service `income-and-expense` | balanced income + expense legs posted |
| Dr = Cr for whole batch | 52000 = 52000 |
| Missing valuation method / missing inventory item | rejected at create with actionable messages (see §4) |
| **Free-text `assetCategory` outside fixed-assets enum** | **cannot post — D2** |

### 3.4 Fund utilisation

| Assertion | Actual |
| --- | --- |
| Utilisation voucher numbering `JV-<FY>-<serial>` | `JV-2083-84-0001`, status `posted`, journal entry linked |
| Fund balance drop | contribution 1000 − utilisation 400 = **balance 600** |
| Utilisation ledger rows | `contribution-in 1000` + `utilisation-out 400` |
| Expense account 5601 | Dr 400 |
| Cash leg | Dr 1000 / Cr 400, net 600 |
| Dr = Cr | 1400 = 1400 |
| Fund reconciliation `GET /api/funds/reconciliation?tenant=` | `mismatched: 0` |
| Overdraw guard | utilisation 700 against balance 600 → HTTP 409 “Insufficient fund balance: available 600.00, requested 700.00” |

### 3.5 Membership

| Assertion | Actual |
| --- | --- |
| Fee-schedule resolve (`GET /api/membership-fee-schedules/resolve?category=&date=`) | returns schedule fee 1000 for annual category at payment date |
| Receipt numbering `MR-<FY>-<serial>` | `MR-2083-84-0001` (registration, BS 2083-84) and `MR-2084-85-0001` (renewal dated in the next FY, proving per-FY serial reset) |
| Registration validity | `validFrom = payment date`, `validTo = start + 12 months − 1 day` |
| Renewal extends validity | renewal starts day after previous `validTo`; distinct receipt number |
| Lifetime | `isLifetime: true`, `validTo: null`, **never deferred** even with `deferralPolicy: 'defer'` |
| Lifetime revenue recognition | registration 1000 + lifetime 5000 recognised in FY1 (6000), renewal 1000 in FY2; deferred account 2201 untouched in both years (0 credit) |
| Discount within schedule limit (10%) | net 900; Cr 4301 900; discount account handling balanced |
| Discount above limit without override | rejected: “Discount of 300.00 exceeds …”; authorised override accepted |
| Authorised fee override | accepted only with authorised role; unauthorised rejected |
| `deferralPolicy: 'defer'` + approver gate | Dr cash / **Cr 2201 deferred membership income** 1000; Cr 4301 900 (discount leg); Dr = Cr 1900 = 1900 |
| Post before approval | rejected 409 “This membership transaction must be approved before it can be posted” |
| Membership history | transaction + receipt + validity audit trail returned by `get_membership_history` |
| Reversal of posted renewal | receipt `void`, mirrored JE, member validity rolled back to the registration period |

### 3.6 Lifecycle / idempotency / closed periods

| Assertion | Actual |
| --- | --- |
| Duplicate `idempotencyKey` replay | rejected: “This submission was already recorded …”; exactly 1 document created |
| Duplicate posting | rejected: “Only draft documents can be posted.” |
| Void/reversal | mirrored JE (reversal 5000), `status: void`, GL nets to zero (5000/5000), fund ledger nets to zero, reversal ledger row written |
| Voided doc used again | post/void rejected; voided doc immutable |
| Unbalanced manual JE | rejected “Journal entry is not balanced” |
| Closed fiscal year | create → read-only error; post draft → “Cannot post a transaction to a closed fiscal year.”; void posted → closed-period error; posted document unchanged (still `posted`) |
| Approval workflow | post-before-approval rejected; approve action sets `approvalStatus: approved`; post succeeds and audit fields retained |
| Reject without reason | rejected “A rejection reason is required.” |
| Unconfigured account mapping | post rejected: “A journal entry can only use GL accounts that belong to its own company …” |

---

## 4. Negative / authorisation matrix

| # | Negative case | Result | Observed message |
| --- | --- | --- | --- |
| N1 | Duplicate donation idempotency key | REJECTED 400 | “This submission was already recorded …” |
| N2 | Duplicate posting | REJECTED 400 | “Only draft documents can be posted.” |
| N3 | Post / void a voided document | REJECTED 400 | “Only draft documents can be posted.” |
| N4 | Double void | REJECTED (reason required / already void) | — |
| N5 | Unbalanced manual journal | REJECTED 400 | “Journal entry is not balanced” |
| N6 | Utilisation above fund balance | REJECTED 409 | “Insufficient fund balance: available 600.00, requested 700.00” |
| N7 | Overlapping membership period | REJECTED 400 | “… overlaps an existing approved/posted transaction (TX #…)” |
| N8 | Duplicate membership idempotency key | REJECTED 400 | “… idempotency key … already exists (id …). Use that transaction instead …” |
| N9 | Missing active fee schedule | REJECTED 400 | “No active fee schedule for … An authorised fee override is required …” |
| N10 | Invalid BS date (`2083-13-45`) | REJECTED 400 | “expected a Bikram Sambat date in YYYY-MM-DD format with month 01-12 …” |
| N11 | Missing/impossible AD date | REJECTED 400 | “Payment date is required and must be a valid calendar date.” |
| N12 | Discount above `maxDiscountPct` without override | REJECTED 400 | “Discount of 300.00 exceeds …” |
| N13 | Membership post before approval | REJECTED 409 | “must be approved before it can be posted” |
| N14 | Donation post before approval (`donationApprovalEnabled`) | REJECTED 400 | “This donation must be approved before it can be posted” |
| N15 | Reject without reason | REJECTED 400 | “A rejection reason is required.” |
| N16 | Unauthorised approver/post/void (viewer role) | REJECTED (403-style denial) | permission denied through real session, no bypass |
| N17 | Cross-tenant approve/post (user of another company) | REJECTED | tenant scoping enforced |
| N18 | Posting before global freeze date / inactive FY | REJECTED | freeze/closed-period message |
| N19 | Date outside configured fiscal years | REJECTED 400 | “Date is outside all configured fiscal years.” |
| N20 | Missing account mappings | REJECTED 400 | own-company GL-account rule |
| N21 | In-kind missing valuation method | REJECTED 400 | actionable in-kind message |
| N22 | In-kind inventory without item | REJECTED 400 | “In-kind goods held as inventory must …” |

Permissions were exercised with real logins (`create_test_user` + `authenticate_test_user` sessions); no permission checks were bypassed and no direct DB writes were used to fabricate state.

---

## 5. Defects

### D1 — Receipt totals computed before the receipt hook (FIXED, verified)

- **Severity:** high (blocked all donation/membership receipt creation through the public API)
- **Symptom:** `POST /documents` for `donation-receipt` / `membership-receipt` returned `400 The following field is invalid: id` once `lines` were supplied.
- **Root cause:** totals were recomputed in the validation hook before the receipt hook had populated `id`/party relations; the hook ran against an incomplete document.
- **Status:** fixed in the implementation under test (`src/collections/Documents/index.ts`, recompute totals inside the receipt hook when `lines` are present). Verified live by the full suite (`run_mxf2wepy_1`) — every receipt scenario now posts.

### D2 — In-kind donation with a free-text `assetCategory` cannot be posted (OPEN)

- **Severity:** high (data-entry trap: a plausible category makes the whole post fail with an opaque message; no validation at create time)
- **Reproduction:**
  1. Create a posted-able in-kind fixed-asset donation with `donation.inKind.category = 'fixed-asset'`, `assetCategory: 'medical-equipment'` (free-text field on the receipt form).
  2. Post it: `POST /api/documents/<id>/post` → `HTTP 400 This field has an invalid selection.`
- **Root cause:** `donation.inKind.assetCategory` is free text in `donationPosting.ts` and is copied verbatim into `fixed-assets.category`, which is a constrained select (`vehicle | equipment | furniture | computer | building | land | other`). The transaction aborts opaquely in the fixed-asset create step.
- **Expected:** either validate/map the free-text label at receipt creation (e.g. to `other`) or reject with a field-level message naming the allowed categories.
- **Evidence:** `run_mxf2wepy_1`, tenant 821, check `INKIND:ARBITRARY-ASSET-CATEGORY-POSTS` (doc 250); the same donation posts successfully with `assetCategory: 'equipment'` (doc 248, fixed-asset `FA-DON-248`).
- **Status at hand-off:** OPEN, reported to the Lead. **Fixed after hand-off** (see §12): the free-text label is now normalised to the fixed-asset enum and the posting succeeds.

### D3 — Fund utilisation cash leg reads `settlementAccount`/`bankAccount` rather than `cashOrBank` (LOW, deviation only)

- **Observation:** `POST /api/funds/:id/utilize` accepts `cashOrBank` per the contract but the implementation resolves the cash leg from `settlementAccount` / `fund.bankAccount`. The toolkit sends both, and exercised utilisation vouchers posted correctly (JV-2083-84-0001), so no financial error was observed; behaviour should be confirmed against the contract.
- **Status at hand-off:** recorded as a low-severity contract deviation. **Fixed after hand-off** (see §12): `cashOrBank` is now accepted as an alias for the settlement account.

### D4 — Closed-year create returns HTTP 500 instead of 4xx (LOW)

- **Observation:** creating a document in a closed FY returned `HTTP 500 The fiscal year 2084-85 is closed — entries in this period are read-only`; post/void correctly return 400. Message was correct but status code was server-error class. **Fixed after hand-off** (see §12): the hook now throws a `ValidationError`, so create returns 400.

---

## 6. Temporary test-only policy mappings

QA is not product configuration. To exercise the policy branches before the production defaults are decided, the suite writes these mappings **only inside `withBillingSettings(...)`, only on throwaway `MCP-TEST` tenants**, and restores the pre-run snapshot in `finally`. Every mapping resolves a code in the QA tenant's own chart and asserts the account exists/active/same-company before asserting postings.

| Policy | Account code used | QA chart account |
| --- | --- | --- |
| `donationPolicy.unrestrictedIncomeAccount` | 4401 | Donation Income (income) |
| `donationPolicy.restrictedIncomeAccount` | 4401 | Donation Income (income) |
| `donationPolicy.deferredLiabilityAccount` | 2201 | Accrued Expenses (liability) |
| `donationPolicy.refundableAdvanceAccount` | 2001 | Accounts Payable (liability) |
| `donationPolicy.inKindAssetCostAccount` | 1501 | Fixed Asset (asset) |
| `donationPolicy.inKindExpenseAccount` | 5601 | Other Expenses (expense) |
| `membershipPolicy.deferredMembershipIncomeAccount` | 2201 | Accrued Expenses (liability) |
| `membershipPolicy.membershipFeeIncomeAccount` | 4301 | Membership Fee Income (income) |
| `membershipPolicy.membershipDiscountAccount` | 4201 | Other Income (income; test-only discount contra) |

Distinctness requirement: **deferred liability 2201 ≠ refundable advance 2001** (asserted each run, `POLICY:DEFERRED-AND-REFUNDABLE-DISTINCT`).

**Restore proof:** each scenario captures the billing-settings snapshot at start (`capturedAt` e.g. `2026-12-08T19:15:18.094Z` for `run_mxf2wepy_1`) and the finally-block calls `restore_billing_settings`; every scenario note in the report contains “Billing settings restored to the pre-run snapshot.” A read-only DB check after the suite confirmed the settings row is back to its pre-run state:

```
select ... from billing_settings;
 donation_policy_restricted_handling        | income
 membership_policy_deferral_policy          | recognise-immediately
 donation_policy_*_account_id               | NULL
 membership_policy_*_account_id             | NULL
 donation_policy_donation_approval_enabled  | false
 membership_policy_membership_approval_enabled | false
 donation_policy_allow_fund_overdraw        | false
```

The QA policy codes therefore never persisted into the shared settings row after the run (billing settings is a single global document in this build, which is why restore is mandatory and is asserted each run).

---

## 7. Decisions pending accountant / admin approval

These were **not** decided by QA and must not be inferred from the temporary test mappings above. Production defaults today are: all policy account fields `null`, `deferralPolicy: 'recognise-immediately'`, approval gates off.

1. **Real account codes** for restricted income, deferred liability, refundable advance, in-kind asset/expense, membership fee, membership deferred income and discount. (QA used 4401/2201/2001/1501/5601/4301/4201 on QA tenants only.)
2. **Which restricted-handling policy is the default** for general restricted gifts (`income` vs `deferred-liability` vs `refundable-advance`).
3. **Donated services**: default `memo-only` vs `income-and-expense` recognition.
4. **In-kind consumables**: stock-tracked (inventory) vs direct expense default.
5. **Membership deferral policy** for annual fees: recognise immediately vs defer; and whether lifetime fees may ever be deferred (contract says never — confirmed in tests).
6. **Discount policy**: `maxDiscountPct` by category, authorised override roles, and the discount contra account.
7. **Approval gates**: whether `donationApprovalEnabled` / `membershipApprovalEnabled` default on, and who are the approvers.
8. **Fund overdraw**: whether `allowFundOverdraw` may be enabled at all for restricted funds.

---

## 8. UI / Playwright e2e

Spec: `apps/billing/e2e-real/specs/donation-membership.spec.ts` (real browser, real login through `auth.setup.ts`, canonical origin `https://sysyah.local`). Run with:

```
pnpm --dir apps/billing qa:real e2e-real/specs/donation-membership.spec.ts
```

Status of the final full-spec run (same dev stack, real login through `auth.setup.ts`, workers 1): **5 of 5 tests passed** (`5 passed (5.7m)`).

| Journey | Status |
| --- | --- |
| Donation: dashboard → register → new receipt form (restriction branch, balanced preview) | PASS |
| Donation: in-kind branch — fixed-asset / inventory / service / consumable selectors | PASS |
| Donation: receipt detail + accounting preview surface | PASS |
| Membership: dashboard → member register → fee form → fee schedules → payments → member profile | PASS |
| Membership/Funds: fund register and fund ledger screens | PASS |

Notes:
- The membership journey mounts six module screens and takes ~3.2 min in this environment (it therefore sets a per-test timeout of 240 s; the file default of 120 s was too tight and caused earlier local failures that did **not** reproduce on the passing run).
- The parameterised member-profile step uses the first member returned by `GET /api/members?limit=1`; because the API query is company-unscoped it may return another company's member. The spec now accepts the route's explicit “Member not found” state instead of hanging when that happens. This is a UI/API ergonomics observation, not a validated defect.
- Selectors in the spec were corrected against the actual DOM (`fixed-asset`/`inventory`/`service`/`consumable` option values, `restricted` restriction value, “Fee configuration” heading), and the in-kind branch verified each conditional field set (useful life/category vs inventory item vs valuation method vs unit value).

Pages checked before writing the spec: all asserted routes exist in `apps/billing/src/App.tsx` and are module-gated (`/donations`, `/donations/new`, `/donations/:id`, `/donors`, `/funds`, `/funds/:id/ledger`, `/funds/:id/utilize`, `/reports/donations`, `/membership`, `/members/new`, `/members/register`, `/members/:id`, `/members/:id/renew`, `/members/:id/lifetime`, `/membership/new`, `/membership-types`, `/membership/categories`, `/membership/fee-schedules`, `/membership/transactions`, `/membership/receipts/:id`, `/reports/membership`, `/reports/membership-fee-collection`, `/reports/donation-summary`).

---

## 9. Toolkit-level changes made during validation (not product fixes)

- Added `tools/api-mcp/src/scenarios/donationMembership.ts` (10 scenarios) and registered them in `src/scenarios/index.ts`; added the `donation-membership` suite in `src/runner/suites.ts`.
- Extended `tools/api-mcp/src/tools/transactions.ts`: donation/membership fields on `create_document`, `void_document` response normalisation (`{documentId, document, reversal, reversedLines, fundEventsReversed}`).
- Fixed `tools/api-mcp/src/http/errors.ts` to surface nested Payload validation messages (`errors[0].data.errors[].message`, joined with “ — ”).
- Fixed `tools/api-mcp/src/http/client.ts` POST `{doc}` unwrapping heuristic so `void_document` keeps its `reversal` payload.
- Extended `tools/api-mcp/src/tools/billingSettings.ts` for policy-group snapshots/restores and relationship-id coercion.
- Repaired the legacy `non-profit-org` accounting scenario for the stricter receipt validation: donation receipt now has a donor party, and the membership receipt is produced by a real membership transaction (type + fee schedule + member + submit/approve/post). The scenario now passes (4 low-severity advisory differences in the independent classification checks remain, unchanged from before).
- `tools/api-mcp` unit tests: `pnpm test` → **170 passed, 2 skipped**.

No file under `src/` or `apps/billing/src/` was modified by QA during this validation (the only backend change in the tree, D1, was made by the implementer and verified).

---

## 10. Not run / unverifiable (time-boxed)

| Item | Reason |
| --- | --- |
| Full accounting suite regression (`pnpm cli run accounting`) | Only the `non-profit-org` scenario was executed (it is the one touching donations/membership). Enumerated, not run: other accounting scenarios are outside the donation/membership surface. |
| UI posting of a real receipt through the browser | The UI spec deliberately does not post money into a tenant's ledger; postings are covered at the API layer in disposable QA tenants. |
| PDF/print receipt rendering, email delivery, offline outbox replay for donation/membership receipts | No acceptance criteria in this phase and no deterministic fixture; recorded as unverified. |
| Production policy values | Pending client decisions (§7); QA used temporary test-only mappings. |

---

## 11. Reproduction commands

```bash
# API-MCP suite (fresh run-scoped MCP-TEST tenants, settings restored)
pnpm --dir tools/api-mcp cli run donation-membership

# Single scenario
pnpm --dir tools/api-mcp cli run donation-membership --scenario=membership-controls-negative

# Toolkit unit tests
pnpm --dir tools/api-mcp test

# Accounting regression scenario touched by the change
pnpm --dir tools/api-mcp cli run accounting --scenario=non-profit-org

# UI journeys (canonical origin)
pnpm --dir apps/billing qa:real e2e-real/specs/donation-membership.spec.ts
```

Reports: `tools/api-mcp/reports/run_mxf2wepy_1/report.md` (final suite) — JSON alongside for machine checks. Playwright artefacts: `.cache/pw-test-artifacts/`.

---

## 12. Post-hand-off fixes (Lead, after the QA report)

QA handed off with D2/D3/D4 open. All four reported defects (D1 already fixed during validation) were addressed by the implementer after hand-off; nothing QA validated was weakened. The final tree is committed as `e9993722` (code, tests, docs) with the knowledge graph refresh in `666a67eb`.

### 12.1 Fixes

| Defect | Fix | Files |
| --- | --- | --- |
| **D1** receipt totals | (during validation) receipt hook recomputes `netTotal`/`grossTotal` from `lines` before the amount check | `src/collections/Documents/index.ts` |
| **D2** in-kind `assetCategory` | new `normaliseAssetCategory()` maps free text onto the fixed-asset enum (`vehicle/equipment/furniture/computer/building/land/other`) using tolerant synonyms (`medical-equipment → equipment`, `laptop → computer`, …) and falls back to `other` instead of aborting the posting; unit-tested (26 tests pass) | `src/utilities/donationPosting.ts`, `src/utilities/donationPosting.test.ts` |
| **D3** fund utilisation `cashOrBank` | `POST /api/funds/:id/utilize` now accepts `cashOrBank` as an alias for `settlementAccount`, in addition to `fund.bankAccount` | `src/collections/Funds/index.ts` |
| **D4** closed-FY create 500 | the closed-fiscal-year hook throws Payload `ValidationError` (path `date`) instead of a generic `Error`, so create returns 400 with the same message as post/void | `src/collections/Documents/index.ts` |

### 12.2 Re-verification after the fixes

| Check | Result |
| --- | --- |
| `donation-membership` MCP suite, full re-run `run_mxf4akkd_1` | **10/10 scenarios · 104/104 checks · 0 failed · severity 0** (the previously failing `INKIND:ARBITRARY-ASSET-CATEGORY-POSTS` now passes under `donation-inkind-assets-inventory` 9/9) |
| Focused `donation-inkind-assets-inventory` re-run `run_mxf49f5a_1` | passed 9/9 (after fix) |
| Root unit tests for changed helpers | `donationPosting` 26/26, `membershipPolicy` 64/64, `fundLedger` 10/10, `bsYear` 5/5, posting-rules 6/6 — 111/111 targeted |
| `npx tsc --noEmit` (repo root) | exit 0 |
| Playwright `donation-membership.spec.ts` | 5/5 passed (QA final run, §8); no product code in the spec's paths changed by the post-hand-off fixes except the donation in-kind branch, which is covered by the MCP re-run above |

### 12.3 Residual, product-level observations (not fixed, deliberate)

- The member-profile UI step uses a company-unscoped `GET /api/members?limit=1` query; if it returns another company's member the page shows "Member not found". Recorded as a UI/API ergonomics observation (the API itself enforces tenant scoping on the returned rows' access, and the route handles the not-found state).
- The full `accounting` MCP suite beyond `non-profit-org` was not re-run (unchanged scope/risk decision from §10).
- Production policy values remain the pending decisions in §7 / [`POLICY_DECISIONS.md`](./POLICY_DECISIONS.md) — QA's temporary account mappings were never written to production tenants and the settings snapshot/restore was proven by a post-run DB read.

---

## 13. Follow-up round: policy application and full accounting regression (2026-12-09)

The client approved applying the recommended configuration while the environment is still test data. Scope: confirm the recommended behavioural defaults, attempt the account mappings, fix the two residual code observations and run the wider accounting suite as a regression.

### 13.1 Configuration

- Behavioural defaults re-confirmed via `GET /api/globals/billing-settings` (tenant header 761): `restrictedHandling=income`, `donatedServicesPolicy=memo-only`, `inKindAssetPolicy=capitalise`, `inKindConsumablePolicy=expense`, both approval gates off, `deferralPolicy=recognise-immediately`, `prorateRefunds=false`, `allowFundOverdraw=false`. These match `POLICY_DECISIONS.md` §1 and are now recorded as applied.
- Dedicated GL accounts were added to tenant 761 (`1500`, `2505`, `5808`) and a smoke posting was made to prove the mappings: unrestricted donation → `Dr 1010 / Cr 5808`, restricted donation → `Dr 1010 / Cr 5804`, in-kind fixed asset → `Dr 1500 / Cr 5808` **plus** a fixed-asset register row (`medical-equipment` normalised to `equipment`), membership fee → `Dr 1010 / Cr 5801`.
- The account mappings had to be reverted to `null`: `billing-settings` is a singleton global, so pointing it at tenant 761's accounts made every other company's posting fail the "GL accounts belong to their own company" rule (reproduced on the `non-profit-org` scenario). See `POLICY_DECISIONS.md` §1.1. Behavioural flags were kept; account references are `null` again.
- This is a genuine product constraint, not a test artefact: multi-company deployments need per-company policy settings (or a single accounting company for these receipts).

### 13.2 Code changes in this round

| Change | Files |
| --- | --- |
| Void/reversal journal entries now set `referenceDoc`, so the audit trail is followable from the journal entry alone (previously only `documents.voidedItems[].reversalEntryId`) | `src/collections/Documents/index.ts` |
| Playwright member-profile lookup scoped to the signed-in company (`where[tenant][equals]`), removing the "first member may belong to another tenant" ambiguity | `apps/billing/e2e-real/specs/donation-membership.spec.ts` |

### 13.3 Re-verification

| Check | Result |
| --- | --- |
| `donation-membership` MCP suite after the round's changes — `run_mxfm8ka8_1` | **10/10 scenarios · 104/104 checks · 0 severity** |
| Full accounting suite, first attempt with tenant-761 mappings — `run_mxfly2f8_1` | 3/5 scenarios; `non-profit-org` failed with the cross-company account rejection above (proves the constraint, see §13.1) |
| Full accounting suite after reverting the mappings — `run_mxfm3fjq_1` | **4/5 scenarios** (391 checks, 373 passed); `non-profit-org` passed again. Remaining failure is `sales-and-payment`: `MULTITAX-POSTING` (critical) plus known `INDEPENDENT-*` heuristic classification checks. These are pre-existing and outside the donation/membership surface (multi-tax `taxLines` voucher posting; no code path in this module touches tax lines — earlier accounting runs `run_mxanyzzr_1`/`run_mxanksxs_1` already carried 4 `INDEPENDENT-*` low failures per scenario). Flagged for separate triage, not caused by this module. |
| Root Jest | unchanged baseline (30 failed suites / 116 failed tests, pre-existing ESM transform issue) |
| `npx tsc --noEmit` | exit 0 |

The `sales-and-payment` `MULTITAX-POSTING` check needs its own ticket, but it is a harness problem rather than a posting problem: a direct REST posting of a multi-tax `sales-invoice` (`taxLines: [{name: VAT13, rate: 13, nature: additive, taxType}]`) succeeded on the same build and wrote a balanced journal entry (tenant 761, `SI-2083-84-0001` → JE `1667`). The scenario's `post_document` tool path returns no `journalEntry` for the freshly-seeded test company even though the posting itself works, so the check is failing in the toolkit's response handling / tax-type lookup, not in `buildPostingLines`. Nothing in the donation/membership change set modifies tax computation or `taxLines`. Triage belongs to the toolkit/accounting workstream; the migration `20261213_120000_documents_tax_lines_tax_type` is applied (`documents_tax_lines.tax_type_id` exists).

## 14. Central-company-only enforcement (user decision, 2026-12-09)

**User decision:** *"Central Company only. Keep the current architecture simple and proceed with multi-company go-live."* No per-company policy settings model. Donation and membership receipts are therefore posted only in the central company's books (761 / `SYASYAJ`); the multi-company deployment proceeds with every branch company using the central posting company for these receipts.

### 14.1 What was implemented

| Area | Change | File |
| --- | --- | --- |
| Receipt write guard | `assertCentralCompanyReceipt()` rejects `donation-receipt` / `membership-receipt` creation in a non-central tenant with an actionable message (Payload-free error class → `ValidationError({ path: 'tenant' })`), so the API returns 400 and the SPA shows the reason instead of a generic field error | `src/utilities/tenantIntegrity.ts`, `src/collections/Documents/index.ts` |
| Policy-account guard | `BillingSettings.beforeChange` rejects any mapped donation/membership policy account that does not belong to a **central** tenant | `src/globals/BillingSettings.ts`, `src/utilities/tenantIntegrity.ts` |
| Policy mappings | Production mappings applied to the singleton settings (all central-company accounts): unrestricted 5808, restricted 5804, deferred 2505, refundable advance 2100, in-kind asset 1500, in-kind expense 8909, membership income 5801, deferred membership 2505, discount unset. Table in `POLICY_DECISIONS.md` §1.1 | `/api/globals/billing-settings` |
| UI note | Settings → Donation & Membership states that receipts post in the central company only; new `settings.centralCompanyOnlyHint` key in English and Nepali | `apps/billing/src/pages/Settings.tsx`, `apps/billing/src/lib/i18n/{en,ne}.ts` |
| API error surfacing | The SPA now prefers Payload's nested `errors[0].data.errors[0].message` (hook-thrown `ValidationError`) over the generic "The following field is invalid" wrapper, so users see the actionable message. Applies to all validation messages, including the closed-fiscal-year rejection | `apps/billing/src/lib/api.ts` |
| QA testkit isolation | `withBillingSettings` clears every account-valued policy field before pointing the singleton settings at a throwaway central test organisation (scenario mappings merged on top) and restores the snapshot afterwards, so the production mappings no longer leak into test companies | `tools/api-mcp/src/scenarios/helpers.ts`, `tools/api-mcp/src/tools/billingSettings.ts` (policy account fields now accept `null` to clear) |
| Company list pagination | The picker and company service previously fetched a single 100/200-row page; with test organisations accumulating, the real central company fell off the page and the Playwright auth setup could not find it. Both now paginate through all pages | `apps/billing/src/lib/tenant.tsx`, `apps/billing/src/features/company/services/companyService.ts` |

### 14.2 Evidence

| Check | Result |
| --- | --- |
| Unit tests `src/utilities/tenantIntegrity.test.ts` (`npx jest`) | **10/10 passed** — central accepted, illaka rejected with the central-company message, missing tenant rejected, plus the pre-existing account-integrity cases |
| Live API guard — `POST /api/documents` with `tenant: 762` (`SYAS-01`), `docType: donation-receipt` | **HTTP 400**, `errors[0].data.errors[0].message` = *"Donation receipts are recorded in the central company's books only. Company SYAS-01 is a branch (illaka) — switch to the central company before recording this receipt."* (path `tenant`) |
| Live API — same request with `tenant: 761` | Reaches the receipt validation (rejected only for the deliberately missing donor), i.e. central-company creation is **not** blocked by the guard |
| `donation-membership` MCP suite with the guard and the applied mappings — `run_mxfnkw39_1` | **10/10 scenarios · 104/104 checks · 0 severity** |
| Full accounting suite with the guard and the applied mappings — `run_mxfnv7tg_1` | **4/5 scenarios**, 391 checks / 373 passed; `non-profit-org` passed with the central mappings active. Only failure is the pre-existing `sales-and-payment` → `MULTITAX-POSTING` harness issue documented in §13.3; `INDEPENDENT-*` heuristic checks remain low/noise as before |
| Billing unit tests (`pnpm vitest run`) | 135 files / 1270 tests passed (before the pagination change; pagination re-verified by typecheck + e2e) |
| `npx tsc --noEmit` (root) and billing `tsc --noEmit` | exit 0 |
| Playwright `e2e-real/specs/donation-membership.spec.ts` | **5/5 passed** (auth setup + 4 journeys) after the company-list pagination fix — see §14.3 |

### 14.3 Playwright status

The spec initially could not reach the app: the auth setup walks the company chooser looking for the central company, and the chooser's single-page tenant fetch (100 rows) no longer included it because ~200 `MCP-TEST` organisations now exist in this shared environment. This is test-data pollution, not a product regression — the chooser and the company service were fixed to paginate through every page. Final run: **5/5 passed** (`auth` + donation register/receipt form/in-kind selectors, membership register/fee form/fee schedules/payments, funds register/fund ledger). Cleaning up the accumulated `MCP-TEST` organisations remains a separate test-hygiene task (the API-MCP toolkit's `cleanup execute` tool exists but is intentionally per-tenant and capped, so bulk deletion was not attempted here).
