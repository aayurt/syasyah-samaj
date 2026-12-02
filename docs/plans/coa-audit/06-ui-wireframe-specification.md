# 06 — Unified Chart of Accounts: UI Wireframe Specification

**Status:** Specification only. No UI code has been changed by this audit.
**Date:** 2026-12-02
**Depends on:** `05-proposed-unified-coa-architecture.md` (architecture, permissions, component map).
**Design language:** existing `apps/billing` Tailwind/LiquidButton patterns; `Masters → Chart of Accounts` module with four tabs and sub-routes.

This document is intentionally concrete enough to implement without further design decisions. Copy strings are proposals; keep them short and stable so i18n keys can be added later.

---

## 1. Navigation and route map

```
Masters
  ├─ Chart of Accounts        → /accounts           (Accounts tab, default)
  ├─ Opening Balances         → /opening-balances   (unchanged, cross-linked)
  └─ Membership Types         → /membership-types   (unchanged)
```

- Remove **Account Mappings** from Masters; `/account-mappings` redirects to `/accounts/mappings` (keeps query string).
- **Settings → Chart of Accounts section** (currently a second inline GL-account CRUD at `Settings.tsx` L2512-L2745) becomes a summary card: account/heading counts + "Manage chart" link to `/accounts`. The **Default posting accounts** mapping list stays in Settings (it is a different concept: `BillingSettings` defaults, not consolidated mappings) and is renamed "Default posting accounts" so users stop confusing it with the Mappings tab.
- Tabs are sub-routes, not local state:
  - `/accounts` → Accounts
  - `/accounts/groups` → Groups
  - `/accounts/templates` → Templates (hidden when no capability)
  - `/accounts/mappings` → Mappings (hidden when no capability)
- Tab-local URL state: `q` (search), `sort`, `dir`, `type`, `class`, `status`, `classified` (complete/missing), `group`, `page`. Use `useSearchParams` like `Accounts.tsx` L501-L520 today.
- Keep the global `IllakaSwitcher` (company scope) and `FiscalYearSwitcher` in the existing top bar. The COA module does **not** add a second tenant picker.

### 1.1 Tab visibility by role (UI only; server is authority)

| Role | Accounts | Groups | Templates | Mappings |
|---|---|---|---|---|
| super-admin | ✅ | ✅ | ✅ (write) | ✅ |
| admin | ✅ | ✅ | ✅ (read) | ✅ |
| central-exec / central-treasurer / central-auditor | ✅ | ✅ | ✅ (read) | ✅ |
| viewer | ✅ (read-only) | ✅ (read-only) | — | — |
| illaka roles | ✅ (own scope) | ✅ (own scope) | — | — (read-only mapping status in account details only) |

When a user with no capability reaches a hidden tab URL directly, render the module shell and a **Permission panel** ("You do not have access to Account Mappings. It is managed at the parent company level.") instead of a raw 403/blank screen. Do not query the protected collection in that case.

---

## 2. Module shell

```
┌───────────────────────────────────────────────────────────────────────────────┐
│  Masters / Chart of Accounts                                   [?] [Guide]    │
│  Chart of Accounts                             Company: [SYAS-01 · Parent ▾]  │
│  Accounts, headings, parent templates and consolidation mappings in one place. │
│                                                                               │
│  ┌ Accounts 627 ┐ ┌ Groups 61 ┐ ┌ Templates 108 ┐ ┌ Mappings 26 ┐             │
│  └──────────────┘ └───────────┘ └───────────────┘ └─────────────┘             │
├───────────────────────────────────────────────────────────────────────────────┤
│  [tab toolbar]                                                                │
│  [tab content]                                                                │
└───────────────────────────────────────────────────────────────────────────────┘
```

- Header title: **"Chart of Accounts"** on every tab (`document.title` = `Accounts · Chart of Accounts` etc.).
- Subtitle changes per tab:
  - Accounts: "Accounts and headings for {scope}."
  - Groups: "Headings that classify accounts for {scope}."
  - Templates: "Parent-level reference accounts used by branch accounts and mappings."
  - Mappings: "Link branch accounts to parent template accounts for consolidated reporting."
- `AccountScopeBadge` sits next to the company switcher and is read-only:
  - Parent: `● Parent · SYAS-01`
  - Branch: `◐ Branch · SYAS-08 of SYAS-01`
  - Unknown/no company: `No company selected` and tabs show an empty-scope panel.
- Tabs have count badges; counts come from the tab's own query and update on `cacheVersion`. Do not show a count if the tab cannot load.
- Focus management: switching tabs moves focus to the tab panel heading; `aria-selected` on tabs; `role="tablist"`/`role="tabpanel"`.
- Mobile: tabs become a horizontally scrollable row; header collapses to title + scope chip; "Guide" moves into the overflow menu.

---

## 3. Accounts tab (default)

### 3.1 Toolbar

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ [Search code or name…] [Filters ▾]   [Tree | Table] [Expand all] [⋯]          │
│                                              [Import] [Export] [+ New account]│
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Search:** `AccountSearch` (from `SearchBox`), placeholder "Search code or name…", debounced 150 ms, URL-synced. Matches code, name, group name, description.
- **Filters popover** (`AccountFilters`):
  - Account type: asset / liability / equity / income / expense (multi-select).
  - Class: same enum or "All".
  - Status: Active / Inactive / System (multi).
  - Classification: "Fully classified" / "Needs classification (`statementSection` missing)" / "All" (default All).
  - Group: searchable select from current group list.
  - Source: "Created from template" / "Manual" (only if `sourceTemplateAccount` is present).
  - A "Clear all" action; active filter count badge on the Filters button.
- **View toggle:** Tree (default) / Table; persisted per user (localStorage `coa.view`). Tree shows full hierarchy; Table is a flat paginated list.
- **Expand all / Collapse all** (tree only).
- **Overflow "⋯"**: "Initialize standard chart" (shown only when the scope has zero accounts; replaces the old "Seed Demo Data" primary button), "Download CSV", "Refresh".
- **Primary action:** `+ New account` (accent `LiquidButton`). Hidden for read-only roles; disabled with tooltip when the scope is a branch the user cannot write to.
- **Import/Export:** only for writers; both open dialogs (Section 9). No fake/old export modal.

### 3.2 Tree view (default)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ ▌ASSETS                                                        5 accounts  ▸  │
│   ▌Current Assets                                             12 accounts ▸  │
│     1000  Cash in Hand                    Current asset   Dr   12,450.00  ●   │
│     1010  Bank — NIC Asia                 Current asset   Dr   48,900.00  ●   │
│     1100  Accounts Receivable             Current asset   Dr   31,200.00  ●   │
│   ▌Non-Current Assets                                           4 accounts ▸  │
│ ▌LIABILITIES                                                   …               │
└───────────────────────────────────────────────────────────────────────────────┘
```

- Hierarchy is **type → group (level 0) → group (level 1) → group (level 2) → account → child account**. If the group hierarchy is flat (current data), render type → group → accounts and display a subtle hint under Groups: "Headings are flat; use Groups to add categories."
- Rows are 44 px high; row click (or `Enter`) opens **Account details drawer** (Section 4). Pencil/row action is not duplicated — the drawer owns "Edit".
- Columns: `Code`, `Name` (indented, chevron if children), `Classification` (section label, not enum), `Normal balance` badge (`Dr`/`Cr`), `Balance` (current fiscal year, from `/balances`), `Status` dot. On smaller screens hide `Classification` and `Normal balance`.
- Type/group rows are headers with counts; click toggles collapse. Persist expanded groups per scope in component state (not localStorage) to avoid stale hierarchies.
- Accounts with `status !== active` render with a muted name and an "Inactive" badge. System accounts show a shield icon with tooltip "System account — cannot be re-coded or deactivated."
- Empty group header: "No accounts in this heading" with `+ Add account here` (pre-fills the group). Only for writers.
- Load more: the Accounts list is fetched with `limit: 500` first; if `totalDocs > docs.length`, show a "Load all accounts" button (prevents silently truncating a 627-row chart; the old page's `limit` behaviour was implicit).

### 3.3 Table view

```
| Code ▲ | Name                  | Type      | Group          | Section       | Dr/Cr | Balance   | Status | ⋯ |
| 1000   | Cash in Hand          | Asset     | Current Assets | Current asset | Dr    | 12,450.00 | ●     | ⋯ |
| 1010   | Bank — NIC Asia       | Asset     | Current Assets | Current asset | Dr    | 48,900.00 | ●     | ⋯ |
```

- Sortable columns: Code, Name, Type, Group, Section, Balance, Status. Use `useSortSearch` + `usePagination` (25/50/100 per page), URL-synced.
- Row click opens the drawer. `⋯` menu: "View details", "Edit", "Deactivate"/"Activate". Delete lives in the drawer with the dependency check.
- Parent/child indicated by indentation and a `└` glyph on the Name; the parent code shown on hover.
- Sticky header; horizontal scroll under 900 px; row density comfortable (default) and compact (toggle in overflow menu if cheap).

### 3.4 Group/hierarchy behaviour

- The tree is built from `parent` (account → account) and `group` (account → heading). Never infer hierarchy from code prefixes.
- Orphans (accounts whose parent/group is not in the loaded set) appear under an "Unassigned" bucket, not silently dropped; bucket shows a warning icon and a filter action.
- If an account's `parent` is in another tenant (legacy data), the tree still shows it under a "Cross-company parent (needs fix)" warning bucket; the edit form forces a same-scope parent. This mirrors server `ACCT-009` without hiding data.

### 3.5 Loading / empty / error / offline

- **Loading:** 8 skeleton rows + toolbar disabled; on tab switch show the shell immediately.
- **Empty scope (no accounts):** centered panel:
  - Title "No chart of accounts yet".
  - Body "This company has no GL accounts. Initialize the standard chart or create the first account."
  - Actions: `Initialize standard chart` (writers, opens confirm dialog explaining what will be created; idempotent; server `seed-defaults`), `+ New account`, "Import from CSV".
  - Never show "Seed Demo Data" as the primary action for a production company.
- **Error:** inline banner "Could not load the chart of accounts. {message}" + Retry; preserve the last successful data (show `DataStatus` "Offline · showing saved data" if applicable).
- **Offline:** `DataStatus` in the toolbar. Writes:
  - descriptive edits: allowed, queued with "Will sync when you reconnect";
  - create / status / classification / hierarchy / mapping changes: blocked with toast "Reconnect to change the chart structure." Buttons disabled with tooltip while `online === false`.
- **Permission:** read-only users see no create/import/export/edit actions; a small "Read-only access" chip in the header.

---

## 4. Account details drawer

Width `sm:w-[28rem]` (existing `Drawer` supports `className`); full-screen on mobile.

```
┌──────────────────────────────────────────────────────┐
│ 1000 · Cash in Hand                        [● Active]│
│ Asset · Current Assets · Current asset · Dr          │
│ [Edit]  [Deactivate]  [⋯ Delete]                     │
├──────────────────────────────────────────────────────┤
│ Overview                                             │
│ Code        1000                    Type    Asset    │
│ Name        Cash in Hand            Class   current  │
│ Section     Current asset           NB      Debit    │
│ Closing     none                    Currency NPR     │
│ Group       Current Assets → Cash                    │
│ Parent      —                                        │
│ Posting     Manual postings allowed                  │
│ Control     No          Reconcile  No                │
│ Created from template  Standard cash (read-only)     │
│                                                      │
│ Balance                                              │
│ Current FY   12,450.00 Dr     Opening   5,000.00 Dr  │
│ [View ledger →]                                      │
│                                                      │
│ Recent activity (5)                                  │
│ 2026-11-30  JV-0042  Dr 1,200  Receipt — member fee   │
│ …                                                    │
│                                                      │
│ Mapping                                              │
│ Linked to parent template  Cash and bank (active)     │
│ [Manage mappings →] (central only)                   │
│                                                      │
│ Dependencies                                         │
│ 3 journal entries · 1 opening balance · 0 documents   │
│ Used by default postings: Sales, Receipts (2)         │
│ [Why can't I delete this?]                           │
└──────────────────────────────────────────────────────┘
```

- Data: `GET /gl-accounts/:id?depth=1`, `/balances`, `/journal-entries/ledger` (existing), account-mappings list filtered by sourceAccount (only if permitted), new `/gl-accounts/:id/integrity` for references/defaults/protected fields.
- Sections collapse: Overview (default open), Balance, Recent activity, Mapping, Dependencies. Do not fetch activity/mapping until the drawer opens.
- Buttons:
  - **Edit** → Account form (Section 5) in edit mode.
  - **Deactivate** → confirmation with dependency summary ("This account has 3 journal entries and is a default posting account. Deactivating blocks future postings; history stays."). System accounts: button absent with tooltip.
  - **Delete** → disabled when `integrity.references.total > 0` or system/default-account; tooltip explains "Set inactive instead". If truly deletable, confirm with typed code? No — a simple danger confirm is enough, but the server remains authoritative.
  - **⋯** → "Copy code", "View in ledger report", "Duplicate as child" (writer).
- The drawer is read-only for viewers; no destructive actions.
- Responsive: `Esc` closes; focus trapped; return focus to the triggering row.
- 404/forbidden: "This account is no longer available. Refresh the list." with Retry.

---

## 5. Account form (create/edit)

One modal component, `AccountForm`, max width `3xl`, scrollable, used everywhere. Discard the old 562-line `AccountFormModal` after migration but keep its class→category→group→subgroup UX spirit (the group hierarchy selector), now labelled consistently.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ New account · SYAS-01 (Parent)                                        [×]    │
├──────────────────────────────────────────────────────────────────────────────┤
│ Identity                                                                     │
│  Code*  [1000            ]   Name* [Cash in Hand                  ]         │
│  Description [                                                        ]      │
│                                                                              │
│ Classification                                                               │
│  Account type* [Asset ▾]     Class [Current asset ▾]                        │
│  Financial statement* [Balance sheet ▾]   Statement section* [Current asset ▾]│
│  Normal balance* [Debit ▾]   Closing role [None ▾]                          │
│  ⓘ Section options follow the financial statement.                          │
│                                                                              │
│ Hierarchy                                                                    │
│  Parent account [— none — ▾] (searchable tree; same company only)            │
│  Heading        [Current Assets → Cash ▾] (account group, 3-level picker)    │
│                                                                              │
│ Posting & controls                                                           │
│  ☑ Posting allowed   ☑ Allow manual postings   ☐ Control (subledger) account │
│  ☐ Reconciliation required  ☐ Cost centre required  ☐ Branch required        │
│  Currency [NPR]   Effective from [2026-07-16]                               │
│                                                                              │
│ Lifecycle                                                                    │
│  Status [Active ▾]   ☐ System account (super-admin only)                    │
│  Created from template: — (read-only when present)                          │
│                                                                              │
│ [ Cancel ]                                              [ Save account ]     │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 5.1 Behaviour

- **Scope is fixed** by the page context; show it in the title ("New account · SYAS-08 (Branch)"). No tenant field.
- **Code:** auto-suggestion from the parent/group prefix (display only, editable; the server remains unique per tenant). Show inline "Code already used in this company" only after the server returns `ACCT-003`, or after a local check against the loaded directory (never block typing).
- **Name:** required, trimmed, max 120.
- **Account type:** drives the allowed `class` and `financialStatement` defaults; changing type on create resets dependent fields; on edit it is disabled when protected (has activity) with lock icon + tooltip.
- **Class / Financial statement / Statement section:** `AccountClassificationFields`; section options filtered by the selected statement and type (use `useAccountTaxonomy` from `GET /gl-accounts/meta`). Contra sections labelled "(contra)". Changing statement resets an incompatible section.
- **Normal balance:** default from type/section; changing to unusual value shows inline warning (not an error): "Unusual for this type. Confirm this is a contra account." Mirrors `ACCT-008`.
- **Closing role:** `None`, `Retained earnings`, `Accumulated fund`; enabled for equity/income/expense only? (Keep server taxonomy: allow on any account but warn if not an equity section.) Recommend: options available as the server allows; show help "Used by year-end closing."
- **Parent account:** tree-select showing only the same tenant/scope accounts; searchable; excludes self and descendants (cycle prevention, mirror server); heading rows are not selectable unless `postingAllowed`? Actually headings can parent other headings/accounts; keep all accounts selectable but warn when parent is a posting account with activity ("This parent already has postings; child accounts will roll up.").
- **Heading/group picker:** three dependent selects (Category → Group → Subgroup) built from the group hierarchy, exactly like the current category/group/subgroup chain, but with the shared component and ownership labels. When groups are flat, show a single "Heading" select. Selecting a heading that belongs to another type warns ("Heading type X differs from account type Y").
- **Posting & controls:** checkboxes; `currencyCode` default `NPR`; `effectiveFrom` optional date. Label `postingAllowed` as **"Allow postings by mappings/opening balances"** or keep "Posting allowed" but add help text: *"Used by mapping and opening-balance validation today."* Do **not** imply it blocks journal posting (doc 09 §4: it is not enforced at posting). `controlAccount`, `allowManualPosting` and `effectiveFrom` are currently decorative; keep them under an "Advanced" disclosure with neutral labels, never as guarantees. Avoid two confusing toggles — prefer `postingAllowed` as primary and keep `allowManualPosting` under "Advanced" until the fields are reconciled (do not remove data).
- **Lifecycle:** `status` select (active/inactive/blocked/archived if the enum supports them) and legacy `active` kept in sync server-side; `isSystem` visible only to super-admin; source template read-only.
- **Protected fields:** on edit with activity, fields in `PROTECTED_ACCOUNT_FIELDS` are disabled with a lock icon and helper "Locked because this account has postings. Create a new account for a new classification." Editable: name, description, and controls that are not protected. Do not silently drop the user's changes.
- **Warnings strip:** if local validation produces warnings (unusual normal balance, inactive parent, missing section), show a yellow strip above the footer: "2 warnings — review before saving", expandable. Warnings do not disable Save.
- **Save:** single primary button, disabled while saving; on server error show a red alert with the server message and scroll to the first invalid field when identifiable. Do not reconstruct server messages from field names.
- **Cancel/Esc:** if dirty, confirm discard.

### 5.2 Create/edit invariants

- The form builds its heading/parent pickers from the **single directory payload** (accounts + groups loaded together). The current empty-dropdown bug (`AccountFormModal.tsx` L192-L205 filtering `depth: 0` numeric relations) must not be reproduced; load groups explicitly and index by id.
- Create from a row in the tree pre-fills parent/group; create from an empty heading pre-fills heading.
- Edit never sends fields the user did not change (avoids tripping `assertAccountUpdateAllowed` on unchanged protected fields; today the modal sends all fields — see `AccountFormModal` body).
- Editing `statementSection`/`closingRole` triggers the warning described in 05 §7.2(8). Closing role change is admin-only per recommended policy.
- After success: refresh directory, toast "Account 1000 created/updated", open the details drawer for the created account when creating.

---

## 6. Groups tab

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ [Search heading…] [Type ▾] [Ownership: All ▾]     [Expand all] [+ New heading]│
├───────────────────────────────────────────────────────────────────────────────┤
│ ▌ASSETS · Current assets                                                   ▸  │
│   ▌Current Assets                                      5 accounts · 2 children│
│      Cash & Bank                                      12 accounts             │
│      Receivables                                       3 accounts             │
│   ▌Non-Current Assets                                  4 accounts             │
│ ▌LIABILITIES …                                                               │
└───────────────────────────────────────────────────────────────────────────────┘
```

- Tree by `parent` (level), with type root grouping. Row: name, code (small), type badge, account count, child count, ownership badge (`Parent`/`Branch`/`Shared (legacy)`).
- Click row → edit drawer/modal (not nested modal-on-modal): name, code, type, parent heading, sort order, description; Save/Cancel. Inline create under a heading via `+` on row hover.
- Delete: disabled with reason if it has children or accounts (server `beforeDelete`); otherwise danger confirm.
- "Shared (legacy)" groups: editable only by super-admin; other users see a tooltip "This heading is shared by all companies. An administrator can move it to a company." This is the only place the tenant-null groups are surfaced.
- Empty state: "No account headings yet" → `Initialize headings` (part of standard chart init) or `+ New heading`.
- Duplicate code/name warnings: show a non-blocking inline warning when another heading in the same scope has the same code/name (DB currently has 22 groups with code `G`); server does not enforce uniqueness, so the UI must not imply it does.
- Counts are read from the same directory; refresh after account/group changes.

---

## 7. Templates tab (parent-level reference chart)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Parent chart: SYAS-01 · Parent          [Search template…] [+ New template]   │
│ ⓘ Templates are a reference chart. They are not posted to and do not appear  │
│   in reports directly; branch accounts map to them for consolidation.         │
├───────────────────────────────────────────────────────────────────────────────┤
│ ▌ASSETS · Current assets                                                      │
│   1000  Cash in Hand        Asset · Current asset · Dr        ● active       │
│   1010  Bank — NIC Asia     Asset · Current asset · Dr        ● active       │
│   …                                                                           │
└───────────────────────────────────────────────────────────────────────────────┘
```

- Entity-scoped: resolved server-side from the user's accounting entity; the parent switcher shows the entity name, not a free tenant input.
- Tree by template group; fall back to type grouping when template groups are missing (39 of 108 template accounts are entity-less today — show an "Unassigned" bucket instead of hiding them).
- Columns: code, name, type, template group, statement section, normal balance, active.
- Actions: `+ New template` (super-admin), row → edit (super-admin), `Clone to account` (see 7.1), `Seed statement templates` (super-admin, in overflow; calls existing `/coa-template-accounts/seed-statement-templates`).
- Non-super-admin with read capability sees a read-only table and an explanatory note; no fake buttons.
- Mapping/account forms can reference a template, but templates are never edited from the Accounts tab.

### 7.1 "Clone to account" (workflow 7 in 05)

Opens the shared `AccountForm` in create mode with template values pre-filled (code/name/type/class/section/normal balance/description), `sourceTemplateAccount` read-only after creation, and the destination scope fixed to the current company. Requires a working server path (`clone-from-parent` is broken today; the implementation roadmap fixes it or uses plain `POST /gl-accounts` with `sourceTemplateAccount`).

---

## 8. Mappings tab (parent-level consolidation metadata)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Consolidation mapping · Parent SYAS-01                                        │
│ Unmapped 14 · Active 25 · Incompatible 1 · Inactive 1     [Map accounts]     │
├───────────────────────────────────────────────────────────────────────────────┤
│ [Branch: All ▾] [Status: All ▾] [Search account…]           [Revalidate]      │
├───────────────────────────────────────────────────────────────────────────────┤
│ Source branch | Source account        | Parent template        | Scope  | Status   │
│ SYAS-08       | 1000 Cash in Hand     | 1000 Cash in Hand      | branch | ● active │
│ SYAS-08       | 1010 Bank — NIC Asia  | 1010 Bank — NIC Asia   | branch | ● active │
│ SYAS-10       | 5000 Sales            | 5000 Sales             | branch | ⚠ incompatible │
│ …                                                                              │
├───────────────────────────────────────────────────────────────────────────────┤
│ Unmapped accounts (14)                                       [Map selected]   │
│ SYAS-11 · 1400 Inventory · Asset                             [Map]           │
└───────────────────────────────────────────────────────────────────────────────┘
```

- Header chips: mapped/active, unmapped, incompatible, inactive; each chip is a filter shortcut.
- **Branch filter** lists the parent and its branches (server-resolved entity + children from `GET /tenants?where[parent]=entity` or existing company context). Default "All branches" for central users; a branch-assigned user never sees this tab.
- **Status filter:** `active`, `inactive`, `unmapped`, `incompatible` (validation false). The mapping record status values are `active | inactive` (UI labels "Inactive"), while "unmapped/incompatible" are derived.
- **Table:** source branch, source account (code · name), parent template (code · name), scope, validation status chip, last validated. Row actions: `Edit`, `Activate`/`Deactivate`, `Delete` (permission-gated; server enforces).
- **Validation chips:** use `AccountMappings` validation object; show human reasons from the server (`mappingActivationError`): "Account type is incompatible", "Statement sections conflict", "Template is inactive". Do not reimplement the rules in the UI; show what the server returns.
- **"Map accounts" dialog** (primary action):
  - Step 1: choose source branch (default: branch with unmapped accounts; options are the entity + its branches).
  - Step 2: choose source account (searchable `AccountPicker`, filtered to that branch, showing only `postingAllowed` accounts; already-mapped accounts disabled with "already mapped").
  - Step 3: choose parent template (searchable, entity-scoped, active only).
  - Live preview: compatibility checks (type, statement, normal balance, currency) shown as ✓/✗ with reasons; **server recomputes on save**; Save disabled only for obviously invalid combinations, never trusted as the authority.
  - Scope is derived and shown read-only: "branch" when source ≠ parent entity, "parent" when equal.
  - On save: POST `/account-mappings`, refresh table and chips, toast. If the server rejects, show the message verbatim.
- **Unmapped worklist:** collapsible panel listing posting accounts with no active mapping, grouped by branch. Actions: `Map` per row (opens dialog prefilled), `Map selected` (batch creates one by one with per-row results — only if cheap; otherwise defer).
- **Revalidate:** calls existing update path or a read-only recompute endpoint; if no endpoint exists, hide the action rather than faking it (roadmap item).
- **Empty state:** "No mappings yet. Map branch accounts to the parent template chart to enable consolidated reporting." + `Map accounts`.
- **Offline:** mapping changes are blocked offline (consolidation data must be server-validated).
- **Mobile:** table becomes stacked cards; chips scroll; dialog full-screen.

---

## 9. Import/export dialogs

### 9.1 Export

- Trigger: Accounts toolbar → `Export`. Dialog options: scope (current company only; parent-level "all branches" only for central with explicit confirm — default off), include inactive accounts, format CSV (XLSX optional later).
- Canonical columns (superset, order stable):
  `code, name, type, class, parentCode, groupPath, normalBalance, financialStatement, statementSection, closingRole, postingAllowed, controlAccount, currencyCode, effectiveFrom, status, description`
- `groupPath` is `Category / Group / Subgroup` (helps rebuild headings); `parentCode` is exported correctly (server export currently loses it, doc 04/05).
- Show a preview count and the filename before download; no silent download of 627 rows.

### 9.2 Import

- Three-step dialog: **Upload → Preview → Apply**.
  1. Upload CSV/XLSX (drag-drop or picker); accept aliases from the existing parser (`Account Code`, `account_code`, …).
  2. Preview table: first 100 rows with status chips (ready / error / warning), columns mapped to canonical fields; errors listed with row numbers and reasons; import is **atomic by default** ("Apply all" disabled while any error exists) with an explicit "Import valid rows only" escape hatch (clearly labelled partial).
  3. Apply: spinner, then result summary "Created X, skipped Y, errors Z"; link "View accounts" refreshes the directory.
- Import must not invent hierarchy: unknown `parentCode`/group name is a **row error**, not a silent drop (current server silently drops them).
- Classification columns are importable only after the server import endpoint supports them (roadmap phase 7); until then the columns are visible but disabled with a note.
- Offline: import disabled (file parsing may work, apply does not).

---

## 10. Setup/empty-state panel (workflow 1–2)

When the active company has no GL accounts, the Accounts tab shows:

```
┌───────────────────────────────────────────────────────────────┐
│  Start the chart of accounts                                  │
│                                                               │
│  This company has no accounts yet. Choose how to begin:      │
│                                                               │
│  (•) Initialize the standard chart                            │
│      Creates standard headings and postable accounts for      │
│      this company. Idempotent; safe to re-run.                │
│  ( ) Import an existing chart (CSV/XLSX)                      │
│  ( ) Create accounts manually                                 │
│                                                               │
│  For a branch, the parent must have a chart before the branch │
│  can be created. Branch accounts can be cloned from the       │
│  parent template chart after creation.                        │
│                                                               │
│  [ Cancel ]                          [ Initialize chart ]     │
└───────────────────────────────────────────────────────────────┘
```

- "Initialize" explains exactly what is created (groups + accounts + default postings? state scope: does not touch other companies) and requires explicit confirmation. It must not create parties/items/vouchers (current "Seed Demo Data" does).
- Branch context adds a line: "This branch shares the fiscal calendar and reporting entity of {parent}."

---

## 11. Cross-cutting UX standards

### 11.1 Terminology (single vocabulary)

| Use | Do not use |
|---|---|
| Account | GL account, ledger account, chart entry |
| Heading / Account group | Category, class heading, group (as a synonym for account type) |
| Account type | Class (as a synonym; `class` remains a field) |
| Statement section | Section, heading type |
| Parent template account / Template | COA template, master account |
| Mapping | Link, consolidation link |
| Parent company / Branch | Legal entity, illaka (in COA context), sub-company |

### 11.2 States matrix

| State | Accounts | Groups | Templates | Mappings |
|---|---|---|---|---|
| Loading | skeleton rows | skeleton | skeleton | skeleton + chips placeholders |
| Empty | init panel | empty headings | "No templates for this parent" | "No mappings yet" + worklist empty |
| Error | banner + Retry | banner + Retry | banner + Retry | banner + Retry |
| Offline | DataStatus; blocked structural writes | read from cache; blocked writes | read cached (if any); blocked writes | blocked writes |
| Read-only | actions hidden, chip | actions hidden | read-only note | read-only note |
| Partial total | "Load all" | n/a | "Load all" | n/a |

### 11.3 Responsive rules

- Breakpoints: `sm` 640, `md` 768, `lg` 1024 (Tailwind defaults).
- `md` and below: tabs scroll; toolbar wraps with primary action pinned right/bottom; filters open a full-width panel; table → cards (code/name/status/balance); drawer full width; forms single column; footer buttons full-width.
- `lg`+: two-column form sections, tree + drawer side panel is still a drawer (no split-pane complexity).
- Touch targets ≥ 40 px; no hover-only actions on touch (row actions accessible via tap → menu).

### 11.4 Accessibility

- All icon-only buttons have `aria-label`; status uses text + colour (not colour alone).
- Forms: `label` + `aria-describedby` for hints/errors; first invalid field focused on submit.
- Drawer/modal: focus trap, `Esc` close, restore focus; `role="dialog"`/`aria-modal`.
- Tree: `role="tree"`/`treeitem`, arrow-key navigation if implemented, otherwise a plain list with buttons (do not add partial ARIA).
- Announce saves/errors via the existing toast system (`aria-live`).

### 11.5 Security invariants in the UI

- Never send `tenant` in a create form body; the server assigns it (`assignTenant`) and scopes lists via the access layer.
- Never allow choosing a template/account outside the resolved entity; if a stale cross-entity option appears in cached data, disable it and show "Not in this parent entity".
- Do not show another tenant's data in counts, chips, "unmapped" lists or the details drawer. Tenant-scope all list calls with `useTenantQuery()` except parent-level tabs, which use the server-resolved entity.
- Hide, do not fake, actions the server would reject; display the server's 403 message if a stale action is attempted.

---

## 12. Component/file map for implementation

| UI element | New file (proposed) | Reuses |
|---|---|---|
| Module shell | `features/accounting/coa/CoaModulePage.tsx` | `AnimatedSidebar` (nav), `Breadcrumbs`, `DataStatus` |
| Accounts tab | `features/accounting/coa/tabs/AccountsTab.tsx` | `useAccountDirectory`, `AccountTree`, `AccountTable` |
| Tree/table | `.../components/AccountTree.tsx`, `AccountTable.tsx` | `useSortSearch`, `usePagination`, `Pagination` |
| Details | `.../components/AccountDetailsDrawer.tsx` | `Drawer`, `StatusBadge`, `LiquidButton` |
| Form | `.../components/AccountForm.tsx` | `Modal` patterns, `AccountClassificationFields`, `AccountPicker` (parent), `GroupPicker` |
| Filters/search | `.../components/AccountFilters.tsx`, `AccountSearch.tsx` | `SearchBox` |
| Scope/capability | `.../components/AccountScopeBadge.tsx`, `.../lib/capabilities.ts` | `useTenant` |
| Groups | `.../tabs/GroupsTab.tsx`, `GroupTree.tsx`, `GroupForm.tsx` | `Drawer` |
| Templates | `.../tabs/TemplatesTab.tsx`, `TemplateTable.tsx`, `TemplateForm.tsx` | `useAccountTaxonomy` |
| Mappings | `.../tabs/MappingsTab.tsx`, `MappingTable.tsx`, `MappingDialog.tsx`, `MappingStatusBadge.tsx` | `/unmapped`, `AccountPicker` |
| Import/export | `.../components/AccountImportDialog.tsx`, `AccountExportDialog.tsx` | `ImportPreviewModal`, `parseImportFile`, `validateImportRows` |
| Hooks | `features/accounting/coa/lib/useAccountDirectory.ts`, `useCapabilities.ts`, `useAccountTaxonomy.ts`, `coaValidation.ts` | `lib/api`, `lib/tenant`, `useSyncState` |

Routes: replace `App.tsx` L606 with the module shell and add the three sub-routes; `L607` becomes a redirect. Keep the legacy pages behind a temporary feature flag (`coa.unifiedUi`) during migration, then delete them (roadmap phase 8).

---

## 13. Acceptance criteria for the UI phase

1. A user can do every COA task (accounts, headings, templates, mappings) from one navigation item without visiting a second COA page.
2. The same account form is the only way to create/edit an account; no page contains a second inline account form or a second group editor.
3. Templates and Mappings are hidden from roles that cannot read them, and every write action either succeeds or shows the server's reason (no raw 403 screens, no dead "coming soon" buttons).
4. Protected fields are disabled with a reason before save; deactivation shows dependencies; deletion is never offered when the server would block it.
5. The tree, table, details drawer, search, sort, filters and deep links work at 375 px, 768 px and 1440 px widths.
6. All list/detail writes show loading, success and error states; offline structural writes are blocked with a clear message.
7. No COA screen offers the old "Seed Demo Data" action as a normal workflow, and "Initialize chart" does not create unrelated demo data.
8. Existing links (`/accounts`, `/account-mappings`, `?q=`, `?sort=`) continue to resolve (redirects allowed).
