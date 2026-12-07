# UI ↔ API ↔ independent reconciliation

Generated 2026-12-07T07:16:48.188Z against `https://sysyah.local` · company `761` · fiscal year `1182`.

Three columns, deliberately separate: **UI** is what the screen renders, **API** is what the
application reports, **independent** is what the validation engine recomputes from raw journal
lines without importing any application report code. A screen can be right, wrong, or right
for the wrong reason — the columns tell you which.

**8/8 metrics agree.** Independent engine: 76/82 checks passed.

| Statement | Metric | UI | API | Independent | Match |
| --- | --- | ---: | ---: | ---: | :---: |
| Trial balance | Total debit | 24,593,381.00 | 24,593,381.00 | 24,593,381.00 | ✓ |
| Trial balance | Total credit | 24,593,381.00 | 24,593,381.00 | 24,593,381.00 | ✓ |
| Trial balance | Balanced banner | 1.00 | 1.00 | 1.00 | ✓ |
| Balance sheet | Total assets | 14,633,836.00 | 14,633,836.00 | 14,633,836.00 | ✓ |
| Balance sheet | Liabilities + equity | 14,633,836.00 | 14,633,836.00 | 14,633,836.00 | ✓ |
| Balance sheet | Summary "Total Liabilities & Equity" | 14,633,836.00 | 14,633,836.00 | 14,633,836.00 | ✓ |
| Profit & loss | Total income | 1,440,777.00 | 1,440,777.00 | 1,440,777.00 | ✓ |
| Profit & loss | Net profit/(loss) | -130,435.00 | -130,435.00 | -130,435.00 | ✓ |

## Reproduce

```bash
node tools/ui-qa/scripts/reconcile.mjs
```

Read-only: the script never posts, edits or deletes. Numbers are parsed from the rendered
page text, so a formatting change can make a metric read as `—`; that is a signal the parser
needs updating, never a pass.
