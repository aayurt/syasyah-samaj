# UI ↔ API ↔ independent reconciliation

Generated 2026-12-05T20:16:12.268Z against `https://sysyah.local` · company `686` · fiscal year `1136`.

Three columns, deliberately separate: **UI** is what the screen renders, **API** is what the
application reports, **independent** is what the validation engine recomputes from raw journal
lines without importing any application report code. A screen can be right, wrong, or right
for the wrong reason — the columns tell you which.

**7/8 metrics agree.** Independent engine: 78/82 checks passed.

| Statement | Metric | UI | API | Independent | Match |
| --- | --- | ---: | ---: | ---: | :---: |
| Trial balance | Total debit | 6,482,931.00 | 6,482,931.00 | 6,482,931.00 | ✓ |
| Trial balance | Total credit | 6,482,931.00 | 6,482,931.00 | 6,482,931.00 | ✓ |
| Trial balance | Balanced banner | 1.00 | 1.00 | 1.00 | ✓ |
| Balance sheet | Total assets | 6,081,210.00 | 6,081,210.00 | 6,081,210.00 | ✓ |
| Balance sheet | Liabilities + equity | 6,081,210.00 | 6,081,210.00 | 6,081,210.00 | ✓ |
| Balance sheet | Summary "Total Liabilities & Equity" | 12,162,420.00 | 6,081,210.00 | 6,081,210.00 | ✗ |
| Profit & loss | Total income | 995.00 | 995.00 | 995.00 | ✓ |
| Profit & loss | Net profit/(loss) | -200,363.00 | -200,363.00 | -200,363.00 | ✓ |

## Mismatches

- **Balance sheet · Summary "Total Liabilities & Equity"** — UI 12,162,420.00 vs API 6,081,210.00 vs independent 6,081,210.00 (KPI strip at the top of the screen; expected to equal liabilities + equity)

## Reproduce

```bash
node tools/ui-qa/scripts/reconcile.mjs
```

Read-only: the script never posts, edits or deletes. Numbers are parsed from the rendered
page text, so a formatting change can make a metric read as `—`; that is a signal the parser
needs updating, never a pass.
