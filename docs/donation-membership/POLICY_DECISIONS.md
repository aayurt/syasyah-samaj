# Donation & Membership — Policy Decisions Requiring Approval

**Status:** drafted by the engineering hand-off. Nothing in this file is a substitute for an accountant/treasurer decision. The code ships with conservative defaults; the tables below record what is configurable and what is currently unset.

## 1. Production configuration state (tenant 761, `billing_settings`)

| Setting | Current value | Effect |
| --- | --- | --- |
| `donationPolicy.restrictedHandling` | `income` | Restricted donations are credited to income (tagged to their fund). They are **not** automatically treated as liabilities. |
| `donationPolicy.donatedServicesPolicy` | `memo-only` | Donated services are recorded in the donation register with **no GL entry**. |
| `donationPolicy.inKindAssetPolicy` | `capitalise` | Donated assets are capitalised into the fixed-asset register (`FA-DON-<serial>`). |
| `donationPolicy.inKindConsumablePolicy` | `expense` | Donated consumables are expensed; switch to `inventory` to hold them as stock. |
| `donationPolicy.donationApprovalEnabled` | `false` | Draft donations can be posted directly (submit → approve gate off). |
| `membershipPolicy.deferralPolicy` | `recognise-immediately` | Membership fees are recognised as income on receipt; lifetime fees are always recognised immediately. |
| `membershipPolicy.membershipApprovalEnabled` | `false` | Membership receipts post without an approve step. |
| `donationPolicy.allowFundOverdraw` | `false` | Fund utilisation beyond the derived fund balance is rejected. |
| `donationPolicy.*Account` | mapped to central company accounts | See §1.1 mapping table. Restriction/in-kind legs use these explicitly; nothing falls back to another company's chart. |
| `membershipPolicy.membershipFeeIncomeAccount` | `5801 Membership Fee Income` | Explicit non-profit income mapping (legacy `14017` accounting fallback remains only for unmapped installs). |
| `membershipPolicy.deferredMembershipIncomeAccount` | `2505 Deferred Income` | Required only when `deferralPolicy` is switched to deferral. |
| `membershipPolicy.membershipDiscountAccount` | **unset** | Required only for discount posting; left unset intentionally. |

The behavioural flags in this table were confirmed through the API again on **2026-12-09**; they are the recommended conservative defaults and need no further engineering change. The policy **account** references remain `null` — see §1.1 for why they must stay unset until the settings model or the deployment topology is chosen.

### 1.1 Final topology decision: central company only (2026-12-09)

The original constraint — validated by experiment — is that `billing-settings` is a **singleton global** (one row, no `tenant` column) while GL accounts are **company-scoped**. Pointing the policy accounts at tenant 761's accounts made the `non-profit-org` accounting scenario fail on a test organisation with

```
POST /documents/317/post → HTTP 400: A journal entry can only use GL accounts that belong to its own company.
5808 — Donation Income (#18425) belongs to company 761.
```

**Decision (user, 2026-12-09): central company only.** Donation and membership receipts are recorded only in the central company's books; no per-company policy settings model is introduced; multi-company go-live proceeds with the single central posting company (761 / `SYASYAJ`). Engineering implemented the decision as follows:

1. **Write-time guard.** Creating a `donation-receipt` or `membership-receipt` under a branch (illaka) company is rejected with HTTP 400 and an actionable message on `tenant`: *"Donation receipts are recorded in the central company's books only. Company SYAS-01 is a branch (illaka) — switch to the central company before recording this receipt."* Implemented by `assertCentralCompanyReceipt` in `src/utilities/tenantIntegrity.ts` and a create-only `beforeValidate` hook in `src/collections/Documents/index.ts` (Payload-free error class, converted to `ValidationError` in the hook so root Jest keeps working).
2. **Configuration guard.** `BillingSettings.beforeChange` validates that every mapped policy account belongs to a **central** tenant; a branch account is rejected with a `ValidationError` naming the field. This keeps the global (company-agnostic) settings model safe.
3. **UI note.** Settings → Donation & Membership shows a persistent note that these receipts post in the central company only (i18n in `en`/`ne`).
4. **QA compatibility.** `withBillingSettings` in `tools/api-mcp/src/scenarios/helpers.ts` clears every account-valued policy field before pointing the global settings at a throwaway central test organisation (scenario-supplied mappings are merged on top), and snapshots restore the previous values afterwards. This is why the production mappings below no longer break the accounting suite.

Policy account mappings now applied to the singleton settings (all central-company accounts):

| Field | Account |
| --- | --- |
| `donationPolicy.unrestrictedIncomeAccount` | `5808 Donation Income` (#18425) |
| `donationPolicy.restrictedIncomeAccount` | `5804 Support Received for Various Activities` (#15849) |
| `donationPolicy.deferredLiabilityAccount` | `2505 Deferred Income` (#18424) |
| `donationPolicy.refundableAdvanceAccount` | `2100 Accounts Payable` (#13984) |
| `donationPolicy.inKindAssetCostAccount` | `1500 Donated Fixed Assets at Cost` (#18423) |
| `donationPolicy.inKindExpenseAccount` | `8909 Other Expenses` (#15863) |
| `membershipPolicy.membershipFeeIncomeAccount` | `5801 Membership Fee Income` (#15846) |
| `membershipPolicy.deferredMembershipIncomeAccount` | `2505 Deferred Income` (#18424) |
| `membershipPolicy.membershipDiscountAccount` | unset (discount posting needs an accountant decision) |

Test artefacts from the earlier exercise (all in tenant 761, flagged as test data): GL accounts `1500`, `2505`, `5808`, and document numbers `DON-2083-84-0007/0008/0009`, `MR-2083-84-0004`. They have no effect on other companies' postings.

## 2. Decisions recorded and remaining tuning

**Recorded (2026-12-09):** the recommended conservative defaults in §1 were approved as production defaults, and the topology decision is central-company-only (§1.1). The items below are now tuning decisions an accountant can change through Settings → Donation & Membership (no code change); they no longer block go-live.

1. **Restricted donation treatment.** Current `income` (simplest, fund-tagged); `deferred-liability` / `refundable-advance` remain available. If switching, nominate the liability GL account(s). *Do not* assume every restricted donation is a liability — the fund restriction and the revenue-recognition choice are independent.
2. **In-kind asset policy.** Keep capitalisation (recommended for equipment/property above the capitalisation threshold) or expense immediately; nominate the asset-at-cost and/or expense accounts.
3. **In-kind consumable policy.** Inventory (stock) vs expense on receipt.
4. **Donated services.** Keep memo-only (register only) or recognise income + equal expense. Recognition requires the expense account (`inKindExpenseAccount`) and a clear fair-value basis.
5. **Membership fee recognition.** Recognise immediately vs defer over the membership period; if deferred, nominate the deferred-income liability account. Lifetime fees are always immediate regardless.
6. **Membership discounts.** Nominate the discount account (defaults to a contra-income treatment if configured), and confirm the authorised-discount role.
7. **Approval gates.** Whether donation/membership posting requires submit → approve (both default `false`). Enabling them changes the UI workflow but not posting maths.
8. **Fund overdraw.** Whether `allowFundOverdraw` may ever be enabled; the default rejects overspending a restricted fund.

## 3. What is already enforced regardless of the decisions above

- Every posted voucher is produced by `postDocument()`; Dr = Cr is checked to ±0.005 and posting is idempotent.
- Posted rows and posted receipts are immutable; corrections go through `/reverse` (or `/void`), which writes a reversing journal entry and a reversal fund-ledger movement inside one DB transaction.
- Fund balances are derived from the append-only `fund_ledger_entries` table, never stored as mutable aggregates.
- A fiscal period must be open and must belong to the central organisation (`C00`/SYASYAJ) calendar (BS year from the BS label, AD/BS conversion via the existing utilities).
- Journal lines cannot use GL accounts belonging to another company.
- Membership validity windows cannot overlap for the same member; the fee charged must match the effective fee schedule unless an authorised override is recorded.
- The frontend never writes GL entries; it only calls approve/post/reverse endpoints.

## 4. Temporary test-only mappings used by QA

QA scenarios verify the deferred/refundable/in-kind legs against throwaway `MCP-TEST` tenants with temporary policy values set inside a snapshot/restore helper (`withBillingSettings`). Those values are test fixtures only and are not written to production tenants. Since the central-only decision the helper also **clears all account-valued policy fields** before repointing the settings at the throwaway organisation (so production central mappings cannot leak into a test company), then restores the snapshot. See `docs/donation-membership/VALIDATION_REPORT.md` for the exact runs and assertions.
