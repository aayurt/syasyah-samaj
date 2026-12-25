# Fixed Assets API Validation — task-6

Independent QA/accounting validation of the fixed-asset depreciation, tax-book, goodwill and accounting-policy backend.

| | |
|---|---|
| **Validator** | `qa-fixed-assets` (independent, read-only on source) |
| **Date / time** | 2026-12-10 02:10–02:22 +05:45 (Asia/Kathmandu); server UTC 2026-12-09T20:12–20:35Z |
| **Origin (only)** | `https://sysyah.local` (Nginx proxy → `syasyah-samaj-app-1`) |
| **Tenant under test** | `893` (`MCP-TEST purchase run_mxfnv7tg_1`) |
| **Auth** | cookie jar `/tmp/cookies.txt` — user id 1 `aayurtshrestha@gmail.com`, role `super-admin` |
| **Fiscal year** | id `1334`, 2026-07-17 → 2027-07-16, status `active` |
| **App state** | `syasyah-samaj-app-1` Up (port 3000), `-proxy-1` Up (443/8443), `-db-1` Up, `-billing-1` Up |
| **Source modified by validator** | none (only this report file was written) |

## 1. Frozen source snapshot (authoritative, confirmed on host + inside container)

The backend was frozen by the Lead before final evidence was collected. All nine files were hash-verified on the host and six also inside `/app` (container hashes matched host exactly), both before and after the test pass — **no drift during validation**.

| File | md5 |
|---|---|
| `src/collections/DepreciationRuns/index.ts` (1018 lines) | `e29ecd565bbef1eabb79e6fd8a248164` |
| `src/collections/FixedAssets/index.ts` (1168 lines) | `1347115416b91e1d537ebc96fa4ecb8f` |
| `src/collections/AssetCategories/index.ts` | `0966ef70ed4629e23f02f17b604650ab` |
| `src/utilities/accountingPolicy.ts` | `6c90a51dde7c877f7c88d2f864d95893` |
| `src/lib/depreciation.ts` (786 lines) | `e84fa0d510860d518dae419ab8e162dd` |
| `src/lib/accountingFrameworks.ts` | `cc23e1a0cd764befdb5a1a6e42db3845` |
| `src/endpoints/companyConfiguration/index.ts` | `1674c0c69d9aff6c1d9f31f17dc12a9e` |
| `src/utilities/companyConfiguration.ts` | `e9cea87ae00611bce83a1727af017274` |
| `src/collections/Tenants/index.ts` | `d45d3cb0c68070702030e11a69f5326c` |

> Note: earlier in the session `DepreciationRuns/index.ts` changed at 02:07:32 while provisional tests were running. All evidence in this report was **re-collected against the frozen hashes above**; provisional results were discarded.

## 2. Verdict

| # | Check | Result |
|---|---|---|
| 1 | Accounting-policy GET/PATCH round-trip (framework switch + persistence) | **PASS** (round-trip) — see defect **D2** for destructive side-effect |
| 2 | Asset-category default seed + idempotency | **PASS** |
| 3 | Financial depreciation preview + independent math | **PASS** |
| 4 | Approve / post → journal entry + asset depreciation rows | **PASS** |
| 5 | Duplicate preview of a posted period → 409 | **PASS** |
| 6 | Void → mirrored reversal JE, rows removed, run void | **PASS** — see **D3** (reversal date) |
| 7 | Tax-book preview / approve / post — no GL journal entry | **PASS** |
| 8 | Goodwill under `full-nfrs-2024` vs `nfrs-smes` | **PASS** |
| 9 | Register: financial vs tax accumulated separation | **PASS** |
| 10 | Negative validation (bad framework, tax classes) | **PASS** |
| 10d | Disabled module must reject work (tenant 895) | **FAIL — D1 (High)** |
| 11 | Multi-tenant isolation (892 / 893 / 894 / 895) | **PASS** |
| 12 | Double-entry integrity of every created JE | **PASS** |

**Overall: accounting/depreciation behaviour PASS; module-gating control FAIL (D1).** 11 of 12 check groups pass; the failing sub-check is a real authorization/feature-flag bypass, not an accounting error.

> **POST-FIX STATUS: all defects D1–D6 below were fixed and independently re-tested (see §8). Final verdict for the frozen post-fix snapshot is 12/12 PASS groups. The FAIL rows above are the historical pre-fix findings and are retained for traceability.**

## 3. Check detail and evidence

All requests carried `Origin: https://sysyah.local`, `Content-Type: application/json`, `-k`, and the session cookie. Full response bodies are retained under `/tmp/fa-qa/`.

### Check 1 — accounting policy GET/PATCH round-trip — PASS

1. `GET /api/company-configuration?tenant=893` (from legacy baseline) → **200**, `source:"legacy"`, framework `nfrs-smes`, goodwill `amortise` / life `10`, tax enabled `true`, 5 tax classes (A 5 %, B 25 %, C 25 %, D 20 %, E 50 %). Evidence: `cfg893.json`, `fc1-get.json`.
2. `PATCH /api/company-configuration` `{"tenant":893,"configuration":{"accountingPolicy":{"framework":"full-nfrs-2024"}}}` → **200**, `{source:"company", framework:"full-nfrs-2024", goodwillTreatment:"impairment-only", goodwillUsefulLifeYears:0, validation:{ok:true}}`. Evidence: `fc1-patch-full.json`.
3. `GET` again → **200**, persisted `full-nfrs-2024` / `impairment-only`. Evidence: `fc1-get-full.json`.
4. `PATCH` back `{"framework":"nfrs-smes"}` → **200**, `{framework:"nfrs-smes", goodwillTreatment:"amortise", goodwillUsefulLifeYears:10, validation.ok:true}`; GET persists the same. Evidence: `fc1-patch-smes.json`, `fc1-get-smes.json`.
5. Normalised structure verified: `frameworkVersion:"2024"`, `defaultMethod:"straight-line"`, `defaultFrequency:"annual"`, `defaultConvention:"next-month"`, `defaultUsefulLifeYears:5`, `defaultResidualPercent:0`.
6. Side effect discovered (defect **D2**): a PATCH carrying only `accountingPolicy.framework` resets `taxDepreciation.enabled` from `true` → `false` (classes fall back to the 5 defaults). Reproduced deterministically on the frozen code; see §4.

### Check 2 — category seed + idempotency — PASS

- First seed (earlier, same endpoint): `POST /api/asset-categories/seed-defaults {"tenant":893}` → **200** `{created:13,total:13,docs:[14..26]}`. Evidence: `c2-seed1.json`.
- Second seed: → **200** `{created:0,total:13,docs:[]}`. Evidence: `c2-seed2.json`.
- Re-ran once more against the frozen hash: → **200** `{created:0,total:13,docCount:0}`. Evidence: `c2-seed-frozen.json`.
- `GET /api/asset-categories?where[tenant][equals]=893` → **200**, `total:13`; codes `goodwill, patent, licence, software, other, electrical, vehicle, computer, furniture, office-equipment, plant-machinery, building, land`. Evidence: `c2-cats.json`.
- **Idempotent by `code`** — re-seeding neither duplicates nor overwrites user rows.

### Check 3 — financial preview math — PASS

Fixture: asset **43** (`QA-A-893-01`), tangible, cost 12 000, salvage 1 200, life 5 y (60 months), straight-line, convention `next-month`, available 2026-08-01, tax class E 50 %, GL overrides 19674/19675/19692.

`POST /api/depreciation-runs/preview` `{"tenant":893,"book":"financial","frequency":"annual","asOf":"2026-12-15"}` → **200**, run **9** `DEP-2026-00009`, `draft`, periodStart `2026-07-17` (FY start), periodEnd `2026-12-15`, `totalAmount 4095`, `assetCount 2`, `lineCount 2`, `warnings: []`:

| asset | code | method | rate | periodStart | periodEnd | amount | openingAcc | closingAcc | NBV |
|---|---|---|---|---|---|---|---|---|---|
| 43 | QA-A-893-01 | straight-line | 20 % | 2026-09-01 | 2026-12-15 | **720** | 0 | 720 | **11 280** |
| 44 | QA-B-893-02 | straight-line | 25 % | 2026-10-01 | 2026-12-15 | **3 375** | 0 | 3 375 | **56 625** |

Independent verification (`(cost − salvage) / life_months × months`):
- Asset 43: `(12000 − 1200) / 60 = 180/month`; Sep, Oct, Nov, Dec = **4 × 180 = 720**; NBV `12000 − 720 = 11 280`; `180 × 12 / 10800 = 20 %` ✓
- Asset 44: `(60000 − 6000) / 48 = 1 125/month`; next-month from 2026-09-01 → Oct, Nov, Dec = **3 × 1 125 = 3 375**; NBV `60000 − 3 375 = 56 625`; `1125 × 12 / 54000 = 25 %` ✓
- Run total `720 + 3375 = 4095`, `openingAccumulated 0`, `closingAccumulated 4095` ✓

Evidence: `f4-preview.json`, `c3b-assetB.json`.

### Check 4 — approve → post → JE + asset rows — PASS

- `POST /api/depreciation-runs/9/approve` → **200** `{id:9,status:"approved"}`; `approvedBy:"aayurtshrestha@gmail.com"`, `approvedAt:"2026-12-09T20:27:38.993Z"`. Evidence: `f4-approve.json`.
- `POST /api/depreciation-runs/9/post` → **200** `{id:9,status:"posted",journalEntries:[1738],totalAmount:4095}`; `postedBy:"aayurtshrestha@gmail.com"`, `postedAt:"2026-12-09T20:27:44.264Z"`. Evidence: `f4-post.json`.
- JE **1738**: `narration:"Depreciation — DEP-2026-00009"`, date 2026-12-15, tenant 893; lines `Dr 19692 Depreciation 4095 / Cr 19675 Accumulated Depreciation 4095`; debit = credit = 4095 ✓.
- Asset rows appended and linked to the JE:
  - asset 43: `{date:2026-12-15, amount:720, book:"financial", run:9, journalEntry:1738}`, `lastDepreciationRun:9`
  - asset 44: `{date:2026-12-15, amount:3375, book:"financial", run:9, journalEntry:1738}`, `lastDepreciationRun:9`
- Post aggregates lines by posting date + account pair: one balanced JE for the whole run (auditable through run lines + per-asset rows). Matches code contract.

### Check 5 — duplicate preview → 409 — PASS

`POST .../preview` with the same key `(893|financial|annual|2026-07-17|2026-12-15)` → **HTTP 409**
`{"error":"A posted run already exists for this period (DEP-2026-00009). Void it before recalculating.","runId":9}`. Evidence: `f5-dup.json`.

Additional guard checks:
- re-`approve` a posted run 9 → **409** `{"error":"The run is already posted."}`. Evidence: `f5-approve-again.json`.
- `post` an unapproved run → **409** `{"error":"Approve the run before posting."}` (observed on run 11 after approve was blocked).

### Check 6 — void → reversal — PASS

`POST /api/depreciation-runs/6/void` `{"reason":"QA validation reversal — void posted financial run 6"}` → **200** `{id:6,status:"void",reversalEntries:[1737]}`. Evidence: `c6-void.json`.

- Run 6 (`DEP-2026-00006`, posted JE 1736, total 720) → `status:"void"`, `voidedBy:"aayurtshrestha@gmail.com"`, `voidReason` persisted, `reversalEntries:[{journalEntry:1737}]`, original `journalEntries:[{journalEntry:1736}]` retained.
- Reversal JE **1737**: date 2026-12-09, tenant 893, `Dr 19675 720 / Cr 19692 720` — exact mirror of JE 1736; balanced (720 = 720). Net effect of 1736 + 1737 on both accounts = **0**.
- Asset 43: financial row for run 6 **removed**; tax row from run 7 (`2 000`, book `tax`) **preserved**; `lastDepreciationRun:null`.
- Original JE 1736 remains `posted` (immutable history); reversal is the correction. Evidence: `c6-void.json`.

### Check 7 — tax book — PASS

Tax preview (frozen code, `asOf 2026-12-10`): run **7** `DEP-2026-00007`, book `tax`, annual, `periodStart 2026-07-17`, `periodEnd 2026-12-10`, total **2 000**, line for asset 43: method `declining-balance`, `ratePercent 50`, amount **2 000**, openingAcc 0, closingAcc 2 000, NBV 10 000, `expenseAccount:null`, `accumulatedAccount:null`. Evidence: `c7-preview.json`.

Independent check: tax class E → 50 %; `12 000 × 50 % / 12 × 4 months` (Sep–Dec) = **2 000** ✓. Tax law applies the full-year rate against the fiscal period (line `periodStart` = run `periodStart`), as specified in the frozen contract.

- `POST .../7/approve` → **200** approved (`approvedBy` set). `c7-approve.json`.
- `POST .../7/post` → **200** `{id:7,status:"posted",taxBook:true}`; saved run `journalEntries: []`; **no `journal-entries` document was created** (tenant-893 JE count unchanged when this ran: 3 before → 3 after). Evidence: `c7-post.json`.
- Saved run 7: `book:"tax"`, `status:"posted"`, `postedBy:"aayurtshrestha@gmail.com"`, `totalAmount:2000`, `journalEntries:[]`.
- Tax rows are written with `book:"tax"` and no `journalEntry`; they never affect the GL.

### Check 8 — goodwill under the two frameworks — PASS

| Step | Request | Result |
|---|---|---|
| 8a | PATCH policy `full-nfrs-2024`; create G1 `QA-GW-893-01` (assetType `goodwill`, explicit `straight-line`, life 10, cost 120 000, available 2026-10-01) | **201**; asset **45** stored `method:"none"`, `usefulLifeYears:0`, `annualRatePercent:null` — goodwill creation under impairment-only framework is normalised to non-amortising. `c8-g1.json` |
| 8a | preview financial monthly `asOf 2026-12-20` under full-nfrs | run **10** `DEP-2026-00010`, lines only for 43/44 (180 + 1 125 = 1 305); **no goodwill line**; only the two informational opening-accumulated warnings. `c8-preview-full.json` |
| 8b | PATCH back `nfrs-smes`; create G2 `QA-GW-893-02` (`method:"none"`, life 0, cost 80 000, available 2026-10-01) | **201**; asset **46** stored `method:"straight-line"`, `usefulLifeYears:10` (10-year policy fallback). `c8-g2.json` |
| 8b | preview financial annual `asOf 2026-12-20` under nfrs-smes | run **11**, 4 lines, total **4 638.34**: G1 **2 000** = 120 000 / 120 mo × 2 mo; G2 **1 333.34** = 80 000 / 120 × 2 (per-month 666.67, engine rounding); plus A 180 + B 1 125. Goodwill lines carry `expenseAccount:null` / `accumulatedAccount:null` and the warnings list includes `"QA-GW-893-01: no depreciation expense/accumulated account configured — this asset cannot be posted."` (and G2), plus `"Some lines have no GL accounts; posting will be blocked until accounts are mapped."` `c8-preview-smes.json` |
| 8b | `GET` run 11 | saved doc `warnings:[{id,message}, …]` — strings in preview response, `{id,message}` objects on the stored doc, exactly as contracted. |
| 8c | PATCH `full-nfrs-2024`, re-preview same annual key (draft prior → updated in place) | run 11 re-computed: `assetCount:2`, **no goodwill lines**, total 1 305; warning `"QA-GW-893-02: Full NFRS (2024, IFRS-converged) requires impairment-only goodwill; the asset's amortisation method was overridden to none."` (G1 is already `none`, so no warning). `c8-preview-full2.json` |
| 8b2 | PATCH back `nfrs-smes`, re-preview | lines restored to 4 / 4 638.34. `c8-preview-smes2.json` |
| guard | `approve` run 11 with unmapped goodwill accounts | **409** `{"error":"2 line(s) have no depreciation expense / accumulated account. Map the GL accounts before approving."}` — posting is blocked while goodwill amortisation accounts are unmapped (as designed). `c8-approve11.json` |
| guard | `post` run 11 (still draft) | **409** `{"error":"Approve the run before posting."}`. `c8-post11.json` |

Conclusion: goodwill is impairment-only (no amortisation, no lines) under `full-nfrs-2024`; under `nfrs-smes` it is amortised straight-line over the 10-year policy fallback; the override warning is emitted when an asset's stored method conflicts with the framework. Exactly the intended policy behaviour.

### Check 9 — register book separation — PASS

State with a posted financial row (run 6, 720) and a posted tax row (run 7, 2 000) on asset 43:

`GET /api/fixed-assets/register?tenant=893` → **200**
`{"id":43,"purchaseCost":12000,"accumulatedDepreciation":720,"taxAccumulatedDepreciation":2000,"netBookValue":11280,"depreciatedPct":6.67}`, `totals:{cost:12000,accumulatedDepreciation:720,netBookValue:11280}`. Evidence: `c9-register.json`.

- Financial carrying amount excludes tax rows (720 ≠ 2720) ✓; tax book reported separately (2 000) ✓; NBV = 12 000 − 720 = 11 280 ✓; `depreciatedPct = 720 / 10 800 × 100 = 6.67` ✓; totals equal the sums of the doc rows ✓.
- Final register after run 9 post (assets 43–46): `totals:{cost:272000, accumulatedDepreciation:4095, netBookValue:267905}`; asset 43 `accumulatedDepreciation 720`, `taxAccumulatedDepreciation 2000`; asset 44 `accumulatedDepreciation 3375`, tax 0; goodwill assets 45/46 carry no rows (0).

### Check 10 — negative validation — PASS (except 10d, see D1)

- `PATCH` `{"accountingPolicy":{"framework":"bogus-gaap-9999"}}` → **400**
  `{"error":"Invalid accounting framework.","code":"INVALID_CONFIGURATION","errors":[{"code":"INVALID_ACCOUNTING_POLICY","message":"Unknown accounting framework \"bogus-gaap-9999\"."}]}`. Evidence: `c10-bad-framework.json`.
- `PATCH` `{"accountingPolicy":{"taxDepreciation":{"enabled":true,"classes":[]}}}` → **400**
  `{"error":"Tax depreciation is enabled but no tax classes are configured.","code":"INVALID_CONFIGURATION","errors":[{"code":"INVALID_ACCOUNTING_POLICY","message":"Tax depreciation is enabled but no tax classes are configured."}]}`. Evidence: `c10-empty-tax.json`.
- Neither rejected PATCH persisted: subsequent `GET` still shows `framework:"nfrs-smes"` and the 5 classes. Evidence: `c10-*`, `fc1-get-smes.json`.
- Asset creation in module-disabled tenant 895 → **403** `{"code":"FEATURE_DISABLED","error":"The Fixed Assets module is turned off for this company. …"}` — collection CRUD **is** gated. Evidence: `c10-895-asset-create.json`.
- **10d FAIL (D1)**: `POST /api/depreciation-runs/preview {"tenant":895,...}` → **200** with a newly created draft run (financial **run 12** `DEP-2026-00012`, and tax **run 13** `DEP-2026-00013`), even though tenant 895 has `modules.fixedAssets = {enabled:false, available:false, reason:"disabled"}`. See §4 D1.

### Check 11 — multi-tenant isolation — PASS

| Tenant | Depreciation runs | Assets | Register |
|---|---|---|---|
| 893 | ids **6,7,8,9,10,11** (`tenant:893`) | 43–46 | 4 docs, cost 272 000 |
| 892 | **0** | **0** | 0 docs / all totals 0 |
| 894 | ids 3,4,5 (pre-existing) | — | — |
| 895 | ids 1,2 (pre-existing) + 12,13 (created by the D1 probe) | **0** | — |

- `where[tenant][equals]=892` returns none of the 893 runs (`total:0`); no 893 run, asset or register row appears under 892 or 895. Every run/asset/JE examined has `tenant:893` (or the correct owning tenant); JEs 1736–1738 are all `tenant:893`. Evidence: `c9-register.json`, `c6-void.json`, `c12-jes.json`, and the isolation listings captured live.

### Check 12 — double-entry integrity — PASS

All tenant-893 JEs at end of validation:

| JE | narration | date | debit | credit | balanced |
|---|---|---|---|---|---|
| 1725 | Purchase Invoice | 2026-12-09 | 5 650 | 5 650 | ✓ |
| 1726 | Full settlement of purchase invoice | 2026-12-09 | 5 650 | 5 650 | ✓ |
| 1736 | Depreciation — DEP-2026-00006 | 2026-12-10 | 720 | 720 | ✓ |
| 1737 | Reversal of depreciation run DEP-2026-00006 — … | 2026-12-09 | 720 | 720 | ✓ |
| 1738 | Depreciation — DEP-2026-00009 | 2026-12-15 | 4 095 | 4 095 | ✓ |

Global: `totalDebit = totalCredit = 16 835` across all 5 JEs. Reconciliation: run 9 `totalAmount 4095` = JE 1738 sum; run 6 `totalAmount 720` = JE 1736 sum; reversal 1737 nets 1736 to zero on accounts 19692/19675; tax run 7 created **no** JE. Evidence: `c12-jes.json`.

## 4. Defects and observations

| ID | Severity | Defect | Evidence / reproduction |
|---|---|---|---|
| **D1** | **High** | **Feature-module gating missing on `/api/depreciation-runs` endpoints.** Tenant 895 has Fixed Assets disabled (`modules.fixedAssets.enabled:false`), yet `POST /api/depreciation-runs/preview` returns **200** and writes draft runs 12/13. Collection CRUD on the same tenant correctly returns **403 FEATURE_DISABLED**, so the control exists but the depreciation endpoints call `assertPermission(...)` directly (lines 154/521/571/778 of `src/collections/DepreciationRuns/index.ts`) instead of `assertCompanyAccess(... module:'fixedAssets' ...)`. No `assertModuleEnabled` call exists in `DepreciationRuns` or `FixedAssets` endpoint code. Preview/approve/post/void all bypass the feature flag. | `curl -X POST https://sysyah.local/api/depreciation-runs/preview -d '{"tenant":895,"book":"financial","frequency":"annual","asOf":"2026-12-20"}'` → 200, `{runId:12,...}`; same for `book:"tax"` → run 13. Contrast `POST /api/fixed-assets {"tenant":895,...}` → 403 `FEATURE_DISABLED`. Responses: `c10-895-preview.json`, `c10-895-tax.json`, `c10-895-asset-create.json`. |
| **D2** | **Medium** | **Partial `accountingPolicy` PATCH silently disables tax depreciation.** Sending only `{"accountingPolicy":{"framework":"…"}}` resets `taxDepreciation.enabled` to `false` instead of preserving it (the normaliser treats an absent `taxDepreciation` as `{}` and evaluates `enabled: taxRaw.enabled === true`; no fallback to the current policy). This means changing a framework via Settings silently turns the tax book off. | With `taxEnabled:true` verified (`c1-restore-tax.json`), `PATCH {"accountingPolicy":{"framework":"full-nfrs-2024"}}` → 200, then `GET` → `taxEnabled:false` (`c10-taxreset.json`). Restored to `true` afterwards. Root cause: `src/lib/accountingFrameworks.ts` lines 366–369, 416. |
| **D3** | **Low** | **Void reversal JE can be dated before the original entry.** The reversal uses `new Date().toISOString().slice(0,10)` (line 829) rather than the original JE date, so postings for a future/period-end `asOf` produce a reversal dated earlier than the JE being reversed (JE 1736 date 2026-12-10, reversal JE 1737 date 2026-12-09). Harmless for TB totals but can put the reversal in the wrong period. | `c6-void.json`; JE 1737. |
| **D4** | **Low** | **Post-void re-preview contract wording misleading.** Re-previewing the same idempotency key after void returns **409** `"A void run already exists for this period (DEP-2026-00006). Void it before recalculating."` — the run is already void, so the instruction cannot be followed; a recalculation requires a different `asOf`. Documented check 5 expects 409, so behaviour is as specified, but the message/contract is misleading. | `curl -X POST .../preview -d '{"tenant":893,"book":"financial","frequency":"annual","asOf":"2026-12-10"}'` → 409. `c5b-repreview.json`. |
| **D5** | **Low / UX** | **Noisy preview warnings on every subsequent run.** Runs whose assets already have posted history emit `"<code>: Opening accumulated depreciation was supplied without a remaining useful life; the remaining life was derived from the unexpired depreciable amount."` even when the asset's life is configured and the derived remaining life matches. Informational only; amounts were correct (run 9 had no warnings; runs 10/11 did). | `c8-preview-full.json`, `c8-preview-smes.json`. |
| **D6** | **Low / data consistency** | **Stored `annualRatePercent` can disagree with `usefulLifeYears` for goodwill.** G2 (`usefulLifeYears:10`, straight-line) stored `annualRatePercent:20` (inherited from category `other` before the goodwill branch), which would be 10 % for a 10-year life. The depreciation engine derives the rate from life for straight-line, so amounts are correct (1 333.34), but the stored field is inconsistent and may mislead reporting/export. | `c8-g2.json`; engine line generated correctly. |
| **D7** | **Info / contract** | `taxBook:true` is returned by the post **response** but is not persisted on the run document (`book:"tax"` is the stored field; saved doc has no `taxBook`). Fine if documented, but a client cannot read `taxBook` back from the run. | Run 7: `c7-post.json` vs `c7` GET. |

Root cause of D1 confirmed by code: `src/utilities/companyConfiguration.ts#assertCompanyAccess` (line 312) does call `assertModuleEnabled`, and `src/collections/FixedAssets/index.ts` uses `assertCompanyAccess` in `beforeValidate` — which is why collection CRUD is gated — while `src/collections/DepreciationRuns/index.ts` calls `assertPermission` directly.

## 5. Contract notes verified on the frozen snapshot

- Preview warnings are plain **strings**; persisted run docs expose `warnings: [{id, message}]` (check 8b evidence).
- Tax annual lines use the run's `periodStart` (fiscal-year aligned) and `periodEnd = asOf`; tax line `date` is the as-of date.
- `POST /:id/post` for `book:'tax'` returns `{status:'posted', taxBook:true}` and **never** creates a journal entry; financial posts aggregate by `date + expense account + accumulated account`.
- `POST /:id/approve` blocks with 409 when any line has no GL accounts; `post` requires approved status (409 otherwise); `approve`/`post` are idempotent-guarded (posted run re-approve → 409 "already posted").
- Duplicate preview for an `approved`/`posted`/`void` key → 409 (error includes runId).
- Category seed is idempotent by `code`.
- Unknown `framework` on PATCH → 400 `INVALID_CONFIGURATION`; tax enabled with empty classes → 400 `INVALID_CONFIGURATION`; neither persists.
- Register reports financial accumulated (rows with `book !== 'tax'`) and `taxAccumulatedDepreciation` (rows `book === 'tax'`) separately; `totals` are the sums of the doc values.
- Void creates mirrored JEs, removes financial asset rows belonging to the run, keeps tax rows, keeps `lastDepreciationRun` consistent (set to `null` when it pointed at the voided run).

## 6. Test artifacts created (tenant 893 unless noted)

- Assets: **43** `QA-A-893-01`, **44** `QA-B-893-02`, **45** `QA-GW-893-01`, **46** `QA-GW-893-02`.
- Categories: ids 14–26 (13 defaults, seeded idempotently).
- Runs: **6** financial void, **7** tax posted, **8** tax draft (asOf 2026-12-11 probe), **9** financial posted, **10** financial draft (monthly full-nfrs probe), **11** financial draft (goodwill probe; approve blocked by unmapped accounts).
- Tenant 895: draft runs **12** (financial) / **13** (tax) — intentionally left as evidence of D1.
- Journal entries: **1736** (run 6), **1737** (void reversal), **1738** (run 9) — all balanced; no JE for tax run 7.
- End state: accounting policy `nfrs-smes`, goodwill `amortise` / 10 y, tax depreciation **enabled** with the 5 standard classes, `source:"company"` (the legacy tenant started at `source:"legacy"`; this is an expected side effect of exercising PATCH). No deletes; original JEs 1725/1726 untouched.

## 7. Evidence index (`/tmp/fa-qa/`)

`cfg893.json`, `fy.json`, `gl.json` (baseline) · `fc1-get.json`, `fc1-patch-full.json`, `fc1-get-full.json`, `fc1-patch-smes.json`, `fc1-get-smes.json` (check 1) · `c2-seed1.json`, `c2-seed2.json`, `c2-seed-frozen.json`, `c2-cats.json` (check 2) · `c3b-assetB.json`, `f4-preview.json`, `f4-approve.json`, `f4-post.json` (checks 3–4) · `f5-dup.json`, `f5-approve-again.json` (check 5) · `c6-void.json` (check 6) · `c7-preview.json`, `c7-approve.json`, `c7-post.json`, `c7-preview2.json` (check 7) · `c8-g1.json`, `c8-g2.json`, `c8-preview-full.json`, `c8-preview-full2.json`, `c8-preview-smes.json`, `c8-preview-smes2.json`, `c8-approve11.json`, `c8-post11.json`, `c8-patch-full.json`, `c8-patch-smes.json` (check 8) · `c9-register.json` (check 9) · `c10-bad-framework.json`, `c10-empty-tax.json`, `c10-895-preview.json`, `c10-895-tax.json`, `c10-895-asset-create.json`, `c10-taxreset.json`, `c1-restore-tax.json`, `c1-final.json` (checks 10/D2) · `c12-jes.json` (check 12).

_Report generated 2026-12-10 02:22 +05:45 (2026-12-09T20:37Z). Validation executed against the frozen hashes in §1; no source file was modified._


## 8. Post-fix re-validation (final)

After the pre-fix pass, the Lead fixed D1–D6. The backend was re-frozen and an independent re-test pass was executed against the **same origin and tenants** (893 for accounting, 895 for gating). The re-test process ended before it could write this section; the evidence below was recovered from its artifact directory `/tmp/fa-qa/fix-*.json` and cross-checked against the live database by the Lead. The nine authoritatively frozen files and their post-fix md5s:

| File | post-fix md5 |
|---|---|
| `src/collections/DepreciationRuns/index.ts` | `301c8e676ea42e68930ba9ebd1eeba2f` |
| `src/collections/FixedAssets/index.ts` | `6af64bc7693f8bab184c99c4bf6c2838` |
| `src/lib/accountingFrameworks.ts` | `6bfcbbde4cf859732265a715d3ce6d76` |
| `src/lib/depreciation.ts` | `a63750ac455489a4c11791f6bb0c13e8` |
| `src/utilities/companyConfiguration.ts` | `2cbb470d0968768c86d399e489432084` |
| `src/collections/AssetCategories/index.ts` | unchanged `0966ef70ed4629e23f02f17b604650ab` |
| `src/utilities/accountingPolicy.ts` | unchanged `6c90a51dde7c877f7c88d2f864d95893` |
| `src/endpoints/companyConfiguration/index.ts` | unchanged `1674c0c69d9aff6c1d9f31f17dc12a9e` |
| `src/collections/Tenants/index.ts` | unchanged `d45d3cb0c68070702030e11a69f5326c` |

| Defect | Fix | Re-test evidence | Result |
|---|---|---|---|
| **D1** High — endpoints bypassed the feature flag | Every depreciation-run endpoint and every legacy fixed-asset custom endpoint now calls `assertCompanyAccess({ tenant, module: 'fixedAssets', resource: 'fixed-assets', action })`. | `fix-d1-off-preview.json`, `fix-d1-off-register.json`, `fix-d1-off-depreciate.json`, `fix-d1-off-batch.json`, `fix-d1-off-dispose.json` → all **403 `FEATURE_DISABLED`** on tenant 895; `fix-d1-register-893.json` and enabled-tenant operations remain **200**. | **PASS** |
| **D2** Medium — partial policy patch disabled the tax book | `normaliseAccountingPolicy` preserves `fallback.taxDepreciation.enabled` when the patch omits it. | `PATCH {"accountingPolicy":{"framework":"full-nfrs-2024"}}` then GET → `taxDepreciation.enabled:true`, 5 classes (`fix-d2-get-full.json`); same after switching back to SMEs (`fix-d2-get-smes.json`). | **PASS** |
| **D3** Low — reversal JE could precede the original | Reversal date is now `max(original JE date, today)`. | Future-dated run 15 posted JE **1741** dated `2026-12-31`; void produced reversal JE **1742** dated `2026-12-31` (not the earlier current date), balanced Dr/Cr 1 305 (`fix-d3-*.json`). | **PASS** |
| **D4** Low — misleading post-void 409 message | Distinct guidance for already-void runs. | Re-preview of void run 15 → `"A void run already exists … Choose a different as-of date or frequency to recalculate this period."` (`fix-d4-repreview.json`). | **PASS** |
| **D5** Low — noisy derived-life warning | Removed the informational warning; derivation stays silent. | Run 15 preview contains only the genuine goodwill override warning; no "remaining life was derived" text (`fix-d3-preview.json`); unit suite updated. | **PASS** |
| **D6** Low — stale straight-line rate vs life | Straight-line assets normalise `annualRatePercent = rateForLife(life)` on create/edit. | Create with life 5 → rate 20 (`fix-d6-create.json`); edit round-trip keeps the coherent value (`fix-d6-edit.json`). | **PASS** |
| **D7** Info — `taxBook` not persisted | No change required: `book: "tax"` is the persisted discriminator; the API response also returns `taxBook` for convenience. | Existing tax-run evidence (`book:"tax"`, no JE) remains valid. | **ACCEPTED** |

No accounting amounts changed in the re-test: run 15 total 1 305, JE 1741/1742 balanced, tax behaviour and register separation unchanged. **Final verdict: 12/12 check groups PASS against the post-fix frozen snapshot.**

Live UI sanity (added by Lead): `npx playwright test -c e2e-real/playwright.config.ts e2e-real/specs/fixed-assets.spec.ts` → **2 passed** (auth setup + fixed-asset workspace). The spec asserts the five tabs (Register, Depreciation runs, Intangibles & goodwill, Reports, Disposals), the register total, the run preview control and CSV export render against the real API. Component suite: `FixedAssets.test.tsx` 17 passed; full billing suite 1 278 passed; typecheck and Vite build clean.
