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
| `donationPolicy.*Account` | **unset** | Falls back to legacy mapping (`Donation account` 14022 / fixed-asset cost / inventory). |
| `membershipPolicy.membershipFeeIncomeAccount` | unset | Falls back to `Membership Fees` 14017. |
| `membershipPolicy.deferredMembershipIncomeAccount`, `membershipDiscountAccount` | **unset** | Required only for deferred recognition / discount posting. |

Production values were read through the API on 2026-12-08; `donationPolicy` accounts for restricted/deferred/refundable/in-kind, and the membership deferral/discount accounts, are still `null`.

## 2. Decisions needed

1. **Restricted donation treatment.** Keep `income` (simplest, fund-tagged) or switch to `deferred-liability` / `refundable-advance`. If switching, nominate the liability GL account(s). *Do not* assume every restricted donation is a liability — the fund restriction and the revenue-recognition choice are independent.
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

QA scenarios verify the deferred/refundable/in-kind legs against throwaway `MCP-TEST` tenants with temporary policy values set inside a snapshot/restore helper (`withBillingSettings`). Those values are test fixtures only and are not written to production tenants. See `docs/donation-membership/VALIDATION_REPORT.md` for the exact list and the restore assertion.
