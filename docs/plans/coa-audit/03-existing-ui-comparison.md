# 03 — Existing COA UI Comparison (frontend audit)

**Scope:** every COA-adjacent frontend surface in `apps/billing` (pages, components, hooks, libs, routing/nav).
**Method:** static analysis only. No writes, no DB, no server restarts. All routes cited are from `apps/billing/src/App.tsx`.
**Evidence tags:** `V` = verified by reading the code path; `I` = inferred from code (not executed at runtime).
**Baseline facts:** Payload collections `gl-accounts`, `account-groups`, `account-mappings`, `coa-template-accounts`, `coa-template-groups`, `opening-balances`; tenant scoping via `TENANT_SCOPED_COLLECTIONS` (`apps/billing/src/lib/api.ts:74-108`), which includes `account-groups`, `account-mappings`, `gl-accounts`, `opening-balances`.

---

## 1. Surface inventory

### A. Surfaces that create/edit the chart itself

| # | Surface | Route / nav | Intended user | Permission check | Data source & calls | Actions |
|---|---------|-------------|---------------|------------------|---------------------|---------|
| A1 | **Accounts page** (`pages/Accounts.tsx`, 766 L) | `/accounts` (`App.tsx:140` nav, `App.tsx:606` route); no other entry point | Anyone who can open Billing; no role check | **None** in page, modal, or route | `list('gl-accounts', depth:0)` + `list('account-groups', depth:1)` + `/opening-balances/for-year` (`Accounts.tsx:237-263`); seed `POST /data-ops/seed-demo` (`:217-235`); delete `DELETE /gl-accounts/:id` or `/account-groups/:id` (`:383-391`) | Tree/table browse, create/edit account (modal), delete, seed chart, import, export, "Structure & Headings" (CoaSetupModal) |
| A2 | **AccountFormModal** (`components/AccountFormModal.tsx`, 563 L) | Opened only from A1 (`Accounts.tsx:751-763`) | Same as A1 | None | `POST /gl-accounts` / `PATCH /gl-accounts/:id` with `{name,code,description,type,class?:—,group,parent,openingBalance,active,allowManualPosting,tenant}` (`AccountFormModal.tsx:214-241`) | Create/edit account; 4-level class→category→group→subgroup picker; inline "+ Add" buttons are no-ops (`:338-348`, `:377-385`, `:415-423`) |
| A3 | **AccountsTable** (`components/AccountsTable.tsx`, 494 L) | Inside A1 | — | — | Receives `accounts/groups/openings` props; no reads | Dual view `tree`/`table`; own search box (`:159-173`); `usePagination` pageSize 15 (`:107`); Edit/Delete action menu (`:243-256` tree, `:472-486`); tree renders **all** rows while table renders one page (`:212` vs `:264-390`) |
| A4 | **CoaSetupModal** (`components/CoaSetupModal.tsx`, 494 L) | Opened from A1 header button "Structure & Headings" (`Accounts.tsx:591-598`, render `:699-712`) | — | None | Tab `standard`: `POST /data-ops/seed-demo` `{chartOnly:true,seeds:['accountGroups','accounts','taxTypes']}` (`:85-105`); tab `manual`: `POST /account-groups` (`:123-141`) / `PATCH /account-groups/:id` (`:144-163`); GET `/coa-template-groups` sent **with a GET body** (`:69-82`); super-admin `POST /coa-template-groups` with **no body** (`:452`) | Seed standard chart; manually create/edit a *group* only; browse template groups; "Create Account" = `alert('Feature coming soon')` (`:406`); templates "Create" button posts empty body |
| A5 | **AccountGroupModal** (`components/AccountGroupModal.tsx`, 304 L) | Imported and rendered by A1 (`Accounts.tsx:736-748`) but **unreachable** | — | — | `POST /account-groups` for category/group/subgroup (`:122,133,144`) — wrong for group/subgroup; edit PATCHes `/gl-accounts/:id` for non-category levels (`:157`) | Create/edit category/group/subgroup. Dead: `modalState` is only ever `null` (`Accounts.tsx:277,529,735`) |
| A6 | **AccountClassificationForm** (`components/AccountClassificationForm.tsx`, 471 L) | **No route, no import** | — | — | Would POST/PATCH `/account-groups` + `/gl-accounts`; comments claim parity with AccountsTable tree (`:64-73`) | Duplicate, unreferenced implementation of A2's cascade form (`grep` finds only self-references) |
| A7 | **Settings › Chart of Accounts** (`pages/Settings.tsx:2512-2745`) | `/settings` (`App.tsx:174`) → card `id:'coa'` (`Settings.tsx:1371-1376`) | Any settings user | None | `GET /gl-accounts` depth 1 **without tenant query**, `GET /account-groups` depth 0 without tenant, `GET /gl-accounts/balances` (`Settings.tsx:804-819`); `POST/PATCH /gl-accounts` (`:1245-1270`); `DELETE /gl-accounts/:id` (`:1273-1283`) | **Second complete COA CRUD screen**: inline form name/code/type/class/group only (`:2577-2634`), type→group→subgroup→accounts tree (`:1292-1331`), balances per account (`:2713`), import (`:2530-2538`) + `ExportModal defaultCollection="gl-accounts"` (`:3042-3048`) |
| A8 | **Settings › Default Accounts** (`Settings.tsx:2451-2517`) | `/settings` → card `id:'default-accounts'` (`:1366-1370`) | — | None | Reads same `coaAccounts` list; persists to **globals** `billing-settings` via `defAccounts`/`defAccountOrder`, not to `account-mappings` (`:557-560`, `:755`, `:1188-1215`) | Map 14 posting roles (`ACCOUNT_FIELDS`, 14 entries, `:190-205`) to accounts with `AccountSelect`; drag-and-drop reorder |
| A9 | **AccountMappings page** (`pages/AccountMappings.tsx`, 213 L) | `/account-mappings` (`App.tsx:141` nav, `App.tsx:607` route) | — | None | `list('account-mappings', tenantQuery)`, `list('gl-accounts', tenantQuery)`, `list('coa-template-accounts', {})` (**no tenant**), `GET /account-mappings/unmapped` (`:43-61`); `POST /account-mappings` (`:65-90`); `PATCH /account-mappings/:id` status toggle (`:92-101`) | Flat CRUD of source→parent-template mappings, activate/deactivate, shows unmapped-account list (`:202-210`) |
| A10 | **Setup › Opening Balances** (`pages/SetupOpeningBalances.tsx`) | `/opening-balances` (`App.tsx:142` nav, `App.tsx:608` route) | — | None | `GET /gl-accounts`, `GET /opening-balances/for-year` (`:79`), POST/PATCH/DELETE `/opening-balances` (`:203,222,224`) | Per-type flat tables + `SearchBox` (name/code/type, `:325`), auto-balance to equity account 4000/first equity (`:145-169`), empty state links to `/accounts` (`:254`) |
| A11 | **Data Management** (`pages/DataManagement.tsx`, 710 L) | `/data-management` (`App.tsx:164` nav) | Admin-ish but no guard | `demoEnabled` gating for demo seed only | Reset labels/slugs include `gl-accounts`/`account-groups` (`:58,77-78`); demo seed `POST /data-ops/seed-demo`; Import/Export over `ENTITY_REGISTRY` incl. both COA slugs | Wipe/reseed chart, workbook export |

### B. Embedded account pickers (write transactions, never the chart)

| # | Surface | Location | Selector used | Tenant/active filtering | Notes |
|---|---------|----------|---------------|------------------------|-------|
| B1 | **AccountSelect** (`components/AccountSelect.tsx`, 142 L) | Shared | Custom popover, search by name/code, type badge (`:33-46`) | **None** — renders whatever list caller passes; does not filter `active` or `allowManualPosting` | Only genuinely searchable picker in app |
| B2 | Voucher form lines | `pages/VoucherForm.tsx:545` (`useCachedList('gl-accounts',{sort:'name'})`), `components/TransactionLine.tsx:328,436,546,550` | `AccountSelect` | None | `TransactionLine` also reuses `AccountSelect` for **tax types** by faking `{id,code,name,type:'expense'}` (`TransactionLine.tsx:436-440`) |
| B3 | Journal entry | `pages/Journal.tsx:342-366` (`gl-accounts` load `:72`) | Native `<select>`, flat | None | Grid keyboard nav; no search inside select |
| B4 | General Ledger report | `pages/GeneralLedger.tsx:187-200` (load `:56`) | Native `<select>`, flat | None | Deep-link `?account=` (`:64-67`) |
| B5 | Settings default accounts | `Settings.tsx:2494-2499` | `AccountSelect` | None | Reuses `coaAccounts` (depth 1) |
| B6 | Payroll settings accounts | `pages/PayrollSettingsPage.tsx:234-253`, load `:93-97` | Native `<select>`, flat, **all types** | **No tenant query** | 7 statutory keys could be mapped to any account type |
| B7 | Fixed assets disposal | `pages/FixedAssets.tsx:974-990` | Native `<select>` with **no `<option>` children** | n/a | Cascade bug below (D8) |
| B8 | Account Mappings create form | `AccountMappings.tsx:136-158` | Two native selects (accounts, templates) + scope | Accounts tenant-scoped; templates **not** | No filtering by type/class |
| B9 | Consolidated TB filters | `pages/reports/ConsolidatedTrialBalance.tsx:200,227` | Native selects (branch, view mode) | `isCentral` guard `:152` | Properly central-only |

### C. Reports / drill-downs that render COA structure

| # | Surface | Route | Hierarchy presentation | Drill-down | Permission |
|---|---------|-------|------------------------|------------|------------|
| C1 | Trial Balance (`pages/TrialBalance.tsx`, 336 L) | `/trial-balance` | Grouped by account `type` only, flat rows | Inline ledger via `GET /journal-entries/ledger` with `{account, tenant}` (`:78-94`) — **drops fiscalYear/from/to** | None |
| C2 | General Ledger | `/reports/general-ledger` | Flat account selector → entries | — | None |
| C3 | Balance Sheet / P&L | `/reports/balance-sheet`, `/reports/pnl` | Statement lines | Shared `LedgerModal` (`BalanceSheet.tsx:243`, `ProfitLoss.tsx:265`) | None |
| C4 | `LedgerModal` (`components/LedgerModal.tsx`, 156 L) | modal | n/a | `GET /journal-entries/ledger` **with** `fiscalYear/from/to/tenant` (`:52-79`), voucher peek | None |
| C5 | Consolidated Trial Balance | `/reports/consolidated-trial-balance` | Consolidation table + `ConsolidatedSourceAccounts` + `ConsolidatedBranchComparison` | `LedgerModal` (`:288`) | `if (!isCentral)` guard (`:152`) — only COA screen with a real role gate |
| C6 | Consolidated BS / P&L | `/reports/consolidated-balance-sheet`, `.../profit-loss` | Same pattern | — | `centralOnly` nav only; page-level guard not re-verified |

### D. Seeding / import / export

| # | Surface | Mechanism | Slugs/scope |
|---|---------|-----------|-------------|
| D1 | Accounts page seed button | `POST /data-ops/seed-demo` `{chartOnly:false, seeds:[accountGroups,accounts,taxTypes,parties,items,vouchers,fiscalYears]}` (`Accounts.tsx:217-235`) | Full demo data, not chart-only |
| D2 | CoaSetupModal "Apply Standard Structure" | same endpoint `{chartOnly:true, seeds:[accountGroups,accounts,taxTypes]}` (`CoaSetupModal.tsx:85-105`) | Chart + mappings |
| D3 | SetupWizard board | `runSeedSelective(tenantId,[seedKey])` (`lib/dataOps.ts:29,38-48,68`), steps `seed-account-groups`/`seed-accounts` (`pages/SetupWizard.tsx:67-68,1441-1497`), disabled in View-Only (`SeedTableStep.tsx:351-357`) | Per-tenant |
| D4 | SetupWizard quick capital | Finds accounts by **hardcoded codes** 1001/1002/1101/4000/3001 (`SetupWizard.tsx:1042-1090`) | Chart-shape coupling |
| D5 | Accounts page import | `parseImportFile(file,'gl-accounts')` + `validateImportRows` → `ImportPreviewModal` (`Accounts.tsx:651-668,714-726`) | gl-accounts only |
| D6 | Accounts page export | `ExportModal defaultCollection="gl-accounts"` (`Accounts.tsx:714-720`) | gl-accounts only |
| D7 | Settings import/export | same two components (`Settings.tsx:2530-2538,3042-3060`) | gl-accounts only |
| D8 | Data Management workbook | `ENTITY_REGISTRY` incl. `account-groups` (`lib/excel/entities.ts:151`) and `gl-accounts` (`:170`, FK `parent`/`group`) | Both, but no template/opening-balance entities |
| D9 | AI import | `lib/ai/schemas.ts:27` (`gl-accounts`: code/name/type/class/group/openingBalance/active), `:100` (`account-groups`); used by `AIWorkspaceModal`/`SeedTableStep` | Accounts only, no `parent` → AI-imported accounts land flat |

---

## 2. Capability matrix

Legend: **Y** = supported; **P** = partial/quirky; **—** = absent; **D** = dead/unreachable; blank = n/a.

| Capability | A1 Accounts | A7 Settings›COA | A4 CoaSetup | A5 GroupModal | A9 Mappings | A10 Openings | D1/D2 Seeding | B2/B3 Voucher/Journal |
|---|---|---|---|---|---|---|---|---|
| Create account | Y | Y | — (form collects name+code, never POSTs) | D | — | — | Y (via seed) | — |
| Edit account | Y | Y | — | D | — | — | — | — |
| Delete account | Y (confirm) | Y (confirm) | — | D | — | — | — | — |
| Deactivate (`active`) | Y (modal field) | **— no field** | — | — | Y (mapping status) | — | — | — |
| `allowManualPosting` | Y | **— no field** | — | — | — | — | — | — |
| `description` | Y | **— no field** | — | — | — | — | — | — |
| `openingBalance` on account | Y | — | — | — | — | separate collection | — | — |
| `currency` | displayed (`AccountsTable.tsx:229`) but **not editable** | — | — | — | — | — | — | — |
| Create/edit group·category·subgroup | Y (via CoaSetup edit path only) | — (read-only tree) | P (group only, code always `''`) | D | — | — | Y (seed) | — |
| Hierarchy display | Tree by account `parent` + group tree (`AccountsTable.tsx:254-390`) | Tree by **account-group parent** (`Settings.tsx:1292-1331`) | List of starter groups | — | Flat | Flat per type | — | — |
| Search | Own search (name/code/class) `AccountsTable.tsx:85-94`; URL `q/sort` parsed but **inert** (`Accounts.tsx:501-559`) | — | — | — | — | `SearchBox` name/code/type (`:325`) | — | — |
| Filters | view toggle only | — | — | — | status implied | — | — | — |
| Balances column | Y (`/opening-balances/for-year`) | Y (`/gl-accounts/balances`) | — | — | — | — | — | — |
| Ledger drill-down | — | — | — | — | — | — | — | — |
| Import / Export | Y / Y | Y / Y | — | — | — | — | — | — |
| Bulk ops | — | — | — | — | — | — | — | — |
| Template management | P (templates tab lists; create POSTs empty body) | — | P | — | P (template accounts consumed) | — | — | — |
| Account→role mapping | — | Y (globals, 14 roles) | — | — | Y (consolidation) | — | — | — |
| Permission gate | — | — | — | — | — | — | `demoEnabled` (A11), View-Only (D3) | — |
| Empty state | Rich, offers Seed/Configure (`AccountsTable.tsx:114-158`) | Text only (`Settings.tsx:2738-2745`) | — | — | "No mappings"/"None" | Link to `/accounts` | — | — |
| Offline/loading | `Loading accounts…` string, `DataStatus` banner (`Accounts.tsx:676-681`) | fire-and-forget `catch {}` → silent empty (`Settings.tsx:811-819`) | spinner-free | — | Toast only | — | toast | `DataStatus` in voucher |

**Counts:** 21 distinct COA-adjacent surfaces (A1–A11, B1–B9, C1–C6, D1–D9 collapsing shared components); **11 surfaces write** COA-adjacent data; **2 complete COA CRUD screens** (A1, A7); **6 selector implementations** (B1–B7, plus B8 native pair); **3 unrelated "mapping" concepts** (A8, A9, B6).

---

## 3. Findings

### 3.1 Two complete, divergent COA management screens (highest-impact duplication)

`pages/Accounts.tsx` (A1) and `pages/Settings.tsx` §`coa` (A7) both do full account CRUD against `gl-accounts`, with **different field sets, different hierarchy models, different data depths, and different error behaviour**:

| Aspect | Accounts (A1/A2) | Settings (A7) |
|---|---|---|
| Edit fields | name, code, description, class→category→group→subgroup cascade, openingBalance, active, allowManualPosting (`AccountFormModal.tsx:214-241,289-470`) | name, code, type, class, group (`Settings.tsx:2577-2634`) |
| Group field semantics | `group` = category (level-0 account-group) **and** `parent` = account id (`AccountFormModal.tsx:220-236`) | `group` = account-group by type (`Settings.tsx:1301-1306`) |
| Read depth | `gl-accounts` depth **0** (`Accounts.tsx:242`) | depth **1** (`Settings.tsx:808`) |
| Tenant scoping on read | `...tenantQuery` (`Accounts.tsx:242-247`) | **no tenant query** (`Settings.tsx:808-810`) |
| Hierarchy render | account `parent` tree + heading tree (`AccountsTable.tsx:254-390`) | account-group tree, `ungrouped` bucket (`Settings.tsx:1292-1331`) |
| Selector widgets | native `<select>` | `SearchSelect` (`Settings.tsx:2591-2634`) |
| Error handling | inline error banner (`Accounts.tsx:670-674`) | silent `catch {}` → looks empty/non-critical (`Settings.tsx:811-819`) |
| Opening balance source | `/opening-balances/for-year` (FY-scoped) | `/gl-accounts/balances` (no FY) |
| Per-account balance shown | opening only | live balance (`:2713`) |

Result: the same account edited in the two screens can lose classification context, and their balance columns legitimately disagree (openings vs live balances).

### 3.2 Account, group, template and mapping management are mixed together

- **A1 + A4 + A5 in one page:** the Accounts page hosts account CRUD (A2), group/heading CRUD (A4 manual tab + A5), chart seeding (D1), template browsing (`CoaSetupModal.tsx:69-82`), and "Create Account" inside the *group* dialog that only opens an `alert` (`CoaSetupModal.tsx:406`). Tab names (`standard | manual | templates`, `:50`) mix three lifecycle stages in one modal.
- **A7 mixes role mapping and chart:** Settings card list puts `default-accounts` (`Settings.tsx:1366`) and `coa` (`:1371`) as siblings; both read the same `coaAccounts` state, and the default-accounts form is a *mapping* surface rendered inside the chart screen's file. User-facing consequence: two ways to "configure the chart" that look equivalent in the same settings UI.
- **A9 mixes mapping CRUD with template + unmapped triage:** one page renders create-mapping form, mapping table, and unmapped-account list (`AccountMappings.tsx:131-210`), and reads `coa-template-accounts` with no tenant filter (`:49`) while everything else in the page is tenant-scoped.
- **Template management is scattered and non-functional:** template *groups* are listed in `CoaSetupModal` (A4) with a `GET`-with-body call (`:69-82`), a creation button that `POST`s no body (`:452`), and no UI anywhere for `coa-template-accounts` CRUD — yet A9 expects those records to exist.

### 3.3 Hierarchy rendering inconsistencies (same data, five presentations)

1. `AccountsTable` tree: **type → account-group (recursive) → accounts nested by `parent`** (`AccountsTable.tsx:254-390`).
2. `AccountsTable` table view: **flat, paginated 15/page**, group shown as a column (`:186-256`).
3. `Settings` COA: **type → account-group (recursive) → accounts by `group`**, plus an "Ungrouped" bucket (`Settings.tsx:1292-1331,2638-2740`).
4. `SetupOpeningBalances`: **type → flat rows**, searchable, no groups (`:325-430`).
5. `TrialBalance` / `GeneralLedger` / `AccountMappings`: **flat lists** (`TrialBalance.tsx:96-101`, `GeneralLedger.tsx:187-200`, `AccountMappings.tsx:180-198`).

Consequences (V): an account can appear under a different heading in Accounts vs Settings (parent-based vs group-based); depth-2 account-groups render in Settings but are *not* headings in `AccountsTable`'s account tree; the table view cannot show hierarchy at all.

### 3.4 Terminology drift

| Concept | Terms actually used | Location |
|---|---|---|
| Top classification | `class` / `type` / "Account Class" / "account type" / "Account Heading (Group)" | `lib/types.ts:75-88`, `AccountFormModal.tsx:296-310`, `CoaSetupModal.tsx:200,282`, `Settings.tsx:2591` |
| Level-0 group | "Category", `formCategory`, "heading" | `AccountFormModal.tsx:313`, `Accounts.tsx:134-164`, `CoaSetupModal.tsx:283` |
| Level-1 account | "Account Group", `formGroup`, "Subheading (Account)" | `AccountFormModal.tsx:353`, `CoaSetupModal.tsx:312` |
| Level-2 account | "Subgroup", `formSubgroup` | `AccountFormModal.tsx:391` |
| Same word "group" for 3 things | `account-groups` record; "Account Group" = a root *account*; "group" query on accounts | `AccountFormModal.tsx:192-205,230` |
| Mapping | "Account Mappings" (consolidation), "Default Accounts" (posting roles), payroll "Accounts" | `App.tsx:141`, `Settings.tsx:1366`, `PayrollSettingsPage.tsx:224-253` |
| Seeding | "Seed Demo Data" (A1 button) vs "Seed Recommended Chart" (empty state) vs "Apply Standard Structure" (A4) vs "Seed sample data" (SetupWizard) — four labels for the same endpoint family | `Accounts.tsx:574`, `AccountsTable.tsx:134`, `CoaSetupModal.tsx:276`, `dataOps.ts:47-48` |

Also: A1/A2/A4/A5/A9 are **hardcoded English**; A7 uses `t()` keys; A9 has no i18n at all. Same feature, three i18n postures.

### 3.5 Create/edit workflow differences for the same fields

| Field | A1/A2 modal | A7 Settings inline form | Where else |
|---|---|---|---|
| code | text, optional | text, optional | import/AI, seed |
| name | required | required | — |
| type | native select, resets category/group/subgroup (`AccountFormModal.tsx:301-310`) | `SearchSelect`, clears group on type change (`Settings.tsx:2591-2614`) | seed |
| class (other/cash/bank) | **absent** (`AccountFormModal.tsx:225-236`) | present (`Settings.tsx:2617-2630`) | `VoucherForm` filters `class==='bank'/'cash'` (`:867-868`) |
| description | yes | no | AI import model |
| openingBalance | yes (writes `gl-accounts`) | no | `opening-balances` collection (A10) is the canonical store |
| active / allowManualPosting | yes | no | no other editor |
| group | category-level, mandatory cascade | any account-group | — |
| parent | implicit (group/subgroup account ids) | **not settable** | AI import has no parent |

So **no single form can produce a complete account**: A2 cannot set `class`, A7 cannot set `active/allowManualPosting/description/openingBalance/parent`. Accounts needing `class` (bank/cash used by voucher filters) can only be classified in Settings, and can only be deactivated in Accounts.

### 3.6 Selector inconsistency (six implementations)

`AccountSelect` (B1, searchable, type badges) is used only in voucher lines, `TransactionLine` item modal, and Settings defaults (B2, B5). Native flat `<select>` is used in Journal (B3), General Ledger (B4), Account Mappings (B8), Payroll (B6), Fixed Assets (B7). Settings COA uses a fourth widget, `SearchSelect` (`:2591`). `TransactionLine.tsx:436-440` abuses `AccountSelect` to render tax types by fabricating `Account` objects. None of the selectors filter `active === false` or `allowManualPosting === false`, so deactivated/non-posting accounts remain selectable in every posting path (V by absence of filters in `AccountSelect.tsx:33-46` and call sites).

### 3.7 Three unrelated "mapping" concepts — no shared model or UI

| Concept | Store | Editor | Consumed by |
|---|---|---|---|
| Consolidation mapping (branch account → parent template account) | `account-mappings` collection | A9 flat form (`AccountMappings.tsx:65-90`) | Consolidation reports |
| Posting-role defaults (AR/AP/revenue/tax/cash/bank/…) | `billing-settings` globals (`defAccounts`, 14 keys) | A8 drag list (`Settings.tsx:2451-2517`) | All posting flows |
| Payroll statutory accounts (7 keys) | `payroll-settings` globals | B6 (`PayrollSettingsPage.tsx:234-253`) | Payroll posting |

Three stores, three permission models, three selection widgets, zero cross-links. A "template account" exists only for concept 1; A8 and B6 both mean "which GL account posts here" but share no code.

### 3.8 Permission handling differences

- **No route-level guards** for `/accounts` (`App.tsx:606`), `/account-mappings` (`:607`), `/opening-balances` (`:608`) — any authenticated billing user reaches them by URL, even if hidden.
- Sidebar filtering only knows `feature` and `centralOnly` (`components/ui/AnimatedSidebar.tsx:327-330`); viewer/illaka role never hides Accounts or Account Mappings. `restricted` is computed (`App.tsx:297`) but only affects company selection.
- Write UI is never gated: New/Delete/Import/Export/Seed/"Structure & Headings" buttons render for viewers too (`Accounts.tsx:565-607`, `AccountMappings.tsx:159`, `Settings.tsx:2527-2541`). Only seeding has two exceptions: `demoEnabled` (A11) and SetupWizard's View-Only disable (`SeedTableStep.tsx:351-357`).
- Server-side protection is acknowledged but not mirrored in UI: delete relies on server rejection with message surfaced (`Accounts.tsx:386-391`).
- Consolidated reports are the only COA-adjacent surfaces with a real gate (`ConsolidatedTrialBalance.tsx:152`).

### 3.9 Import/export asymmetry

Same two components are wired in two places (`Accounts.tsx:714-726`, `Settings.tsx:2530-2538,3042-3060`), but: Accounts import validates rows first and shows row errors (`:661-662,721`); Settings import passes `collection/docs` **without** `rowErrors` (`:3050-3057`). Both export only `gl-accounts`; no export for groups, mappings, templates, or opening balances. Data Management's workbook covers groups+accounts (`lib/excel/entities.ts:151,170`) — a third import/export path with different capabilities.

### 3.10 Loading / empty / offline states

| Surface | Loading | Empty | Offline behaviour |
|---|---|---|---|
| A1 | `Loading accounts…` + `DataStatus` (`:676-681`) | Rich CTA card (`AccountsTable.tsx:114-158`) | `DataStatus` banner, writes queued to outbox via `api()` |
| A7 | `Loading…` text (`Settings.tsx:2522`) | Text + "Import"/seed hint (`:2738-2745`) | Silent: `catch {}` makes failure indistinguishable from empty |
| A9 | `<p>Loading…</p>` then table | "No mappings" / "None" | Toast on failure only |
| A10 | none | Link to `/accounts` (`:254`) | No offline banner |
| A4 | Text swap in buttons (`Configuring…`) | n/a | Errors inline |

`Settings.loadCoa` swallowing errors (`Settings.tsx:804-819`) is the sharpest UX inconsistency: a permissions/tenant failure there silently renders an empty chart, while the same failure on A1 shows an error banner.

### 3.11 Responsive behaviour

- `AccountsTable` tree/table wrapped in `overflow-x-auto` with `min-w-[760px]` table (`AccountsTable.tsx:197-198`) and `Accounts.tsx:683`; no card/stacked fallback on narrow screens.
- `AccountFormModal` grid collapses `grid-cols-1 → sm:grid-cols-2 → lg:grid-cols-4` (`AccountFormModal.tsx:295`) but the class→category→group→subgroup rows use `flex-col sm:flex-row` (`:315`), so on phones the "+ Add" buttons stack under each select.
- `CoaSetupModal` is a fixed `max-w-lg` dialog with 3-column grids (`CoaSetupModal.tsx:167-260`) and no scroll handling; small screens truncate.
- `AccountMappings` and `Settings` COA table/tree are plain desktop tables (no responsive rules).
- Landscape/overflow: Settings COA tree indents by depth; deep trees overflow horizontally with no scroll container (`Settings.tsx:2638-2740`).

### 3.12 Dead code and duplicated components

| Item | Evidence | Status |
|---|---|---|
| `AccountClassificationForm.tsx` (471 L) | no imports anywhere (`grep` self-only) | Dead duplicate of A2 |
| `hooks/useAccountSelection.ts` (139 L) | no imports; manages selected **company**, not accounts | Dead, misnamed |
| `AccountGroupModal` (304 L) | rendered behind `modalState` that is only ever `null` (`Accounts.tsx:77,277,529,735`) | Unreachable |
| `Accounts.tsx` inline form block (~L32-L530): `emptyForm`, `form`, `saving`, `editing`, `selectedGroupId`, `save()`, `parentOptions`, `accountDepth`, `typeLabels`, `categoryChildCounts`, `groupChildCounts`, `subgroupChildCounts`, `handleClassChange/…`, `handleModalSuccess` branch | `save` defined once, never referenced (`:353`); `selectedGroupId` only used by it (`:212`); tree badge counts computed then dropped | Dead ~300 L + 4 `console.log` debug lines (`:455,464,480,497`) |
| URL state on A1 | `useSortSearch` returns `query/sort/toggleSort/visible`, only `syncToUrl` wired; `visible` never passed to `AccountsTable` (`:539,556-559,684-695`) | `?q=`/`?sort=` silently inert |
| `CoaSetupModal` group form fields `accountName`/`accountCode` | collected (`:322-352`) but no request uses them | Dead inputs |
| Duplicate `Pagination` blocks | one inside the empty-state return (`AccountsTable.tsx:147-153`), one under the tree (`:397-402`) | Second renders a page bar for unpaginated trees |

### 3.13 Static defects with user-visible impact

| ID | Tag | Defect | Evidence |
|---|---|---|---|
| BUG-1 | V/I | **Create-account group dropdowns are empty on `/accounts`**: page loads accounts at `depth:0` (`Accounts.tsx:242`), but `AccountFormModal` builds group/subgroup options only from object-valued `group`/`parent` (`AccountFormModal.tsx:192-205,357-410`), so fresh accounts can never get a `group` (parent) beyond the category; child badges always `0` | as cited |
| BUG-2 | V | `CoaSetupModal` early-returns before hooks (`if (!isOpen) return null`, `:48`, hooks from `:50`), so closing the modal changes hook count | `CoaSetupModal.tsx:48-62` |
| BUG-3 | V | Group-edit mode initialises via `useState(() => …)` (`CoaSetupModal.tsx:111-118`) instead of an effect → `groupToEdit` only applied on first mount; later edits show stale/blank name. `groupCode` is derived, non-editable (`:163`) | as cited |
| BUG-4 | V | `AccountGroupModal` PATCHes `/gl-accounts/:id` for group/subgroup levels (`:157`) | as cited |
| BUG-5 | V | Manual-create tab in `CoaSetupModal` never creates the account it collects (`:123-141`), always sends `groupCode: ''` (`:163`) | as cited |
| BUG-6 | V | `AccountFormModal` save derives `group` from category but `parent` from group/subgroup, and on edit falls back to the old `initialData.parent` (`:220-236`) → editing an account whose `group` is a level-2 account-group can assign `parent` = an **account-group id** | I |
| BUG-7 | V | Template tab: `GET` sent with a JSON body (`CoaSetupModal.tsx:69-82`); create button `POST`s `/coa-template-groups` with no payload (`:452`); "Create Account" only alerts (`:406`) | as cited |
| BUG-8 | V | Fixed-assets disposal proceeds `<select>` has no options (`FixedAssets.tsx:974-990`) → disposal cannot choose an account and the submit button stays disabled (`:1017`) | as cited |
| BUG-9 | V | Wrong collection slug `'accounts'` (not `gl-accounts`) at `TransactionHealth.tsx:57` and `TaxReconciliation.tsx:90`; both are inside `Promise.all`, so the whole report fails to load | as cited |
| BUG-10 | V | Settings COA reads `gl-accounts`/`account-groups` without tenant query (`Settings.tsx:808-810`) → wrong-tenant or empty chart depending on server defaults | I |
| BUG-11 | V | Trial Balance drill-down omits `fiscalYear/from/to` (`TrialBalance.tsx:82-85`) while `LedgerModal` includes them (`LedgerModal.tsx:58-69`) → two ledger views for the same account can disagree | as cited |
| BUG-12 | V | `AccountsTable` search/pagination mismatch: search text says "N of M accounts" but tree view ignores `pageRows` and renders all; footer page bar counts paginated rows | `AccountsTable.tsx:107,164,212,264-390,397-402` |
| BUG-13 | V | AI import schema for `gl-accounts` has no `parent` (`lib/ai/schemas.ts:27`) but importer writes `group` → AI-imported charts are flat, and `AccountsTable` tree shows them as headed-but-childless | I |

---

## 4. Shared vs separate component assessment

| Concern | Current state | Audit assessment |
|---|---|---|
| Account CRUD form | Two independent implementations (A2 modal vs A7 inline) with disjoint field coverage | **Should be one form** (superset of both field sets) rendered by both routes |
| Account picker | 6 widgets, 1 searchable | **Should be one** `AccountSelect` used everywhere (plus a native fallback only where a11y demands) |
| Chart hierarchy renderer | 5 presentations, 3 tree algorithms (`AccountsTable` parent-tree, `Settings` group-tree, `CoaSetupModal` starter list) | **Should be one** tree model with a documented canonical parent/group rule; table view as its projection |
| Group/category editor | A4 (working-ish), A5 (dead), A2 inline (no-ops), `AccountClassificationForm` (dead) | **One** editor; the other three should be deleted after consolidation |
| Mapping editors | 3 stores/3 UIs | Keep stores separate (different domains) but unify “pick a GL account for a purpose” widget |
| Import/export | 3 paths (A1, A7, A11) with different validation | **One** path with row-error reporting; group/template/opening-balance entities added once |
| Seeding | Same endpoint, 4 labels, 2 option sets (`chartOnly` false vs true) | **One** labeled action + one documented `seeds` preset per intent |
| Permission guard | None on 3 routes; only consolidated reports gated | Shared `RequireRole`/capability check before rendering write controls |

**Mixing verdict (explicit):** account, template, group, and mapping management **are mixed** in (a) `pages/Accounts.tsx` + `components/CoaSetupModal.tsx` — chart seeding, group CRUD, account CRUD, template browsing, and a broken template-create button all in one page/modal chain (`App.tsx:140`; `Accounts.tsx:591-598,699-712`; `CoaSetupModal.tsx:50,69-82,406,452`); (b) `pages/Settings.tsx` — chart CRUD and posting-role mapping as sibling cards sharing one account list (`Settings.tsx:1366-1376,2451-2517,2512-2745`); (c) `pages/AccountMappings.tsx` — consolidation mapping CRUD + unmapped triage + untemplated template collection read (`AccountMappings.tsx:43-61,131-210`). Template management itself has **no dedicated UI**.

---

## 5. Evidence index

Routing/nav/permissions
- `apps/billing/src/App.tsx:140-142` COA nav items; `:151-153` centralOnly report items; `:297` `restricted` computation; `:606-608` COA routes (unguarded); `:164` `/data-management`; `:174` `/settings`
- `apps/billing/src/components/ui/AnimatedSidebar.tsx:327-330` nav filter (`feature`, `centralOnly` only)
- `apps/billing/src/pages/reports/ConsolidatedTrialBalance.tsx:152` central guard

Accounts page chain (A1–A5)
- `apps/billing/src/pages/Accounts.tsx:217-235` demo seed; `:237-263` load (depth 0 + tenant + `/opening-balances/for-year`); `:265-268` reload deps; `:270-282` openNew; `:284-346` startEdit hierarchy walk; `:348-351` handleEditGroup; `:353-381` dead save; `:383-391` remove; `:501-559` URL sort/search (inert); `:561-668` header buttons + hidden import input; `:680-697` loading + AccountsTable render; `:699-726` CoaSetup/Export/Import modals; `:735-748` dead AccountGroupModal render
- `apps/billing/src/components/AccountFormModal.tsx:181-212` derived group lists; `:214-249` submit body/url; `:289-470` cascade UI; `:338-348,377-385,415-423` no-op "+ Add"; `:255` `if (!isOpen) return null`
- `apps/billing/src/components/AccountsTable.tsx:46` search state; `:85-107` filter/pagination; `:114-158` empty state CTAs; `:159-173` header+search; `:186-256` table view; `:254-390` tree; `:397-402` tree pagination bar; `:472-486` action menu
- `apps/billing/src/components/CoaSetupModal.tsx:15-24` starter groups; `:48-62` hooks-after-return; `:50` tabs; `:63-82` GET-with-body templates; `:85-105` standard seed; `:111-118` misused useState init; `:123-163` manual create/edit (group only, `groupCode`); `:200-260` manual tab; `:276-296` standard tab UI; `:312-352` unused account fields; `:406` alert; `:452` empty template POST
- `apps/billing/src/components/AccountGroupModal.tsx:122,133,144` POST slugs; `:157` edit PATCH slug bug
- `apps/billing/src/components/AccountClassificationForm.tsx:13,64-73,74` unreferenced duplicate

Settings (A7/A8) + mapping (A9) + openings (A10)
- `apps/billing/src/pages/Settings.tsx:190-205` ACCOUNT_FIELDS (14); `:549-560` COA state; `:804-819` loadCoa (no tenant, silent errors); `:1244-1283` COA CRUD; `:1292-1331` coaTreeFor; `:1366-1376` cards; `:2451-2517` default accounts; `:2512-2745` COA section incl. form `:2577-2634`, tree `:2638-2740`, empty `:2738-2745`; `:3042-3060` export/import modals
- `apps/billing/src/pages/AccountMappings.tsx:43-61` load; `:65-90` create; `:92-101` toggle; `:115-125` validation warnings; `:131-163` create form; `:165-200` table; `:202-210` unmapped list
- `apps/billing/src/pages/SetupOpeningBalances.tsx:79` for-year read; `:145-169` equity auto-balance; `:203-224` delete/patch/post; `:254` empty-state link; `:325` SearchBox

Pickers and embedded writes
- `apps/billing/src/components/AccountSelect.tsx:8-14,33-46` props/filtering (no active filter)
- `apps/billing/src/pages/VoucherForm.tsx:545` cached account list; `:867-868` `class` filters
- `apps/billing/src/components/TransactionLine.tsx:328,436-440,546,550` AccountSelect + fake tax-type reuse
- `apps/billing/src/pages/Journal.tsx:72,342-366` native flat select
- `apps/billing/src/pages/GeneralLedger.tsx:56,64-67,187-200` account select + deep link
- `apps/billing/src/pages/FixedAssets.tsx:974-990` option-less select; `:1017` disabled submit
- `apps/billing/src/pages/PayrollSettingsPage.tsx:52-73,93-97,234-253` payroll mappings (no tenant query)
- `apps/billing/src/pages/TrialBalance.tsx:49,78-94` inline ledger drilldown (missing FY/period params)
- `apps/billing/src/components/LedgerModal.tsx:52-79` shared drilldown (FY/period-aware); `:153` voucher peek
- `apps/billing/src/components/ConsolidatedBranchComparison.tsx:1-60`, `ConsolidatedSourceAccounts.tsx:1-65` consolidation renderers

Seeding/data ops/import/export
- `apps/billing/src/lib/dataOps.ts:29,38-48,68` seed keys/slugs
- `apps/billing/src/pages/SetupWizard.tsx:67-68,254-260,367-384,419-434,1042-1090,1441-1497` COA steps, counts, hardcoded account codes, seed tables
- `apps/billing/src/pages/SetupWizard/components/SeedTableStep.tsx:202,259,351-357` selective seed, AI model default, View-Only disable
- `apps/billing/src/pages/DataManagement.tsx:58,77-78` reset labels/slugs
- `apps/billing/src/lib/importExport.ts:585-586,103,1348` collection inference + hierarchy import
- `apps/billing/src/lib/excel/entities.ts:151,170` registry entries
- `apps/billing/src/lib/ai/schemas.ts:27,100` AI field sets (no parent)
- `apps/billing/src/lib/api.ts:74-108` tenant-scoped collections; `:11-20` collection nouns (toasts)
- `apps/billing/src/lib/prewarm.ts:41-43` prewarm scoping (accounts tenant-scoped, groups not)

Dead code
- `apps/billing/src/hooks/useAccountSelection.ts:15,139` unused, misnamed
- `apps/billing/src/pages/TransactionHealth.tsx:57` and `apps/billing/src/pages/TaxReconciliation.tsx:90` wrong slug `'accounts'`
- `apps/billing/src/pages/Accounts.tsx:455,464,480,497` leftover `console.log` debug logging in handlers

---

## 6. Not verified / open questions

1. Whether `Settings.loadCoa` without `tenant` returns another branch's accounts in practice (depends on server-side tenant middleware) — **I**.
2. Whether `POST`/`PATCH` outbox replay masks the BUG-1 empty-group state (writes appear to succeed optimistically before server rejection) — **I**.
3. `ConsolidatedBalanceSheet` / `ConsolidatedProfitLoss` page-level role guards (only nav `centralOnly` confirmed) — not inspected beyond imports.
4. Actual visual/mobile breakpoints (no browser run per audit constraints).
5. Whether `coa-template-accounts` records exist in seeded data, which decides if A9's template dropdown is empty in practice.
