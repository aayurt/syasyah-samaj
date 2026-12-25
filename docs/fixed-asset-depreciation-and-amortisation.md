# Fixed Asset Depreciation, Intangible Amortisation and Goodwill

Status: implemented (financial + Nepal tax book), phased UI rollout in progress.
Owner: Accounting platform (`src/lib/depreciation.ts`, `src/collections/DepreciationRuns`, `src/collections/FixedAssets`, `apps/billing/src/pages/FixedAssets.tsx`).

## 1. Scope and guarantees

The module can register tangible fixed assets, intangibles and goodwill, calculate
depreciation/amortisation under a **company-selected reporting framework**, review and
approve a schedule, post balanced journal entries through the existing journal-entry
service, reverse a posted run, and reconcile the financial reporting book against a
separate Nepal income-tax depreciation book.

Hard invariants enforced in code:

- Every financial-book calculation is derived from a **company-scoped accounting policy**
  (`tenants.configuration.accountingPolicy`, exposed through
  `GET/PATCH /api/company-configuration`). No per-company rates, methods or standards are
  hardcoded in the UI.
- Framework treatment is versioned (`framework`, `frameworkVersion`). Goodwill treatment is
  **derived** from the framework; an override is explicit, reasoned and audited.
- Financial reporting depreciation is never mixed with tax depreciation. Tax rows are
  stored on the asset with `book: 'tax'` and never post to the General Ledger.
- Posted history is preserved: runs move `draft → approved → posted → void`. A posted run
  is never edited; it is reversed through mirror journal entries.
- Posting is double-entry and decimal-safe: amounts are rounded to 2dp (`round2`), journal
  lines are validated by the existing journal service (`validateJournalLines`,
  tenant/account integrity, fiscal year, period lock), and a run's journal total must equal
  the run total.
- Every write is company-scoped (`scopedCreate/read/update/delete`) and permission-checked
  with the existing `fixed-assets` resource (`view/create/edit/approve/post/reverse/export`).
- Database changes are additive and shipped as a Payload migration; no existing accounting
  table is rewritten or dropped.

## 2. Accounting policy (company scope)

Stored at `tenants.configuration.accountingPolicy` and validated by
`src/lib/accountingFrameworks.ts`:

```ts
{
  framework: 'full-nfrs-2024' | 'nfrs-smes' | 'nas-npo' | 'other-gaap'
  frameworkVersion: string
  defaultMethod: 'straight-line' | 'declining-balance' | 'double-declining-balance'
                | 'units-of-production' | 'none'
  defaultFrequency: 'monthly' | 'quarterly' | 'annual'
  defaultConvention: 'full-month' | 'next-month' | 'full-year' | 'actual-days'
  defaultUsefulLifeYears: number
  defaultResidualPercent: number
  goodwillTreatment: 'amortise' | 'impairment-only'
  goodwillUsefulLifeYears: number
  goodwillTreatmentOverride: boolean
  goodwillOverrideReason?: string | null
  taxDepreciation: {
    enabled: boolean
    method: 'declining-balance' | 'straight-line'
    classes: { code, name, ratePercent, basis }[]
  }
}
```

Resolution order for an asset: **asset override → asset category → company policy →
legacy Billing Settings account fallback**. Only GL accounts fall back to Billing Settings;
rates/methods never do.

Framework defaults come from the shared registry (`ACCOUNTING_FRAMEWORKS`) and are exposed
to both the Payload backend and the Vite SPA. Which framework is selected is a company
decision made in Settings (and offered, non-blockingly, by the setup wizard).

### Goodwill by framework

| Framework | Default treatment | Amortisation | Impairment test |
| --- | --- | --- | --- |
| Full NFRS 2024 | impairment-only | not permitted | annual / on indicators |
| NFRS for SMEs | amortise | useful life, 10-year fallback/max | on indicators |
| NAS for NPOs | rarely recognised; if recognised, impairment-only | not permitted by default | annual / on indicators |
| Other GAAP (configurable) | company choice | company choice | company choice |

`deriveGoodwillTreatment()` applies the framework rule. An override is rejected unless the
framework permits it, and a reason is mandatory. The effective treatment is shown in the
UI banner and stored on every preview response.

## 3. Calculation engine (`src/lib/depreciation.ts`)

Pure TypeScript, no Payload imports, fully unit-tested (see
`src/lib/depreciation.test.ts`). It has no database or HTTP dependency so it can be reused
by reports and by API-MCP scenarios.

Supported methods:

- Straight line (`straight-line`), including opening accumulated depreciation and remaining
  life.
- Declining balance / written-down value (`declining-balance`) at an annual rate derived
  from life when no explicit rate is supplied.
- Double-declining balance (`double-declining-balance`) with automatic switch to straight
  line when that produces a larger charge, finishing at residual value.
- Units of production (`units-of-production`) using estimated total units and units used
  (including units already depreciated).
- No depreciation (`none`) for land, impairment-only goodwill and indefinite-life
  intangibles.

Supported conventions: full-month, next-month (default; start the month after the asset is
available for use), full-year and actual-days. Frequency controls aggregation only:
`monthly`, `quarterly`, `annual`. Partial periods are pro-rated and capped so accumulated
depreciation can never exceed cost − residual. A final-year rounding true-up lands the
carrying amount exactly on residual value. Disposal caps the schedule at the disposal date.

Tax schedules are produced by `buildTaxSchedule`, which reuses the engine with the tax
method, tax rate and tax opening balances, and a zero residual (statutory WDV basis).

`reconcileFinancialAndTax()` produces per-asset cost, financial accumulated/NBV, tax
accumulated/WDV and the temporary difference for the reconciliation report.

## 4. Run lifecycle

`DepreciationRuns` (`/api/depreciation-runs`):

1. `POST /preview` — body `{ tenant?, asOf, book: 'financial'|'tax', frequency }`.
   Aligns the run to the fiscal year containing `asOf`, calculates per-asset periods from
   the last posted row to `asOf`, resolves GL accounts for the financial book, persists a
   **draft** run with lines and warnings. Nothing is posted. Re-previewing an open draft
   replaces its lines. The idempotency key is
   `tenant|book|frequency|periodStart|asOf`; an approved/posted/void run with the same key
   returns `409` and must be voided before recalculating.
2. `POST /:id/approve` — requires `fixed-assets:approve`. Financial runs with missing GL
   accounts are refused (`409`); tax runs do not need GL accounts.
3. `POST /:id/post` — requires `fixed-assets:post`. Financial runs are grouped into journal
   entries through the existing journal service (Dr depreciation/amortisation expense,
   Cr accumulated depreciation/amortisation), the run stores the journal references, and
   financial rows are appended to each asset's `depreciationRows`. Tax runs are finalised
   with `taxBook: true` and append tax rows only — no GL entries.
4. `POST /:id/void` — requires `fixed-assets:reverse`. Posted runs get mirror reversal
   journal entries (debit/credit swapped) dated in the current open period, linked back to
   the original entries through the normal reversal traceability; asset rows for the run are
   removed. Draft/approved runs are simply closed as void.

Fiscal-year and period locks come from the existing `resolveFiscalYearForDate` and journal
validation, so a closed year cannot receive a run posting or its reversal.

## 5. Register and reporting

`GET /api/fixed-assets/register` returns each asset's cost, **financial** accumulated
depreciation and NBV, plus separate tax accumulated depreciation. Financial totals and
reports never include tax rows. Asset detail carries the full depreciation history with
`book` and `run` markers, opening balances, GL overrides, tax class/rate, disposal state and
last run.

Planned/available reports:

- Fixed-asset register and summary (financial book).
- Depreciation schedule by asset/period (financial and tax).
- Intangibles and goodwill register with framework-derived treatment.
- Financial vs tax book reconciliation (temporary differences).
- CSV export of register, schedule and reconciliation.

## 6. Tax book (Nepal)

Nepal Income Tax Act 2058, Schedule 2 classes and rates are seeded as an **editable**
company policy (defaults A 5%, B 25%, C 25%, D 20%, E 50%). The UI and API show the
disclaimer *“Confirm the applicable rates and pooling rules with a tax adviser”*;
statutory rates are data, never hardcoded branching logic. Tax depreciation is a separate
book used for reconciliation only. It does not generate a tax return, deferred tax
calculation or GL posting.

## 7. API summary

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/company-configuration?tenant=` | Read company policy + capabilities |
| PATCH | `/api/company-configuration` | Save company policy (audited) |
| GET | `/api/fixed-assets/register` | Financial register + tax accumulated |
| POST | `/api/depreciation-runs/preview` | Calculate and persist a draft run |
| POST | `/api/depreciation-runs/:id/approve` | Approval gate |
| POST | `/api/depreciation-runs/:id/post` | Post financial JEs / finalise tax book |
| POST | `/api/depreciation-runs/:id/void` | Reverse and close a run |
| GET | `/api/depreciation-runs?where[tenant][equals]=` | Run history |
| POST | `/api/asset-categories/seed-defaults` | Seed company asset categories |
| GET/POST/PATCH | `/api/asset-categories` | Company asset category register |

## 8. Data model additions

- `tenants.configuration.accountingPolicy` (+ `tax_dep_classes` array).
- Billing Settings fallback accounts: goodwill cost, accumulated amortisation,
  amortisation expense, impairment loss, revaluation surplus.
- `asset_categories` — company-scoped category defaults and GL overrides.
- `depreciation_runs` (+ lines, warnings, journal references, reversal references,
  approval/void audit fields).
- `fixed_assets` new fields: asset type, category reference, availability/depreciation
  start dates, opening accumulated/as-of date, method/rate/frequency/convention overrides,
  residual, remaining life, units, tax class/rate/method/opening, goodwill/impairment,
  GL account overrides, branch/documents/description, disposal, last run.
- `depreciation_rows` gain `book` and `run`.

Migration: `src/migrations/20261219_120000_fixed_asset_policy.ts` (additive; enums guarded,
`IF NOT EXISTS`, down migration drops only the added objects). Deploy with
`pnpm exec payload migrate`. Development `push` is disabled when
`PAYLOAD_PUSH=false` because PostgreSQL truncates some long relationship identifiers;
production must use migrations.

## 9. Out of scope (explicit)

Asset revaluation model, component accounting, deferred tax computation, business
combination acquisition accounting, automated DCF impairment testing, and tax-return
generation. Goodwill impairment can be recorded as a journal entry through the generic
journal service; automated impairment testing is future work.

## 10. Verification

- Unit: `npx jest src/lib/depreciation.test.ts src/lib/accountingFrameworks.test.ts --runInBand`
  (calculation, conventions, all methods, UoP, tax book, reconciliation, validation,
  framework registry, goodwill derivation, policy validation and legacy category mapping).
- API: independent preview → approve → post → void on test companies, verifying balanced
  journal entries, asset rows, tax-book non-posting, register separation, framework switching,
  multi-tenant isolation and module gating (see `FIXED_ASSETS_API_VALIDATION.md`, including
  its post-fix section). All pre-fix defects D1–D6 were fixed and re-validated PASS.
- SPA: `cd apps/billing && npx vitest run src/pages/FixedAssets.test.tsx` and typecheck.
- Live UI: `cd apps/billing && npx playwright test -c e2e-real/playwright.config.ts e2e-real/specs/fixed-assets.spec.ts`
  renders all five tabs against the real API (read-only).
- Full backend typecheck: `npx tsc --noEmit -p tsconfig.json`.

## 11. Operational notes

- Configure at least the depreciation expense and accumulated depreciation accounts (asset
  override, category, or Billing Settings) before approving a financial run.
- A run reversed after year-end posts its reversal in the current open period; a reversal
  of a future-dated entry stays on the original date so it can never precede what it
  reverses. This is intentional and preserves the closed year.
- Tax runs can be previewed/posted without GL accounts; they still need a valid tax rate on
  the asset or policy.
- Every depreciation-run and legacy fixed-asset endpoint enforces both the company's
  `fixedAssets` module flag and the `fixed-assets:<action>` permission.
- For a new company: seed defaults in Settings → Fixed Assets, choose the framework in
  Settings → Accounting Policy (or setup wizard), then register assets. Legacy assets keep
  working through `LEGACY_CATEGORY_MAP` and the old straight-line fields.
