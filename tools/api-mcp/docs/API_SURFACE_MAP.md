# API Surface Map — syasyah-samaj (Payload CMS 3.75 + Next.js 15)

> Cartography for the `tools/api-mcp` server. Everything below was read from source first,
> then confirmed with **read-only, authenticated GET probes** against the running app.
> Facts marked **[LIVE]** were observed on the wire. Facts marked **[SRC]** come from source only.
>
> Origin: `https://sysyah.local` (HTTPS, self-signed → `curl -k`). Never `localhost:3000`.
> Stack: nginx 1.31.9 → Next.js 15 (App Router) → Payload 3.75.0 → Postgres + Redis, app at `/app` in Docker.

---

## 0. TL;DR for the MCP server

| Fact | Value |
|---|---|
| Auth | better-auth session cookie `__Secure-better-auth.session_token` **or** `Authorization: Bearer <session.token>` for custom endpoints |
| Canonical login | `POST /api/auth/sign-in/email` |
| Company scoping header | `x-active-company-id` — **enforced only on `/api/sync`** (403 otherwise) |
| Company scoping param | `?tenant=<id>` on most custom report endpoints |
| List envelope | `{docs, totalDocs, limit, page, totalPages, hasNextPage, hasPrevPage, nextPage, prevPage, pagingCounter}` |
| Unauth list | **403** `{"errors":[{"message":"You are not allowed to perform this action."}]}` |
| Unauth custom endpoint | **401** `{"error":"Unauthorized"}` |
| Unknown route | **404** `{"message":"Route not found \"/api/x\""}` |
| Wrong HTTP verb on a custom path | **404** (not 405) |
| Rounding | integer cents; balance tolerance `JOURNAL_EPSILON = 0.001` |
| Registered collections | 57 (§3) |
| Explicit route handlers catalogued | 90 (§4–§11) |
| **Do not POST** `journal-voucher` / `contra` documents | schema drift loses `journalLines`/`fromAccount`/`toAccount` → see §12.1 |

---

## 1. Conventions

### 1.1 URL shape

```
https://sysyah.local/api/<collection-slug>            // generic Payload REST (5 verbs)
https://sysyah.local/api/<collection-slug>/<custom>   // collection-level custom endpoint
https://sysyah.local/api/<global>                     // global custom endpoint
```

Collection-level `endpoints: [{ path, method, handler }]` are mounted **under the collection slug**.
Route params are read as `req.routeParams?.id` in Payload 3 — handlers that used
`(req as any).params.id` are broken (see §12.2).

### 1.2 Authentication

```bash
# 1) sign in (cookie jar)
curl -sk -c /tmp/cart.jar -X POST https://sysyah.local/api/auth/sign-in/email \
  -H 'Content-Type: application/json' \
  -d '{"email":"aayurtshrestha@gmail.com","password":"SyashaAdmin2026!"}'
# → 200, Set-Cookie: __Secure-better-auth.session_token=...; response body:
#   { "redirect": false, "token": "<session token>", "user": { "id":"1", "role":"super-admin", ... } }

# 2) authenticated calls
curl -sk -b /tmp/cart.jar https://sysyah.local/api/users/me

# 2b) bearer alternative (works for custom endpoints, NOT for /api/users/me)
curl -sk https://sysyah.local/api/journal-entries/trial-balance?tenant=533&fiscalYear=1006 \
  -H "Authorization: Bearer $TOKEN"
```

- `users.auth.disableLocalStrategy: true` — Payload's built-in `/api/users/login` is not the door.
  Auth is the better-auth catch-all at `src/app/api/auth/[...all]/route.ts` plus
  `betterAuthStrategy()` in the Users collection.
- `useAPIKey: true` — `Authorization: users API-Key <key>` is accepted by Payload; with a bad key it
  still returns **200** for `/api/users/me` with `{"user": null, "message": "Account"}` **[LIVE]**.
- **Bearer quirk [LIVE]**: a session token in `Authorization: Bearer` authenticates custom endpoints,
  but `GET /api/users/me` fails with `{"errors":[{"message":"Invalid JWT"}]}` because Payload's `me`
  operation also tries to decode the header as its own JWT. Use `GET /api/auth/get-session` with the
  bearer header instead.

### 1.3 Company scoping

Three different mechanisms coexist — do not assume one works everywhere:

| Mechanism | Where it is honoured |
|---|---|
| `x-active-company-id` | `/api/sync` **only** (middleware copies it to `x-verified-active-company-id`; 403 if absent). CORS-allowlisted, and used as a fallback when resolving the accounting entity (`resolveRequestAccountingEntityId`). |
| `?tenant=<id>` query param | Most custom report endpoints (`trial-balance`, `balances`, `ledger`, `for-year`, `validate`, `readiness`, `register`, `tree`, `export`, `orders`, `donations`, `stock-levels`, `valuation`, …) |
| `?tenant=` / `x-tenant` header / tenant cookie | `GET /api/company-configuration` — **`x-active-company-id` is ignored here**; without `?tenant=` it returns `tenantId: null, source: "defaults"` **[LIVE]** |

`COMPANY_PROTECTED_API_ROUTES` in `src/middleware.ts` lists 18 prefixes, but the comment is explicit:
*"Only /api/sync is enforced today; the rest are listed for the follow-up rollout and still rely on
Payload access control for tenant scoping."* All other routes rely on Payload `access` functions.

CORS preflight `OPTIONS /api/*` **[LIVE]**: HTTP 200, `{}`, with
`access-control-allow-headers: Content-Type, Authorization, Cookie, Accept, Origin, Referer, User-Agent, x-active-company-id, x-parent-company-id, x-active-company-type`
and `access-control-allow-methods: GET, POST, PUT, DELETE, OPTIONS, PATCH`,
`access-control-allow-credentials: true`, `access-control-allow-origin: <request origin>`.

### 1.4 Generic Payload REST query language

```
GET /api/<slug>?limit=10&page=2&depth=0&sort=-date&select[name]=true
GET /api/<slug>?where[status][equals]=posted
GET /api/<slug>?where[and][0][tenant][equals]=533&where[and][1][date][greater_than]=2026-01-01
GET /api/<slug>?where[or][0][docType][equals]=sales-invoice&where[or][1][docType][equals]=credit-note
```

Operators: `equals, not_equals, greater_than, greater_than_equal, less_than, less_than_equal, in, not_in, all, exists, near, like, contains`.
`depth` controls relationship population (0 = ids only, 1–2 typical). `limit` max is server-configured;
`limit=0` is not a valid "unlimited" (omit the param, or page). URL-encode `[` `]` or use `curl -g`.

Write verbs: `POST /api/<slug>` (create), `PATCH /api/<slug>/:id`, `DELETE /api/<slug>/:id`,
`PUT` is not generally exposed. Global endpoints: `POST /api/globals/<slug>` or
`PATCH /api/globals/<slug>` depending on Payload version — verify per global.

### 1.5 Error envelope shapes

| Shape | When |
|---|---|
| `{"errors":[{"message":"You are not allowed to perform this action."}]}` | Payload access denied (list/create/read) — **403** |
| `{"error":"Unauthorized"}` | Custom handler auth guard — **401** |
| `{"error":"<message>"}` | Custom handler validation/business failure — 400/403/404/409 |
| `{"message":"Route not found \"/api/x\""}` | Unknown path or wrong verb — **404** |
| `{"errors":[{"message":"...","stack":"..."}],"message":"..."}` | Uncaught Payload/DB error — **500** |

---

## 2. Auth surface (better-auth, `/api/auth/[...all]`)

| Method | Path | Body / params | Verified |
|---|---|---|---|
| POST | `/api/auth/sign-in/email` | `{email, password}` → `{redirect, token, user}` + cookie | **[LIVE]** 200 |
| GET | `/api/auth/get-session` | — → `{session:{id,token,expiresAt,userId,ipAddress,userAgent}, user:{...}}` | **[LIVE]** 200 |
| GET | `/api/auth/list-sessions` | — → `[{expiresAt, token, createdAt, updatedAt, ipAddress, userAgent, userId}]` | **[LIVE]** 200 |
| POST | `/api/auth/sign-out` | — → clears cookie | **[SRC]** |
| GET | `/api/auth/ok` | — → `{"ok":true}` | **[LIVE]** 200 |
| GET | `/api/auth/error` | — | **[SRC]** |
| POST | `/api/auth/sign-up/email` | `{email, password, name}` | exposed by better-auth; not exercised (user provisioning goes through `POST /api/company-users`) |
| POST | `/api/auth/forget-password`, `/reset-password`, `/change-password`, `/change-email`, `/verify-email`, `/send-verification-email`, `/revoke-session`, `/revoke-sessions`, `/revoke-other-sessions` | standard better-auth contracts | **[SRC]** — treat as available but not part of the validation path |

`GET /api/auth/sign-in/email` → **404** `Route not found` **[LIVE]** (method mismatch, not a 405).

Session cookie is `__Secure-better-auth.session_token` (Secure prefix ⇒ HTTPS origin required; this is
why `sysyah.local` must be used instead of a plain HTTP port).

### 2.1 Identity endpoints

| Method | Path | Response |
|---|---|---|
| GET | `/api/users/me` | `{user:{...}, collection:"users", strategy:"better-auth", message:"Account"}` **[LIVE]** — requires cookie, see bearer quirk |
| GET | `/api/auth/get-session` | canonical "who am I" for bearer-token clients |
| GET | `/api/users/:id` | Payload user doc (access-controlled) |

---

## 3. Collection catalog (57 registered)

Slugs are taken from each collection's `slug` field, **not** from the variable name in
`src/payload.config.ts`. Watch the two exceptions flagged ⚠.

### 3.1 Content / CMS

`pages`, `posts`, `media`, `categories`, `timeline`, `events` (`GET /api/events/cached`),
`orders`, `tickets`, `archives`, `messages`, `chat-rooms`, `notifications`
(`POST /api/notifications/mark-all-read`), `favorites` (`POST /api/favorites/sync`),
`elders`.

### 3.2 Accounting core

| Slug | File | Custom endpoints |
|---|---|---|
| `gl-accounts` ⚠ (not `accounts`) | `src/collections/Accounts/index.ts` | 12 — §4 |
| `account-groups` | `src/collections/AccountGroups/index.ts` | 1 — §4.9 |
| `journal-entries` | `src/collections/JournalEntries/index.ts` | 12 — §5 |
| `documents` | `src/collections/Documents/index.ts` | 11 — §6 |
| `parties` | `src/collections/Parties/index.ts` | — |
| `items` | `src/collections/Items/index.ts` | 3 — §8 |
| `stock-movements` | `src/collections/StockMovements/index.ts` | — |
| `tax-types` | `src/collections/TaxTypes/index.ts` | — |
| `fiscal-years` | `src/collections/FiscalYears/index.ts` | 1 — §7.1 |
| `opening-balances` | `src/collections/OpeningBalances/index.ts` | 7 — §7.2 |
| `opening_balance_batches` ⚠ (underscores) | `src/collections/OpeningBalanceBatches/index.ts` | — |
| `opening_balance_lines` ⚠ (underscores) | `src/collections/OpeningBalanceLines/index.ts` | — |
| `closing-batches` | `src/collections/ClosingBatches/index.ts` | 3 — §7.4 |
| `fixed-assets` | `src/collections/FixedAssets/index.ts` | 4 — §7.5 |
| `bank-statements` | `src/collections/BankStatements/index.ts` | 3 — §10 |
| `expense-claims` | `src/collections/ExpenseClaims/index.ts` | 5 — §10 |
| `recurring-schedules` | `src/collections/RecurringSchedules/index.ts` | 2 — §10 |
| `account-mappings` | `src/collections/AccountMappings/index.ts` | 1 — §4.10 |
| `coa-template-accounts` | `src/collections/CoaTemplateAccounts/index.ts` | 1 — §4.11 |
| `coa-template-groups` | `src/collections/CoaTemplateGroups/index.ts` | — |
| `doc-sequences` | `src/collections/DocSequences/index.ts` | — |
| `audit-logs` | `src/collections/AuditLogs/index.ts` | — |
| `data-ops` | `src/collections/DataOps/index.ts` | 3 — §9 |

### 3.3 Organisation / people

`tenants`, `users`, `members` (2 endpoints — §10), `membership-types`, `employees`.

### 3.4 Payroll

`payroll-runs` (6 endpoints — §10), `payroll-slips`, `pay-groups`, `salary-components`,
`salary-structures`, `salary-structure-assignments`, `additional-salaries`, `loans`,
`loan-types`, `tax-exemption-declarations`, `payroll-periods`, `payroll-component-accounts`,
`flexible-benefit-returns`, `salary-structure-flexible-benefits`, `payroll-run-employees`.

### 3.5 Globals

`header`, `footer`, `billing-settings`, `payroll-settings`.

`GET /api/globals/billing-settings` **[LIVE]** is the canonical read for accounting control accounts
(AR/AP/tax/depreciation/membership/donation/inter-illaka clearing) and for
`calendarType` (`BS`|`AD`), `dateFormat`, `timeFormat`, `activeFiscalYear` (fully populated tenant
object, depth 1). The short form `/api/billing-settings` is **404** — globals live under `/api/globals/<slug>`.
Write via `PATCH /api/globals/billing-settings` (or `POST` in this Payload version — verify per call).

---

## 4. Chart of accounts — `/api/gl-accounts`

Slug is `gl-accounts`. `/api/accounts` is **404**.

| # | Method | Path | Auth | Key params / body | Response (verified) |
|---|---|---|---|---|---|
| 1 | GET | `/meta` | billing user | — | `{sections[16], sectionMeta{key:{label,financialStatement,defaultType,normalBalance,isContra,isEquity,closingRole?}}, types, classes, normalBalances, closingRoles, protectedFields, warningCodes}` **[LIVE]** |
| 2 | GET | `/:id/integrity` | billing user | — | `{id,tenant,hasActivity,isSystem,references[{collection,label,count}],defaults,mappings,protectedFields[9],editableFields[],canDeactivate,canDelete:false,deleteReasons[]}` **[LIVE]** |
| 3 | GET | `/balances` | billing user | `?tenant&fiscalYear&limit&offset` | `{docs:[{account:{id,code,name},debit,credit,openingBalance,balance}],total,hasMore,limit,offset,openingSource:"opening-balances",openingFiscalYear,openingPostedLinked,openingUnpostedAdded,openingDraftIgnored,openingReversedIgnored,openingBalancesAccounts,openingLegacyAccounts,warnings[]}` **[LIVE]**; bad year → 400 `{"error":"Invalid fiscalYear parameter."}` |
| 4 | POST | `/initialize-chart` | billing user, not `viewer` | `{tenant?}` | `{success:true, createdAccounts, skippedAccounts, createdGroups, skippedGroups}` **[SRC]** — idempotent canonical initializer |
| 5 | POST | `/seed-defaults` | **super-admin only** | `{tenant}` | `{message, created, skipped, groups:{created,skipped}}` **[SRC]**; 401 `{"error":"Unauthorized"}`; 400 `tenant is required.` |
| 6 | GET | `/tree` | billing user | `?tenant` | `{docs:[{id,code,name,type,level,parent,status,active,children[]}], total}` **[LIVE]** |
| 7 | GET | `/:id/children` | billing user | — | **BROKEN — HTTP 500** `{"errors":[{"message":"Cannot read properties of undefined (reading 'id')"}]}` at `Accounts/index.ts:712` **[LIVE]** |
| 8 | GET | `/:id/ledger` | billing user | — | **BROKEN — HTTP 500**, same TypeError at `Accounts/index.ts:742` **[LIVE]**. Use `GET /api/journal-entries/ledger?account=<id>`. |
| 9 | POST | `/import` | billing user | `{tenant?, rows:[{code,name,type,class?,group?,parent?,normalBalance?,financialStatement?,statementSection?,...}]}` | `{success, created, updated, skipped, errors[]}` **[SRC]** |
| 10 | POST | `/clone-from-parent` | billing user | `{templateId, tenant?, parentId?}` | cloned `gl-accounts` doc **[SRC]**; 400 `templateId is required.`, `Template account not found or inactive.`, `This template belongs to a different parent entity and cannot be cloned here.` |
| 11 | GET | `/export` | billing user | `?tenant` | **CSV text** (not JSON) with header row `code,name,type,class,groupPath,parentCode,normalBalance,financialStatement,statementSection,closingRole,postingAllowed,controlAccount,reconciliationRequired,allowManualPosting,currencyCode,active,status,effectiveFrom,effectiveTo,description` **[LIVE]** |
| 12 | POST | `/backfill-statement-sections` | **super-admin only** | `{apply?:boolean, tenant?, tenantIds?:[], includeTemplates?}` | `{success:true, report}` — dry-run planner unless `apply:true` **[SRC]** |

### 4.1 `gl-accounts` fields (authoritative)

`code` (text), `name` (text, required), `description`, `group → account-groups`,
`parent → gl-accounts`, `level` (number), `type` (select, **required**: `asset|liability|equity|income|expense`),
`class` (select: `cash|bank|other`), `openingBalance` (**deprecated**, superseded by `opening-balances`),
`active` (checkbox), `allowManualPosting`, `normalBalance` (`debit|credit`),
`closingRole` (`none|retained_earnings|accumulated_fund`), `isSystem`,
`status` (`active|inactive|blocked|archived`), `financialStatement` (`balance-sheet|income-statement`),
`statementSection` (16-value select), `postingAllowed`, `controlAccount`, `reconciliationRequired`,
`costCentreRequired`, `branchRequired`, `currencyCode` (default `NPR`), `effectiveFrom`,
`deletedAt`, `sourceTemplateAccount → coa-template-accounts`, `tenant` (**required**).

Protected (integrity endpoint): `code, type, group, parent, class, normalBalance, financialStatement, postingAllowed, controlAccount`.

### 4.2 Statement sections (16)

`current_asset, non_current_asset, contra_asset, current_liability, non_current_liability,
equity_capital, equity_retained_earnings, equity_accumulated_fund, equity_other, income,
contra_income, cost_of_sales, contra_cost_of_sales, operating_expense, other_income, other_expense`.

### 4.3 Account groups — `POST /api/account-groups/seed-defaults`

**super-admin only** → 401 `{"error":"Unauthorized"}`.
Body `{tenant}` → seeds the canonical account-group tree.
Fields: `code`, `name` (required), `type` (required), `parent → account-groups`, `description`,
`sortOrder` (default 0), `level` (default 0), `tenant`.

### 4.4 Account mappings — `GET /api/account-mappings/unmapped`

Query `?tenant=`. Central users resolve the accounting entity and may span parent+branches;
branch users are restricted to their own tenant, else 403 `{"error":"Forbidden"}`.
Response `{docs:[<gl-account>], total}` — only `postingAllowed !== false && active !== false` accounts
without an active mapping. **[SRC]**

### 4.5 COA templates — `POST /api/coa-template-accounts/seed-statement-templates`

Auth required → 401. Response `{success:true, summary}`. **[SRC]**

---

## 5. Journal entries & financial reports — `/api/journal-entries`

### 5.1 Resource

`POST /api/journal-entries` is the **only** general-purpose double-entry write path (see §12.1 for why
documents cannot cover journal vouchers/contra).

```jsonc
// POST /api/journal-entries
{
  "date": "2026-07-17",
  "narration": "Opening cash",
  "status": "posted",              // draft (default) | posted | void
  "isOpenBalanceEntry": false,
  "tenant": 533,
  "fiscalYear": 1006,              // optional; server resolves from date
  "lines": [
    { "account": 2562, "debit": 1500, "credit": 0, "memo": "Cash" },
    { "account": 2563, "debit": 0, "credit": 1500, "memo": "Capital" }
  ]
}
```

Fields: `date` (required), `narration`, `status` (`draft|posted|void`, default `draft`), `isOpenBalanceEntry`,
`postedAt`, `cleared` / `clearedAt` (field access false — server-managed), `lines[]`
(`account → gl-accounts` required, `debit`, `credit`, `memo`), `createdBy`, `tenant` (required),
`fiscalYear`, `referenceDoc → documents`, `closingBatch`, `transferRef`, `createdByUser`.

Line validation errors (`src/utilities/journalValidation.ts`):
`At least one journal line is required.` · `Every journal line needs an account.` ·
`Debit and credit amounts cannot be negative.` · `A journal line cannot have both debit and credit.` ·
`Every journal line needs a debit or a credit amount.` ·
`Journal entry is not balanced: debits X vs credits Y.`

Lifecycle hooks: **posted entries are immutable** (except voiding); **void entries are final**.
Posting is rejected when the fiscal year is `closed` or the date precedes the freeze date:
`The fiscal year <label> is closed — no entries may be posted in this period.` ·
`Entries cannot be posted before the freeze date (YYYY-MM-DD).`

### 5.2 Endpoints

| # | Method | Path | Auth | Params / body | Response |
|---|---|---|---|---|---|
| 1 | GET | `/trial-balance` | billing | `?tenant&fiscalYear&from&to` | `{docs:[{account:{id,name,code,type},debit,credit,balance}],total,hasMore,limit,offset,totals:{debit,credit},balanced}` **[LIVE]** |
| 2 | GET | `/consolidated-trial-balance` | **central** | `?fiscalYear&from&to&branch&includeUnmapped&compare&allowMixedModel` | multi-entity roll-up; non-central → 403 `{"error":"Forbidden"}`; no accounting entity → 400 `{"error":"No accounting entity for user"}` **[LIVE]** |
| 3 | GET | `/consolidated-profit-loss` | **central** | same + `compare` | 403/400 same as above |
| 4 | GET | `/consolidated-balance-sheet` | **central** | same | 403/400 same |
| 5 | GET | `/ledger` | billing | `?account` (**required**) `&tenant&fiscalYear&from&to&limit&offset` | `{docs:[{id,date,narration,status,debit,credit,balance,runningBalance,docId,docNumber,docType}],total,hasMore,limit,offset,closingBalance}` **[LIVE]**; missing account → 400 `{"error":"Missing account parameter"}` |
| 6 | GET | `/profit-loss` | billing | `?tenant&fiscalYear&from&to` | `{income[],cogs[],otherExpense[],incomeTotal,cogsTotal,otherExpenseTotal,limit,offset,totals:{income,cogs,grossProfit,otherExpense,expense,netProfit}}` **[LIVE]** |
| 7 | GET | `/balance-sheet` | billing | `?tenant&fiscalYear&from&to` | `{assets,liabilities,equity,assetsTotal,liabilitiesTotal,equityTotal,limit,offset,totals:{assets,liabilities,equity,liabilitiesEquity},balanced,integrityWarnings[],reconciled}` **[LIVE]** |
| 8 | GET | `/daybook` | billing | `?type=cash\|petty-cash\|sales\|purchase\|journal\|all&tenant&from&to` | `{type,rows,total,hasMore,limit,offset,totals:{debit,credit},closingBalance}` **[LIVE]**; invalid `type` → 400 |
| 9 | POST | `/transfers` | **central** | `{fromTenant,toTenant,amount,fromAccount,toAccount,narration?,date?}` | `{transferRef:"TXF-<base36>", ...}`; non-central → 403 `{"error":"Only central users can post inter-illaka transfers."}`; missing clearing account → `No inter-illaka clearing account for …` (needs `1999` or `billing-settings.interIllakaClearingAccount`) |
| 10 | POST | `/transfers/:ref/void` | **central** | `{remark?}` | reverses the transfer pair |
| 11 | POST | `/:id/void` | billing | `{remark}` (**required**) | `{message:"Entry voided successfully", reversalId}`; missing remark → `A remark is required to void an entry.`; non-posted → 400 `Cannot void entry with status "…". Only posted entries can be voided.` |
| 12 | POST | `/:id/reopen` | billing | — | reopens a void entry; non-posted → 400 `Cannot reopen entry with status "…". Only posted entries can be reopened.` |

Consolidated report entity resolution uses `resolveRequestAccountingEntityId` — a super-admin with no
tenant assignment resolves via `?tenant=` / `x-active-company-id` / tenant cookie. The seeded
super-admin has **no** `tenants[]` row, which is why bare consolidated calls return
`No accounting entity for user` **[LIVE]**.

---

## 6. Documents (vouchers) — `/api/documents`

`DOC_TYPES` (16) with prefixes:

| docType | prefix | posting behaviour |
|---|---|---|
| `sales-quote` | SQ | status-only (draft → confirmed/cancelled); copy-to-invoice |
| `sales-order` | SO | status-only (`orderStatus`, confirm/cancel) |
| `sales-invoice` | SI | posts: Dr AR / Cr revenue + tax legs + Dr COGS / Cr inventory |
| `purchase-order` | PO | status-only |
| `purchase-invoice` | PI | posts: Dr inventory/expense + tax / Cr AP |
| `payment-voucher` | PV | posts: Dr AP (+ TDS payable) / Cr cash-or-bank |
| `receipt-voucher` | RV | posts: Dr cash-or-bank (+ TDS receivable) / Cr AR |
| `credit-note` | CN | posts: sales-return or purchase-return legs (+ restock) |
| `debit-note` | DN | posts: inverse of credit note |
| `petty-cash-voucher` | PC | posts via petty-cash control account |
| `grn` | GRN | posts goods receipt (inventory in, GRN-clearing out) |
| `delivery-challan` | DC | posts goods issue |
| `journal-voucher` | JV | **needs `journalLines[]` — not REST-writable (§12.1)** |
| `contra` | CT | **needs `fromAccount`/`toAccount` — not REST-writable (§12.1)** |
| `membership-receipt` | MR | posts: Dr cash/bank / Cr membership fee account |
| `donation-receipt` | DON | posts: Dr cash/bank / Cr donation account |

### 6.1 Lifecycle

```
draft ──post──▶ posted ──void──▶ void
  │               └──partial-void──▶ posted (+ credit-note)
  └──(orders)──▶ confirmed ──cancel──▶ cancelled
```

Posting is the only thing that creates accounting effects: one `journal-entries` row
(`status: "posted"`, `referenceDoc = <doc id>`) plus `stock-movements` rows. `number` is assigned at
post time from `doc-sequences`.

### 6.2 Endpoints

| # | Method | Path | Body | Response / errors |
|---|---|---|---|---|
| 1 | POST | `/:id/post` | — | 200 `{doc, journalEntry, number, stockMovements}`. 400 `{error}` (e.g. `Only draft documents can be posted.`, `Orders are status-only documents (confirmed, not posted). Confirm the order to lock it, then raise the challan/invoice against it.`), 404 when message contains `not found`, 401 `{error:'Unauthorized'}`, 400 `{error:'Missing document id'}` |
| 2 | POST | `/:id/copy-to-invoice` | `{}` | 200 `{message:'Draft invoice created from quote', invoiceId, netTotal, taxTotal, grossTotal}`; 400 `{error:'Copy failed'}` |
| 3 | POST | `/:id/confirm` | — | 200 `{doc, number}`; 409 `Only sales orders and purchase orders can be confirmed.` / `Only draft orders can be confirmed.`; 404 `{error:'Document not found'}` |
| 4 | POST | `/:id/cancel` | — | 200 `{doc}` |
| 5 | GET | `/orders` | `?side=sell\|buy&status=confirmed&from&to&tenant` | `{side,status,count,totalValue,totalFulfilled,rows:[{…orderStatus,party:{id,name},grossTotal,fulfilled,remaining,fulfilledPct,linked[]}]}`; bad side → 400 `side must be "sell" or "buy"` **[LIVE]** |
| 6 | POST | `/:id/void` | `{reason?}` (default `Full void`) | 200 `{doc, reversal:{id,amount}, reversedLines}`; 409 if not posted |
| 7 | POST | `/:id/partial-void` | `{items:[{itemIndex,quantity,reason?}]}` | 200 `{doc, creditNote:{id,number,amount}, voidedItems}`; 400 `Invalid request body` / `items array is required` / `Invalid itemIndex: N` / `Invalid quantity for item N: must be 1-<lineQty>` / `Partial void failed`; 409 `Only posted documents can be partially voided.` |
| 8 | POST | `/:id/reopen` | — | 200 `{doc}`. Only `posted` documents (`Only posted documents can be reopened.` → 409). **Destructive round-trip**: inside one DB transaction it *deletes* the linked journal entry and all `stock-movements`, then resets `status:'draft'`, `journalEntry:null`, `number:''`, `postedAt:null`, `voidedItems:[]`, `voidedAmount:0`. A closed fiscal year blocks it — 400 `The fiscal year <label> is closed — transactions in this period cannot be reopened. Reopen it in Settings → Fiscal Years first.` 404 `Document not found`; 400 `{error:'Reopen failed'}` |
| 9 | GET | `/aging` | `?side=ar\|ap&asOf&tenant&limit&offset` | `{side,asOf,rows,total,hasMore,limit,offset,parties,totals:{total,buckets:{'0-30','31-60','61-90','90+'}}}` **[LIVE]** |
| 10 | GET | `/donations` | `?from&to&tenant` | `{from,to,total,count,byPurpose:[{key,value}],byMethod:[{key,value}],donors,rows}` **[LIVE]** |
| 11 | GET | `/number/next` | `?type=<docType>` | `{number:"SI-2026-0001"}` **[LIVE]** (BS fiscal year → `SI-2083-84-0001`); missing/bad type → 400 |

### 6.3 Document fields

`docType` (required select), `status` (`draft|posted|void`, read-only), `number` (assigned at post),
`journalEntry → journal-entries`, `narration`, `orderStatus` (`pending|confirmed|cancelled|partial`),
`confirmedAt`, `cancelledAt`, `postedAt`, `voidedItems[]`
`{itemIndex,quantity,reason,reversalEntryId,voidedAt,voidedBy}`, `voidedAmount`,
`referenceTo → documents`, `referenceToDocType`, `netTotal`, `taxTotal`, `taxRate`,
`taxLines[]` `{name,rate,amount,baseAmount,nature}`, `grossTotal`,
`lines[]` `{description,qty,rate,amount,item→items,taxRate,taxAmount,account→gl-accounts}`,
`party → parties`, `date` (required), `fiscalYear → fiscal-years`, `tenant` (required).

### 6.4 Totals engine (server-computed, never trusted from client)

- Line amount = explicit `line.amount` else `qty × rate`.
- Errors: `A document needs at least one line.` · `Every document line needs a positive amount.`
- When `billing-settings.vatEnabled === false`: `taxLines = []`, `taxRate = 0`, `taxTotal = 0`, `grossTotal = netTotal`.
- Legacy single-rate: `taxTotal = net × rate/100`, `gross = net + tax`.
- Multi-tax (`taxLines[]` with `nature`): `inclusive` → `base = line/(1+rate/100)`, `amount = line − base`;
  `additive`/`withholding` → `amount = base × rate/100`;
  `netTotal = Σbase`, `taxTotal = addIncTotal − withheldTotal`, `grossTotal = net + addInc − withheld`.
- Tax resolution errors: `Tax "<name>" on this voucher references an unknown tax type.` ·
  `Tax type "<code>" has no sales|purchase account configured. Configure it in Tax Types before posting.`

---

## 7. Periods, openings, closings, assets

### 7.1 Fiscal years — `/api/fiscal-years`

Fields: `bs_year` (number), `label`, `startDate`, `endDate`, `status` (`active|open|closed`),
`isActive` (checkbox), `tenant`.

Access: create/update/delete require `isCentralUser`; read is central-all, illaka →
`{tenant: {equals: parentEntityId}}`.

`POST /api/fiscal-years/:id/close` — central only.

| Case | Result |
|---|---|
| unauth | 401 |
| unknown id | 404 `{"error":"Fiscal year not found."}` **[SRC]** |
| already closed | 400 `{"error":"This fiscal year is already closed."}` |
| no successor year | 400 `Create the next fiscal year first — it must be BS X → Y …` |
| success | 200 `{message, closedYear, nextYear, …}` — carries balance-sheet balances into the next year's opening balances, zeroes income/expense |

`fiscal-years` is also the FY resolver target: `resolveFiscalYearForDate` looks in the tenant's
accounting entity (branch ⇒ parent), `date` inside `[startDate, endDate]`.

### 7.2 Opening balances — `/api/opening-balances`

**`amount` is directional: positive = debit, negative = credit** — independent of account type.
Never re-sign by account type (liabilities/equity openings are stored negative).

`status` workflow: `draft → approved → posted → reversed` (+ `rejected`).

| # | Method | Path | Auth | Body / params | Response |
|---|---|---|---|---|---|
| 1 | GET | `/for-year` | billing | `?tenant&fiscalYear` | `{docs:[{id,account,fiscalYear,amount,status,postedToJournal,postedJournalEntry,sourceBatch,reversalReason}],total}` **[LIVE]** |
| 2 | POST | `/save-wizard` | billing | `{tenant,fiscalYear,balances:[{account,amount}],confirmReplace?}` | `{message:"Opening balances saved: N accounts, M skipped. Status: draft (not yet posted).", saved, skipped, cleared, clearedCount, ids:{<accountId>:<rowId>}, status:"draft"}`. All-zero submit instead returns `{message:"Cleared N non-posted …", saved:0, cleared:true, clearedCount, ids:{}, status:"draft"}`. Errors: 400 `fiscalYear, tenant, and balances array are required.` / `fiscalYear must be a numeric id.` / `Cannot set opening balances for a closed fiscal year.` / `A posted opening-balance batch already exists for this fiscal year. Use the reversal workflow instead.` / account issues joined (see §7.2.1); 404 `Fiscal year not found.`; **409** `A draft batch already exists for this fiscal year (N records). Set confirmReplace: true to replace it.` |
| 3 | POST | `/approve` | billing + **central** | `{fiscalYear,tenant}` | `{message:"Approved N opening-balance records.", approved, status:"approved"}`; 401 `{"error":"Unauthorized: approver role required."}`; 400 `fiscalYear and tenant are required.` / `No draft opening balances found for this fiscal year.` |
| 4 | POST | `/reject` | billing + **central** | `{fiscalYear,tenant,reason?}` | `{message:"Rejected N …", rejected, status:"rejected"}`; same 400s |
| 5 | POST | `/post` | **admin / super-admin** | `{fiscalYear,tenant}` | `{message:"Posted N opening-balance records as journal entry <id>.", posted, journalId, status:"posted"}`; 401 `{"error":"Unauthorized: poster role required."}`; 400 `Fiscal year not found.`(404) / `Cannot post opening balances for a closed fiscal year.` / `No approved opening balances found for this fiscal year.` / **`Opening balances are not balanced. Debit X ≠ Credit Y (diff Z). Post rejected — post an adjustment journal first.`**; idempotent replay → `{message:"Opening balances already posted.", posted, journalId, status:"posted", alreadyPosted:true}` |
| 6 | POST | `/reverse` | billing | `{fiscalYear,tenant,reason?}` | `{message:"Reversed N … as journal entry <id>.", reversed, journalId, status:"reversed"}`; 400 `No posted opening balances found for this fiscal year.` |
| 7 | GET | `/validate` | billing | `?tenant&fiscalYear` (**required**) | `{balanced,totalDebit,totalCredit,difference,accountCount,statusCounts:{draft,approved,posted,reversed,rejected},unpostedAdded,draftIgnored,partyReconciliation:{receivable:{gl,parties,difference}\|null, payable:{…}\|null},warnings[]}` **[LIVE]**; 400 `{"error":"fiscalYear parameter is required."}` |

Fields: `account`, `fiscalYear`, `amount`, `postedToJournal`, `postedJournalEntry`, `tenant`,
`status`, `createdBy`, `updatedBy`, `approvedBy/approvedAt`, `postedBy/postedAt`,
`reversedBy/reversedAt`, `rejectedBy/rejectedAt`, `rejectionReason`, `reversalReason`,
`sourceBatch`, `closingBatch`.

`POST /post` is **atomic** (single DB transaction): creates the opening JE and flips every approved row
to posted; any failure rolls back. It never absorbs an unbalanced residual.

#### 7.2.1 Wizard account validation (`/save-wizard`, error codes)

Each non-zero line is checked against the target chart before anything is written.
The combined message is `issues[].message` joined by spaces, HTTP 400:

| Code | Message |
|---|---|
| `OPEN-003` | `line N: account is required.` / `line N: GL account #<id> no longer exists.` |
| `OPEN-004` | `line N: non-posting account "<code> — <name>" cannot receive an opening balance. Choose a posting (ledger) account.` |
| `OPEN-005` | `line N: inactive account "<code> — <name>" cannot receive an opening balance.` |
| `OPEN-009` | `line N: account #<id> appears multiple times with conflicting amounts (A vs B). Consolidate it into a single line.` |
| `OPEN-012` | `At least one opening-balance line is required.` / `line N: amount must be a finite number.` / `line N: amount <x> exceeds the maximum allowed opening balance of <MAX>.` / `line N: opening balances can only be set for balance-sheet accounts; "<code> — <name>" is <an income\|an expense> account.` |

Identical duplicate lines collapse; same account with a different amount is rejected.
Income/expense accounts can never receive an opening balance (they are closed through the P&L).


### 7.3 Opening positions composition (report side)

`summarizeOpeningPositions` (`src/utilities/openingPositions.ts`):
- A row whose linked JE is `posted` is counted **exactly once** (through the JE sums) — `postedLinked`.
- A row with status `draft` is **ignored** + warning `Opening balance N (account X) is still a draft and was not included in the opening position.`
- Rows with status `approved` / `posted` but no posted linked JE are added as unposted openings.
- `reversed` rows are ignored (`openingReversedIgnored`).
- Presence of any opening-balances row for a tenant disables the legacy `gl-accounts.openingBalance` field for that tenant.

### 7.4 Closing batches — `/api/closing-batches`

Fields: `parent → tenants` (required), `sourceFiscalYear`, `successorFiscalYear` (both required),
`status` (`pending|in_progress|completed|failed|reversed`), `initiatedBy`, `startedAt`, `completedAt`,
`reversedAt`, `reversedBy`, `expectedBranches[]`, `branchResults[]`
`{branch,branchName,status,error,closingJournalEntry,carriedAccounts,generatedOpeningBalances[],recognizedOpeningBalances[],independentSuccessorOBsPreserved}`,
`generatedJournalEntries[]`, `generatedOpeningBalances[]`,
`reversalReferences[]` `{kind,originalId,reversalId,mirrorId}`, `errors[]`.

| # | Method | Path | Auth | Body / params | Response |
|---|---|---|---|---|---|
| 1 | POST | `/initiate` | **central** | `{sourceFiscalYear, branchIds?}` | closing batch; 401 `{"error":"Unauthorized: central user required."}`; 400 `sourceFiscalYear is required.` / `Could not resolve parent accounting entity.` / `Fiscal year does not belong to the parent accounting entity.` / ``Create the successor fiscal year (BS N) first.`` / `Source fiscal year is already closed.` / `No branches found for parent accounting entity.`; 404 `Source fiscal year not found.`; 409 `Closing is already in progress for this fiscal year.`; idempotent replay → `{message, batch, idempotent:true}` |
| 2 | POST | `/:id/reopen` | **central** | — | `{message:"Reopened closing batch N. Generated records reversed; recognized independent balances preserved.", reversed:true, reversalReferences[]}`; 400 `Only completed batches can be reopened.` / `Reopening blocked: successor-year journal activity exists for branch <name>.` / `…manual/unrelated successor opening balance exists…` / `…successor opening balance N was an independent balance recognized during closing…` / `…successor opening-balance batch exists…` / `…successor-year stock movements exist…`; 404 `Closing batch not found.` |
| 3 | GET | `/readiness` | billing | `?tenant&branch=a,b` | `{generatedAt, ready, mixedModel, modelGroups[], selectedEntities[], entities:[{tenantId,tenantCode,tenantName,tenantSlug,role,parentTenantId,isNonProfit,expectedClosingRole,expectedSection,closingAccount,configuredAccounts[],checks:[{code,ok,detail}],blockers[],warnings[],ready}]}` **[LIVE]**; check codes include `MISSING_CLOSING_ROLE`, `DUPLICATE_CLOSING_ROLE`, `DUAL_CLOSING_ROLE`; 400 `tenant is required.`; 403 `Forbidden: tenant is outside your accounting entity.` / `Forbidden: branch users may only read their own entity.` |

### 7.5 Fixed assets — `/api/fixed-assets`

Fields: `code`, `name` (required), `category`
(`vehicle|equipment|furniture|computer|building|land|other`, default `other`),
`purchaseDate`, `purchaseCost` (required, default 0), `salvageValue` (default 0),
`usefulLifeYears` (required, default 5), `location`, `status` (`active|disposed`, default `active`),
`depreciationRows[]` `{date,amount,journalEntry}` (read-only), `tenant` (required).

Depreciation: straight-line `monthly = (purchaseCost − salvageValue) / (usefulLifeYears × 12)`;
starts the month **after** `purchaseDate`. Each posting creates one JE
`Dr depreciationAccount / Cr accumulatedDepreciationAccount` (from `billing-settings`).

| # | Method | Path | Body / params | Response |
|---|---|---|---|---|
| 1 | GET | `/register` | `?tenant` | `{docs:[{id,code,name,category,location,status,purchaseDate,purchaseCost,salvageValue,usefulLifeYears,accumulatedDepreciation,netBookValue,depreciatedPct}],totals:{cost,accumulatedDepreciation,netBookValue}}` **[LIVE]** |
| 2 | POST | `/:id/depreciate` | `{asOf?}` | `{assetId, postings, entries[], totalAmount, accumulatedDepreciation, netBookValue, updated}`; 400/409: `Asset has no useful life (usefulLifeYears must be > 0).`, `Depreciation accounts are not configured. Set Depreciation Expense and Accumulated Depreciation in Billing Settings.` (409), `Nothing to depreciate for this period.` (409), `Asset is fully depreciated.` (409) |
| 3 | POST | `/depreciation-run` | `{asOf?, dryRun?}` | batch run, one JE per eligible asset; honours `dryRun:true` |
| 4 | POST | `/:id/dispose` | `{disposalDate?, disposalType?, proceeds?, proceedsAccount?, remarks?}` | posts remaining depreciation to the disposal date, then the disposal JE (`gainLoss = proceeds − netBookValue`), sets `status: disposed`; 409 `Asset is already disposed.`; 409 when disposal accounts are unset: `Fixed asset disposal accounts not configured. Set Fixed Asset at Cost, Accumulated Depreciation, and Gain/Loss on Disposal in Billing Settings.` |

---

## 8. Inventory — `/api/items`, `/api/stock-movements`

Valuation method: **weighted average (AVCO)** across all movements per item; opening stock valued at
`purchasePrice`; receipts re-average `(avg × onHand + cost × qtyIn) / (onHand + qtyIn)`; issues at
running `avgCost`.

| # | Method | Path | Params | Response |
|---|---|---|---|---|
| 1 | GET | `/api/items/stock-levels` | `?tenant&limit&offset&search` | `{docs:[{item,onHand,avgCost,value,reorderLevel,belowReorder}],total,hasMore,limit,offset}` |
| 2 | GET | `/api/items/valuation` | `?tenant&from&to&limit&offset` | per-item `{openingQty,openingValue,inQty,inValue,outQty,outValue,closingQty,closingValue,avgCost}` + paging |
| 3 | GET | `/api/items/:id/ledger` | — | `{item:{id,code,name,unit,valuationMethod,...}, rows:[{id,date,docId,docNumber,qtyIn,qtyOut,unitCost,qtyOnHand,avgCost,balanceValue,location}], totals}`; 400 `Missing item id`; 404 `Item not found` |

`stock-movements` fields: `date`, `item`, `doc`, `qtyIn`, `qtyOut`, `unitCost`, `tenant`
(`assignTenant` + `resolveTransactionFiscalYear` run in `beforeValidate`).
Movements are created by document posting — do not hand-write them for inventory that goes through documents.

`tax-types`: `code` (required), `name` (required), `nature` (required:
`additive|inclusive|withholding`), `rate` (required ≥ 0), `salesAccount → gl-accounts`,
`purchaseAccount → gl-accounts`, `active`, `tenant` (required). Negative rate → `Tax rate cannot be negative.`

---

## 9. Setup / seed / destructive data-ops — `/api/data-ops`

All three require `isBillingUser` else 401. Bodies accept
`{tenant?, chartOnly?, seeds?: string[]}`.

Seed keys: `accountGroups, accounts, taxTypes, parties, items, vouchers, members, fiscalYears`.

| # | Method | Path | Effect |
|---|---|---|---|
| 1 | POST | `/cleanup` | removes MCP/test-generated org data (guarded by env flags in the MCP server) |
| 2 | POST | `/seed-demo` | seeds demo dataset |
| 3 | POST | `/reset` | resets tenant accounting data |

Guards **[SRC]**:
- Central users **must** pass an explicit tenant → 400 `A tenant (ilaka) is required. Central users must pass an explicit tenant.`
- Demo seeding disabled → 403 `Demo data is disabled in Billing Settings → Features.`

### 9.1 Accounting-setup dependency order

`tools/api-mcp` must create/verify artefacts in this order — later steps read earlier ones:

```
1. tenant (type illaka under a central parent)            POST /api/tenants
2. account-groups                                         POST /api/account-groups
       └─ POST /api/account-groups/seed-defaults   (super-admin)  | or POST /api/data-ops/seed-demo {seeds:["accountGroups"]}
3. gl-accounts                                            POST /api/gl-accounts
       └─ POST /api/gl-accounts/initialize-chart          (idempotent, canonical)
       └─ POST /api/gl-accounts/seed-defaults             (super-admin legacy alias)
4. tax-types                                              POST /api/tax-types
5. fiscal-years (status active/open)                      POST /api/fiscal-years
6. parties                                                POST /api/parties
7. items (+ stock-movements)                              POST /api/items
8. account-mappings (AR/AP/tax/… control accounts)        POST /api/account-mappings
9. billing-settings global control accounts               PATCH /api/globals/billing-settings
10. opening-balances → approve → post                     §7.2
11. documents (draft → post)                              §6
12. closing-batches                                       §7.4
```

`gl-accounts/initialize-chart` is idempotent and safe to re-run; it reports
`createdAccounts` / `skippedAccounts` / `createdGroups` / `skippedGroups`.

---

## 10. Peripheral accounting endpoints

### 10.1 Bank statements — `/api/bank-statements`

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/import` | `{account, periodStart?, statementDate?, csv? \| rows:[{date,description,amount,reference?}]}` | `{statement, importedRows}`; 400 `Missing account (bank GL account id)`, `CSV parse failed: …`, `No usable rows in the statement.`, `Provide either "csv" (string) or "rows" (array of {date, description, amount}).` |
| POST | `/:id/reconcile` | — | matches unmatched rows to posted JE lines on the same bank account (signed amount, nearest date), marks entries cleared; returns match summary |
| POST | `/:id/create-vouchers` | `{rows:[ids]}` | creates vouchers/receipts for selected statement rows; 400 `Missing statement id`, `Statement not found` (404), `Provide rows to create vouchers for.` |

### 10.2 Expense claims — `/api/expense-claims`

State machine: `draft → submitted → approved → reimbursed` (+ `rejected`).

| Method | Path | Guards | Response |
|---|---|---|---|
| POST | `/:id/submit` | only `draft` | `{doc}`; 409 `Only draft claims can be submitted` |
| POST | `/:id/approve` | only `submitted`, needs a non-zero total | `{doc, journalEntry}`; 409 `Only submitted claims can be approved`, `Claim has no amount` |
| POST | `/:id/reject` | only `submitted` | `{doc}`; 409 `Only submitted claims can be rejected` |
| POST | `/:id/reimburse` | only `approved`; module `expenses` enabled; permission `expense-claims:post` | `{doc, journalEntry}`; 409 `Only approved claims can be reimbursed`; posts `Dr accrued payable / Cr bank` |
| POST | `/bill-to-customer` | `{party}` | sales invoice from approved+reimbursed billable claims; 400 `party is required` |

### 10.3 Recurring schedules — `/api/recurring-schedules`

| Method | Path | Response |
|---|---|---|
| POST | `/:id/run-now` | executes one occurrence now; 400 `Missing schedule id`, `{error: message}` |
| POST | `/tick` | runs all due schedules; returns run summary; 500 `Tick failed` |

### 10.4 Members — `/api/members`

| Method | Path | Response |
|---|---|---|
| POST | `/sync-sheets` | imports members from Google-Sheets configured source; 500 `{error}` |
| POST | `/:id/pay-fee` | membership receipt (uses `billing-settings` membership fee account); 400 `Missing member id`, 404 `Member not found` |

### 10.5 Payroll — `/api/payroll-runs`

`POST /generate`, `POST /:id/validate`, `POST /:id/calculate`, `POST /:id/post`, `POST /:id/release`,
`POST /:id/void`.
Statutory engine (`src/utilities/taxCalculator.ts`): SSF 11 % employee + 11 % employer (basic floor
NPR 7,000), PF 10 % + 10 % only when SSF is off, CIT slabs 1 % ≤ 500k, 15 % 500k–700k, 25 % 700k–2.2M,
25 % > 2.2M, standard deduction NPR 500,000.

### 10.6 Favorites / notifications / events

`POST /api/favorites/sync`, `POST /api/notifications/mark-all-read`, `GET /api/events/cached`.

---

## 11. Global / org endpoints

### 11.1 `GET|PATCH /api/company-configuration`

Body/query: `?tenant=<id>` (or `x-tenant` header, or tenant cookie — **not** `x-active-company-id`).

GET 200 **[LIVE]**:
```jsonc
{
  "tenantId": "533", "source": "company", "canConfigure": true,
  "organisationType": "general",
  "configuration": { … },
  "modules": { … }, "transactions": { … },
  "permissions": { "patterns", "permissions", "roles", "isSuperAdmin", "isCompanyAdmin" },
  "organisationTypes": [ … ], "rolePresets": { … }, "roleLabels": { … }
}
```
Without `?tenant=` → `{"tenantId": null, "source": "defaults", …}` **[LIVE]**.
401 `{"error":"Unauthorized"}`.

PATCH: `{tenantId|tenant?, organisationType?, modules?, transactions?, rolePermissions?, approvalRules?, configPreset?, configVersion?}`.
Errors: 400 `A company is required.` / `Invalid company configuration.`; 403
`You do not have permission to configure this company.`; 500 `{error}`.

### 11.2 `POST /api/company-users`

Body:
```jsonc
{ "tenantId": 533, "email": "user@example.com", "name": "Full Name",
  "password": "min-8-chars", "phoneNumber": "+977…",
  "roles": ["accountant"] }        // or "role": ["accountant"]
```
`COMPANY_ROLES`: `tenant-admin, tenant-viewer, company-admin, accountant, manager, data-entry,
inventory-manager, auditor`.

Responses: 200 created user; 400 `A company is required.` / `Enter a valid email address.` /
`Enter the user's full name.` / `Use a temporary password of at least 8 characters.` /
`Choose at least one company role.`; 401 auth; 403
`You can only add users to a company you belong to.` or `{error, code:"PERMISSION_DENIED"}`;
409 `A user with this email already exists.`
Creates the credential via `req.payload.betterAuth` (not Payload's local auth).

### 11.3 `GET /api/tenants/by-slug/:slug`

Public (no auth). 200 `{id, slug, name, description, coverImage}` **[LIVE]**.

### 11.4 `tenants` fields

`name` (localized), `code`, `pan`, `parent → tenants`, `type` (`central|illaka`, default `illaka`),
`active`, `allowSubCompanies`, `isNonProfit`, `vatEnabled`,
`configuration { organisationType, modules, transactions, rolePermissions, approvalRules, configPreset, configVersion, configUpdatedAt, configUpdatedBy }`,
`description`, `coverImage`, `enabled`, `contactInfo {phone,email}`, `domain`, `gallery[]`,
`slug` (required, indexed), `allowPublicRead`,
`accountGroupsConfigured`, `chartOfAccountsConfigured`, `fiscalYearConfigured`, `accountingReady`,
`location {address,mapUrl,latitude,longitude}`.

Rules: only a **super-admin** may create a parent company (`Only a super-admin can create a parent company.`);
`allowSubCompanies: false` is rejected while children exist; organisation-profile changes
(non-profit / VAT / sub-companies) on a parent are super-admin-only.

### 11.5 `users` fields

`email`, `emailVerified`, `name`, `image`, `phoneNumber`, `gender`,
`role` (global): `user, admin, super-admin, central-treasurer, central-auditor, central-exec,
illaka-chair, illaka-treasurer, illaka-secretary, illaka-accountant, illaka-member-officer, viewer`,
`tenants[]` `{ tenant → tenants, roles[] }`, `fcmTokens[]`, `banned`, `banReason`, `banExpires`,
`enableAPIKey`, `apiKey`.

`users.auth.disableLocalStrategy: true`, `useAPIKey: true`.
Central roles = `super-admin, admin, central-exec, central-treasurer, central-auditor`
(`CENTRAL_ROLES`, `src/access/tenantScoped.ts:13–19`; helper `isCentralUser` at `:32`).
Illaka roles = `illaka-chair, illaka-treasurer, illaka-secretary, illaka-accountant, illaka-member-officer` (`:21–27`).

---

## 12. `/api/sync` — offline batch protocol

`src/app/api/sync/route.ts` (446 lines).

### 12.1 Request

```
POST /api/sync
Headers: x-active-company-id: <tenantId>      (required; middleware copies to x-verified-active-company-id)
Cookie:  session
```
```jsonc
{
  "lastSyncAt": "2026-12-04T12:00:00.000Z",      // optional → triggers pull of changes
  "operations": [                                 // optional, max 100
    { "op": "create", "collection": "journal-entries", "localId": "loc-1", "data": { … } },
    { "op": "update", "collection": "parties", "id": 42, "data": { … } },
    { "op": "delete", "collection": "items", "id": 7 }
  ]
}
```

### 12.2 Response

```jsonc
{
  "serverTime": "2026-12-04T19:00:00.000Z",
  "applied":   [{ "index": 0, "localId": "loc-1", "serverId": 123, "status": "created" }],
  "conflicts": [{ "index": 1, "reason": "Conflict: server version is newer. Discard this change to keep the server version." }],
  "changes":   [{ "op": "update", "collection": "documents", "data": { … } }]
}
```

### 12.3 Rules

- `x-active-company-id` missing → **403** `{"error":"Active company context required. Please select a company first."}`
- unauth → **401** `{"error":"Authentication required"}`
- non-central user using a company outside their tenants → **403** `{"error":"Access denied for this company"}`
- bad JSON → 400 `{"error":"Invalid JSON body"}`
- > 100 ops → 400 `{"error":"Max 100 operations per request"}`
- Allowed collections (17): `documents, journal-entries, parties, items, gl-accounts, account-groups,
  stock-movements, tax-types, members, membership-types, recurring-schedules, expense-claims,
  fiscal-years, tenants, audit-logs, opening-balances, doc-sequences`
  — anything else → conflict `Unauthorized collection: <x>`
- Tenant-scoped collections (15) force `data.tenant = verifiedActiveCompanyId` on create; a mismatched
  `data.tenant` → conflict `Operation targets company X but active company is Y. Cross-company operations are not allowed.`
- update/delete on a tenant-scoped doc owned by another company → conflict
  `Document <id> belongs to company X but active company is Y. Access denied.`
- Unknown op → conflict `Unknown op: <op>`; missing pieces →
  `Missing op or collection`, `Create requires data`, `Update requires id`, `Update requires data`,
  `Delete requires id`
- Update conflict detection: if server `updatedAt` > client `updatedAt` + **5 s** skew tolerance →
  `Conflict: server version is newer.`
- Deleted-but-missing rows are idempotent: status `"already deleted"`
- The whole batch runs in **one DB transaction**; any hard failure rolls back everything and every
  previously-applied index becomes `"Transaction rolled back"` with `applied: []`
- **Echo**: every successful `create` is re-read (depth 1 for `documents`) and appended to `changes` as
  `{op:"update"}` so the client replaces optimistic rows with server totals/number
- Pull (`lastSyncAt`): 14 collections queried for `updatedAt > lastSyncAt`, tenant-filtered, `limit 500`,
  `depth 0`, sorted by `updatedAt`; results appended to `changes` with `op:"update"`
- OPTIONS `/api/sync` → 200, `Access-Control-Allow-Methods: POST, OPTIONS`,
  `Access-Control-Allow-Headers: Content-Type, Authorization`

### 12.4 Critical: sync bypasses business hooks? No.

`processOperation` calls `payload.create/update/delete` with `overrideAccess: true`, so **access control
is bypassed but collection hooks still run**. Document totals/mutations, JE balance validation,
fiscal-year resolution and closed-period rejection therefore still apply inside sync. Sync is *not* a
way to write invalid accounting data.

---

## 13. Known quirks, drift and blocking gaps

### 13.1 Documents schema drift (blocking for JV / contra)

`buildPostingLines` (`Documents/index.ts:600`) reads `doc.journalLines`, `doc.fromAccount`, `doc.toAccount`
and the stale generated schema (`src/payload-generated-schema.ts:2300, 2385, 2388`) still declares
`documents_journal_lines`, `documents.fromAccount`, `documents.toAccount` — **but** the Documents
`fields` array (`Documents/index.ts:2707–2935`) does not define them and `src/payload-types.ts` has no
such properties.

Consequence: `POST /api/documents {docType:"journal-voucher"|"contra", …}` silently drops those fields,
and posting fails / posts an empty set. **Use `POST /api/journal-entries` for journal vouchers and
contra entries** (`POST /api/journal-entries/transfers` for inter-company contra).

### 13.2 Two broken gl-accounts handlers

`GET /api/gl-accounts/:id/children` and `GET /api/gl-accounts/:id/ledger` throw
`Cannot read properties of undefined (reading 'id')` (**HTTP 500**) because they read
`(req as any).params.id` instead of `req.routeParams.id` (`Accounts/index.ts:712` and `:742`).
Workaround: `GET /api/journal-entries/ledger?account=<id>&tenant=&fiscalYear=`.

### 13.3 `x-active-company-id` is not a global tenant selector

Only `/api/sync` enforces it. Everywhere else use `?tenant=`, `x-tenant`, or the multi-tenant cookie.
`GET /api/company-configuration` explicitly ignores `x-active-company-id`.

### 13.4 Seeded super-admin has no tenant assignment

`resolveUserAccountingEntityId` returns `undefined` for the seeded super-admin, so entity-scoped
endpoints (consolidated reports, account-mappings, closing readiness without `?tenant=`) fail closed
with `No accounting entity for user` or require an explicit tenant. Always pass `?tenant=`.

### 13.5 Slug traps

- `gl-accounts`, **not** `accounts`.
- `opening_balance_batches` / `opening_balance_lines` use **underscores**; `/api/opening-balance-batches` → 404.
- `tenants/by-slug/:slug` is a Next.js App Router route (`src/app/api/tenants/by-slug/[slug]/route.ts`), not a Payload collection endpoint.

### 13.6 Error-code asymmetry

Payload-level access denial is **403** with a generic message; custom handler guards are **401**
`{"error":"Unauthorized"}`. Do not infer "unauthenticated" from 401 alone — a signed-in user without the
required *global role* (e.g. non-central calling `opening-balances/post`) also gets 401.

### 13.7 Bearer token asymmetry

`Authorization: Bearer <session token>` works on custom endpoints but breaks `GET /api/users/me`
(`Invalid JWT`). Use `GET /api/auth/get-session` for identity when working token-only.

### 13.8 Live data baseline (test tenant 533 = OBINV, fiscal year 1006)

`documents: 0`, `stock-movements: 0`, `fixed-assets: 0`, `closing-batches: 0`,
`journal-entries: 35`, `opening-balances: 27`, `gl-accounts: 762`, `account-groups: 222`,
`fiscal-years: 28`, `tax-types: 28`, `parties: 9`, `items: 4`, `users: 12`, `tenants: 19`,
`coa-template-accounts: 2395`, `doc-sequences: 10`, `account-mappings: 12`, `audit-logs: 80`.
Any seeding scenario must create documents/assets/schedules from scratch.

### 13.9 No OpenAPI / schema endpoint

Payload 3 does not expose `/api/openapi.json` by default and this app does not add one. Discovery must
go through `/api/<slug>` shapes plus the static knowledge in this document. `payload-types.ts` is the
closest thing to a schema (but is stale in the places noted in §13.1).

---

## 14. Probe cheat-sheet

```bash
# login
curl -sk -c /tmp/cart.jar -X POST https://sysyah.local/api/auth/sign-in/email \
  -H 'Content-Type: application/json' \
  -d '{"email":"aayurtshrestha@gmail.com","password":"SyashaAdmin2026!"}'

# list anything
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/tenants?limit=5&depth=0'

# financial reports (note ?tenant=)
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/journal-entries/trial-balance?tenant=533&fiscalYear=1006'
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/journal-entries/profit-loss?tenant=533&fiscalYear=1006'
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/journal-entries/balance-sheet?tenant=533&fiscalYear=1006'
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/journal-entries/daybook?type=all&tenant=533'

# setup state
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/gl-accounts/balances?tenant=533&fiscalYear=1006'
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/opening-balances/validate?tenant=533&fiscalYear=1006'
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/closing-batches/readiness?tenant=44'
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/company-configuration?tenant=533'

# documents
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/documents/number/next?type=sales-invoice'
curl -sk -b /tmp/cart.jar 'https://sysyah.local/api/documents/aging?side=ar&tenant=533'
```
