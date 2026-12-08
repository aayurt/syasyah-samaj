# Donation & Membership — Implementation Contract (v1)

Binding contract for parallel implementation. **Lead owns** `src/collections/Documents/index.ts`,
`src/globals/BillingSettings.ts`, `src/payload.config.ts`, `src/migrations/*`, and the shared
utilities listed below. Teammates own only their assigned directories.

## Write-scope map (single-writer rule)

| Owner | Scope |
|---|---|
| Lead | `src/collections/Documents/`, `src/globals/BillingSettings.ts`, `src/payload.config.ts`, `src/migrations/`, `src/utilities/fundLedger.ts`, `src/utilities/donationPosting.ts`, `src/utilities/membershipPolicy.ts`, `src/payload-types.ts`, `docs/donation-membership/` |
| backend-funds-donors | `src/collections/Funds/`, `src/collections/FundLedgerEntries/`, `src/collections/Parties/` |
| backend-membership | `src/collections/MembershipTypes/`, `src/collections/MembershipFeeSchedules/`, `src/collections/MembershipTransactions/`, `src/collections/Members/` |
| frontend | `apps/billing/src/` (all new pages, `App.tsx`, `lib/navigation.tsx`, i18n dictionaries) |
| qa-validation | `tools/api-mcp/`, `apps/billing/e2e-real/`, `docs/donation-membership/VALIDATION_*.md` |

`src/payload-types.ts` is generated — teammates must **not** edit it; Lead regenerates.

## Naming conventions (must match exactly)

- Collection slugs: `funds`, `fund-ledger-entries`, `membership-fee-schedules`,
  `membership-transactions`.
- Everyone uses `tenant` relationship to `tenants` (required) + `assignTenant` +
  `scopedRead/Create/Update/Delete` from `@/access/tenantScoped`, and
  `assertCompanyAccess(req.payload, req, { module, resource, action })` in
  `beforeValidate` exactly like `Members`.
- Money: `number` fields, 2dp; use `round2`/`toNum` from `@/utilities/journalValidation`.
- Approver/actor fields are `text` (email) + `userRole` text, matching `audit-logs`.
- All date fields: AD `date` type; BS mirrors stored as `text` `YYYY-MM-DD`.

## Model contract

### `funds`
```
name*            text            // human label
code*            text            // unique per tenant, e.g. FUND-EDU
restriction*     select          // unrestricted | restricted | project | program | purpose | endowment
purpose          textarea
projectRef       text            // project / program identifier (free text, report grouping)
programRef       text
donor            rel parties    // optional donor restriction
incomeAccount    rel gl-accounts // optional fund-specific income mapping
liabilityAccount rel gl-accounts // optional deferred/refundable-advance mapping
utilizationAccount rel gl-accounts // optional expense mapping for utilisation
releaseAccount   rel gl-accounts // optional mapping for restriction release
status*          select          // active | closed   (default active)
notes            textarea
tenant*          rel tenants
```
Endpoints (on `funds`):
- `GET /api/funds` (standard list, access-scoped)
- `GET /api/funds/:id/balance` → `{ fund, contributed, utilised, released, balance, asOf }`
- `GET /api/funds/:id/ledger?from&to&fiscalYear` → `{ rows[], totals }`
- `POST /api/funds/:id/utilize` body `{ amount, date, dateBs?, expenseAccount, cashOrBank, narration, documentId? }`
  → creates a `journal-voucher` document with explicit `journalLines` (Dr expenseAccount /
  Cr cashOrBank), posts it through `postDocument`, then appends a `utilisation` fund-ledger
  event. Reject when `balance` would go negative (utilisation exceeds permitted balance).
- `GET /api/funds/reconciliation?tenant` → per fund: ledger balance vs mapped GL account balance.

### `fund-ledger-entries` (append-only)
```
fund*            rel funds
tenant*          rel tenants
date*            date
dateBs           text
fiscalYear       rel fiscal-years
document         rel documents
journalEntry     rel journal-entries
membershipTransaction rel membership-transactions
type*            select   // contribution | utilisation | release | adjustment | reversal
direction*       select   // in | out
amount*          number   // > 0, 2dp
narration        text
source           select   // donation | membership | manual | release
postedBy         text
```
Access: `read` scoped; `create/update/delete` = `false` for HTTP (only local API from the
posting engine / fund endpoint with `overrideAccess`). No aggregate balance column anywhere.

### `membership-fee-schedules`
```
category*        rel membership-types
effectiveFrom*   date
effectiveTo      date
fee*             number
currency         text default NPR
durationMonths*  number
allowDiscount    checkbox
maxDiscountPct   number
allowOverride    checkbox
overrideRequiresRole select[] // e.g. ['admin','central-treasurer']
approvalThreshold number
tenant           rel tenants   // null = org-wide default
status*          select active | superseded
notes            textarea
```
Endpoint: `GET /api/membership-fee-schedules/resolve?category=&date=` → the schedule
effective on that date (org-wide fallback when no tenant-specific row).

### `membership-transactions`
```
member*          rel members
memberCode       text (snapshot)
category*        rel membership-types
feeType*         select // new-registration | renewal | lifetime | other
paymentDate*     date
paymentDateBs    text
fiscalYear       rel fiscal-years
validFrom*       date
validTo          date              // null for lifetime
isLifetime       checkbox
grossFee*        number
discount         number
discountReason   text
overrideApplied  checkbox
overrideAuthorisedBy text
netAmount*       number
paymentMethod*   select // cash | bank | cheque | mobile-wallet | other
cashOrBank       rel gl-accounts
referenceNo      text
receiptNumber    text             // mirrors document number after posting
document         rel documents
status*          select // draft | submitted | approved | posted | rejected | reversed | cancelled
approvedBy       text
approvedAt       date
tenant*          rel tenants
narration        text
idempotencyKey   text  (unique index)
```
Endpoints:
- `POST /api/membership-transactions/:id/submit`, `/:id/approve`, `/:id/post`,
  `/:id/reject`, `/:id/reverse`
- `GET /api/members/:id/membership-history`
- `GET /api/members/expiring?days=`
- `POST /api/members/:id/renew` (creates a transaction, not a raw SQL receipt)
- Overlap rule: a new non-lifetime transaction must not overlap an existing
  `approved|posted` period for the same member.

### Extensions
`parties` (donor master): `donorCode` text (unique per tenant, auto `DON-0001`),
`donorType` select individual | organization, `contactPerson` text, `country` text
(default Nepal), `registrationNo` text, `donorStatus` select active | inactive | deceased,
`donorNotes` textarea. Keep existing `donor` checkbox and `taxId` (PAN).

`membership-types` (extend): `code` text, `category` select (general|annual|institutional|
patron|honorary|lifetime|student|other), `durationMonths` number, `isLifetime` checkbox,
`orgWide` checkbox, `validityRule` select (fixed-months | calendar-year | lifetime).

`members` (extend): `memberCode` text, `joinDateBs` text, `membershipCategory` rel
membership-types (keep `membershipType`), `membershipStatus` select (active|expired|
suspended|inactive|lifetime), `validFrom`, `validTo`, `address`, `country`.

`documents` (Lead): donation group `donation` {`type` monetary|in-kind, `category`
individual|corporate|community|government|other, `fund` rel funds, `restriction` select,
`projectRef`, `programRef`, `purpose`, `paymentMethod` cash|bank|cheque|mobile-wallet|other,
`referenceNo`, `inKind` group {`category` fixed-asset|inventory|consumable|service|other,
`item` rel items, `description`, `qty`, `unit`, `unitValuation`, `totalValuation`,
`valuationMethod`, `evidence` rel media, `warehouse`, `assetCategory`, `usefulLifeYears`,
`residualValue`}}, `membershipTransaction` rel, `approval` group {`approvalStatus`
draft|submitted|approved|rejected, `submittedBy`, `submittedAt`, `approvedBy`, `approvedAt`,
`rejectionReason`}, `idempotencyKey` (unique per tenant+docType), `reversalOf` rel documents.

## Status lifecycle (documents)

`approval.status` (new) drives `draft → submitted → approved|rejected`; existing
`documents.status` stays `draft → posted → void` (void is the reversal state).
`postDocument` gains an approval gate: posts only when
`approvalStatus === 'approved'` **or** approval is disabled by policy
(`billing_settings.donationApprovalEnabled` / `membershipApprovalEnabled`, default false
to preserve existing behaviour).
Idempotency: creating a donation/membership document with an `idempotencyKey` already used
in the same tenant+docType returns the existing posted document instead of posting twice.

## Accounting policy (configurable, no hard-coded treatment)

`billing_settings` new group `donationPolicy`:
- `unrestrictedIncomeAccount` rel gl-accounts (defaults to `donationAccount`)
- `restrictedHandling` select `income | deferred-liability | refundable-advance` (default `income`)
- `restrictedIncomeAccount` rel gl-accounts (fund income when `income`)
- `deferredLiabilityAccount` rel gl-accounts
- `inKindAssetPolicy` select `capitalise | expense` (default `capitalise`)
- `inKindConsumablePolicy` select `inventory | expense` (default `expense`)
- `donatedServicesPolicy` select `memo-only | income-and-expense` (default `memo-only`)
- `assetCostAccount`, `assetDepreciationAccount` (fallback to existing fixed-asset settings)
- `donationApprovalEnabled` checkbox, `donationApprovalThreshold` number

`billing_settings` new group `membershipPolicy`:
- `membershipDeferralPolicy` select `recognise-immediately | defer` (default `recognise-immediately`)
- `deferredMembershipIncomeAccount` rel gl-accounts
- `membershipFeeIncomeAccount` rel gl-accounts (defaults to `membershipFeeAccount`)
- `renewalGraceDays` number
- `discountRequiresApproval` checkbox, `discountApprovalThreshold` number
- `membershipApprovalEnabled` checkbox

Posting legs (implemented in Lead-owned `donationPosting.ts` / `membershipPolicy.ts`):
- **Monetary unrestricted donation**: Dr cash/bank, Cr donation income.
- **Monetary restricted donation**: per `restrictedHandling`:
  income → Cr fund income account (or settings default); deferred-liability →
  Cr deferred liability account; refundable-advance → Cr refundable advance account.
  In all three cases a **fund-ledger contribution event** is recorded.
- **In-kind fixed asset**: Dr asset cost account, Cr in-kind contribution income (or
  deferred per restriction); fixed-asset register record linked to the document.
- **In-kind inventory**: Dr inventory, Cr in-kind contribution income; stock movement IN
  through the existing stock engine (linked to document).
- **In-kind consumable**: policy `inventory` → inventory/stock, else Dr expense directly.
- **In-kind service**: policy `memo-only` → no GL lines, record only (valuation evidence
  required); `income-and-expense` → Dr expense, Cr in-kind income.
- **Membership fee**: recognise-immediately → Dr cash/bank, Cr membership fee income;
  defer → Dr cash/bank, Cr deferred membership income (and no income until validity
  satisfied / period end — release journal later).
- Discounts reduce gross (never alter historical receipts).

Fund ledger entries are appended **inside** `postDocument`'s transaction, after the journal
entry is created, so a failed posting leaves no orphan ledger event.

## API validation checklist (QA teammate)

See brief: every scenario listed in Phase 5 must be covered in `tools/api-mcp` scenarios.
Reports must reconcile fund ledgers against GL; `qa-validation` owns the evidence report.

## Non-negotiables

1. No posting outside `postDocument()`.
2. No mutable balance aggregates: fund balances derived from `fund-ledger-entries`, report
   totals derived from **posted** documents/journal entries.
3. Reversal = `void`/reverse path only; posted rows are immutable.
4. Every business rule enforced server-side, independent of the UI.
5. New columns/tables must ship with an idempotent, reversible SQL migration.
