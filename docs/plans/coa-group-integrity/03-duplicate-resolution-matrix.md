# 03 — Duplicate Resolution Matrix

Phase 1.x — Chart of Accounts Group Integrity
Date: 2026-12-03

Every group row that exists today is classified below. The classification is
based on SQL verification (`01-existing-group-inventory.md`), not on names
alone. **No heading is deleted by this phase.** The matrix states what was
resolved by code, what is retained, and what needs a human decision.

---

## 1. Summary of outcomes

| Outcome | Rows | Meaning |
| --- | ---: | --- |
| **Retained — canonical per-entity chart** | 35 | Company-owned headings that are correct for their entity. Includes the canonical `1`…`9` sets (27 rows) and legitimate per-entity headings (8 rows). |
| **Resolved in code (no row needed deleting)** | — | Ownership/uniqueness/authorization gaps that produced the *appearance* of duplicates were fixed in hooks/APIs/UI. Data itself had zero in-entity duplicates. |
| **Manual decision — legacy shared rows** | 26 | `tenant_id IS NULL` QA rows (`G`×18, `G532`×5, `GMIX532`×3). Read-only "Shared (legacy)"; safe removal candidates but require explicit approval. |
| **Manual decision — empty owned QA headings** | 6 | Owned `G`/`G532`/`GMIX532` headings on probe entities with no linked accounts; safe removal candidates (references would not break), but the entities themselves are test data. |
| **Retained — independent entities** | 2 | Tenants 41 `Acceptance Assets` and 44 `Acceptance Assets B` are separate companies. Their similar names are not duplicates. |

## 2. The reported symptoms — root cause and resolution

| Reported symptom | Root cause (verified) | Resolution | Status |
| --- | --- | --- | --- |
| "Current Assets repeated with code `1`" | Canonical `1` code exists once **per accounting entity** (tenants 3, 10, 11). The legacy COA page loaded groups without the tenant filter, so all entities' `1` rows rendered together. | UI read is tenant-scoped (previous fix in this workstream); canonical `1`…`9` remain per entity; uniqueness now enforced per company. | Resolved (display) + policy documented |
| "Fixed Assets repeated with code `2`" | Same as above. | Same. | Same |
| "Heading with code `G` repeated" | 26 legacy shared `tenant_id = null` rows created by integration tests (18 `G`, 5 `G532`, 3 `GMIX532`), which every non-central reader includes by design; plus a handful of owned `G` probe headings on QA tenants. | No new shared rows can be created; seeded/cloned charts no longer adopt shared rows. The 26 shared + 6 owned QA rows remain classified as manual-decision candidates. | Contained; cleanup deferred |
| "Acceptance Assets" / "Acceptance Assets B" | Two different central entities (tenants 41 / 44) each with their own single generated heading. | Retained: independent entities, independent charts. | No action (correct) |
| "Many empty zero-account headings" | Legacy shared QA rows and probe entities' generated headings. | Manual-decision candidates, not auto-deleted (no blanket deletion). | Deferred |
| Heading could be created with no company / moved to another company | Missing `tenant` requirement on create and no immutability check on update. | Server-side hooks now require ownership on create and reject reassignment. | Fixed |
| Duplicate heading per company possible via retry/concurrent create | No uniqueness checks or DB constraint. | Hook-level case/whitespace-insensitive checks **and** partial unique indexes. | Fixed |

## 3. Row-level matrix — company-owned headings (35)

All 35 rows are retained. None is a duplicate of another row in its own
company, none has a cross-company parent, and every one is permitted by the new
uniqueness policy.

| Tenant | Heading set | Rows | Decision |
| --- | --- | ---: | --- |
| 3 SYAS-01 | canonical codes `1`–`9` (Current Assets … Indirect Expenses) | 9 | Retain |
| 10 SYAS-08 | canonical codes `1`–`9` | 9 | Retain |
| 11 SYAS-09 | canonical codes `1`–`9` | 9 | Retain |
| 41 ACC-A | `ACC-G-ASSET` "Acceptance Assets" | 1 | Retain (independent entity) |
| 44 ACC-B | `ACC-G-ASSET-B` "Acceptance Assets B" | 1 | Retain (independent entity) |
| 157 P2 | `G` (empty, owned) | 1 | Manual decision — empty QA heading |
| 160 FBND | `G` (empty, owned) | 1 | Manual decision — empty QA heading |
| 191 P532 | `G532` (empty, owned) | 1 | Manual decision — empty QA heading |
| 194 PMIX532 | `GMIX532` (empty, owned) | 1 | Manual decision — empty QA heading |
| 197 PR2 | `G` (empty, owned) | 1 | Manual decision — empty QA heading |
| 200 BSEP | `G` (empty, owned) | 1 | Manual decision — empty QA heading |

The canonical `1`…`9` codes repeat across tenants 3/10/11 by design: **a chart
belongs to an accounting entity, and each entity has its own numbering.** They
are not cross-parent duplicates and must not be merged — merging them would
merge three entities' charts and break per-entity reporting.

## 4. Row-level matrix — legacy shared headings (26, `tenant_id IS NULL`)

| Code | Name | Rows | Created | Children | Linked accounts | Decision |
| --- | --- | ---: | --- | ---: | ---: | --- |
| `G` | G | 18 | 2026-12-02 | 0 | 0 | Manual decision / safe-removal candidate |
| `G532` | G532 | 5 | 2026-12-02 | 0 | 0 | Manual decision / safe-removal candidate |
| `GMIX532` | GMIX532 | 3 | 2026-12-02 | 0 | 0 | Manual decision / safe-removal candidate |

Evidence they are inert artifacts, not business headings:

- All created within `2026-12-02 10:16`–`17:22` (the same window as integration
  test runs), none before or since.
- Zero `gl_accounts.group_id` references, zero child headings
  (`parent_id`), zero document locks.
- Recognisable test fixture names (`G532`, `GMIX532` match the consolidated
  statement integration fixtures).

Why removal is **not** performed here: it is a data-deletion decision, not a
correctness fix (nothing references them), and it would change the shared
namespace that current UI labels "Shared (legacy)". Deleting them is a one-line
admin action if the owner approves; until then they are read-only for non-super-
admins and excluded from the new uniqueness indexes.

## 5. Ambiguous records (explicitly listed, untouched)

| Record | Why ambiguous | Options |
| --- | --- | --- |
| 26 shared groups (§4) | Test artifacts; no references; but data deletion needs sign-off | (a) keep as read-only legacy; (b) delete via super-admin; (c) park under a dedicated archive tenant |
| 6 empty owned QA headings (§3: 157, 160, 191, 194, 197, 200) | Owned, empty, unreferenced; but their tenants are consolidated/QA fixtures with accounts | (a) retain; (b) delete heading only; (c) hide from UI |
| 10 entities with accounts but **zero** headings (tenants 1, 2, 8, 42, 43, 45, 158, 192, 193, 199; 111 ungrouped accounts) | Needs account classification into headings — data-quality work, not a duplicate | separate approved task |
| "Acceptance Assets" vs "Acceptance Assets B" | Similar names, but different tenants | retain as-is (not duplicates) |

## 6. Cross-parent repeats — policy

The acceptance criterion "cross-parent repeats are independent" is satisfied by
the current data and the new policy:

- Duplicate detection is scoped to `(tenant, parent)` for names and `(tenant)`
  for codes.
- The zero rows with parents mean there are no same-name-different-parent cases
  today; the hook explicitly **allows** them going forward (`02` §4).
- Repeating a heading name under a different parent creates an independent
  heading, not a duplicate.

## 7. Merge criteria used (and rejected)

No merge was performed because no merge was justified. A merge would only be
considered if all of these held: same tenant, semantically identical heading,
one of them unreferenced, and an approved mapping of its accounts. None of the
candidate pairs (26 shared rows, 6 empty owned rows) meets the "same tenant and
referenced chart role" test — names alone were explicitly **not** used as a
merge criterion.
