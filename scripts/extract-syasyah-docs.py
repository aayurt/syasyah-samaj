#!/usr/bin/env python3
"""Extract the FY 2081/082 statement schedules in docs/syasya-data/ into one
canonical JSON file consumed by tools/api-mcp/scripts/seed-syasyah-docs.ts.

The docs are the source of truth for the seed. Every table is parsed and
cross-checked against its printed totals; parsing stops on any mismatch so a
silent transcription drift cannot reach the database.

Usage: python3 scripts/extract-syasyah-docs.py
Output: scripts/seeds/syasyah-fy-2081-082.json
"""
from __future__ import annotations

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS = ROOT / 'docs' / 'syasya-data'
OUT = ROOT / 'scripts' / 'seeds' / 'syasyah-fy-2081-082.json'

AREA_NAMES = [
    'Kobahal',
    'Mangal Bazar',
    'Lunkhusi',
    'Tangal, Ikhalkhu',
    'Purnachandi',
    'Pulchowk',
    'Nakabahil',
    'Ikhachhen',
    'Ekantakuna',
    'Kupandol',
]


def num(cell: str):
    """Parse '12,34,567/-' (Nepali lakh grouping) into an int; '-' => 0."""
    s = cell.strip().replace('**', '').replace('/-', '').replace(',', '').strip()
    s = s.replace('—', '-').replace('–', '-')
    if s in ('', '-'):
        return 0
    neg = s.startswith('(') and s.endswith(')')
    if neg:
        s = s[1:-1]
    try:
        value = int(float(s))
    except ValueError:
        return None
    return -value if neg else value


def tables(path: pathlib.Path):
    rows = []
    for line in path.read_text().splitlines():
        if line.strip().startswith('|'):
            cells = [c.strip() for c in line.strip().strip('|').split('|')]
            if all(re.fullmatch(r':?-{2,}:?', c.replace(' ', '')) for c in cells if c):
                continue
            rows.append(cells)
    return rows


def area_columns(header):
    return [(i, re.sub(r'\s*\(\d+\)$', '', h).strip()) for i, h in enumerate(header) if re.search(r'\(\d+\)$', h)]


# The statement is internally inconsistent in a handful of printed totals.
# The headline figures (and the balance sheet, which ties to the rupee) are
# authoritative, so these documented deltas are recorded on the row instead of
# aborting the extraction. Any *other* mismatch is a transcription error and
# still stops the run.
KNOWN_TOTAL_DELTAS = {
    ('schedule_6_area_wise_income_statement.md', 'Total Income'): 80,
    ('schedule_6_area_wise_income_statement.md', 'Grand Total'): 80,
    ('schedule_7_area_wise_expenditure_statement.md', 'Printing & Stationery'): -400,
    ('schedule_7_area_wise_expenditure_statement.md', 'Total Expenditure'): -400,
    ('schedule_7_area_wise_expenditure_statement.md', 'Deposited to Area'): -3200,
    ('schedule_7_area_wise_expenditure_statement.md', 'Grand Total'): -800,
}


def area_table(path: pathlib.Path, area_keys):
    """Return {line: {'center': n, 'areas': {area: n}, 'total': n}}.

    Rows whose printed total disagrees with center+areas get a
    ``printDelta`` key (printed - stated); only whitelisted deltas pass.
    """
    rows = tables(path)
    header = rows[0]
    cols = area_columns(header)
    assert [name for _, name in cols] == area_keys, f'{path.name}: unexpected area columns {cols}'
    out = {}
    for row in rows[1:]:
        if len(row) < len(header):
            continue
        label = row[1].strip().replace('**', '')
        center = num(row[2])
        areas = {name: num(row[col]) for col, name in cols}
        total = num(row[-1])
        stated = (center or 0) + sum(areas.values())
        delta = total - stated
        if delta:
            expected = KNOWN_TOTAL_DELTAS.get((path.name, label))
            if expected is None or expected != delta:
                raise SystemExit(
                    f'{path.name}: {label!r} center+areas={stated} but printed total={total} (delta {delta})'
                )
            out[label] = {'center': center, 'areas': areas, 'total': total, 'printDelta': delta}
        else:
            out[label] = {'center': center, 'areas': areas, 'total': total}
    return out


def main() -> int:
    data = {}

    # ── Schedule 1 — funds ──────────────────────────────────────────────────
    s1 = tables(DOCS / 'schedule_1_fund_details_fy_2081_082.md')
    funds = {
        'openingBalance': 13698263,
        'closingBalance': 14720818,
        'additions': {},
        'central': {},
        'areas': {},
        'centralOpening': {},
        'areasOpening': {},
    }
    section = None
    for row in s1[1:]:
        if len(row) < 3:
            continue
        label = row[1].strip().replace('**', '')
        value = num(row[2])
        if label in ('Last Year\'s Balance', 'Additions This Year', 'Details of Accumulated Funds', 'Central Accumulated Funds', 'Area (Ilaka) Funds', 'Total', 'Central Total', 'Area Total', 'Grand Total'):
            if label == 'Additions This Year':
                section = 'additions'
            elif label == 'Central Accumulated Funds':
                section = 'central'
            elif label == 'Area (Ilaka) Funds':
                section = 'areas'
            elif label == 'Central Total':
                section = None
                if value != sum(funds['central'].values()):
                    raise SystemExit(f'S1 central funds total {value} != {sum(funds["central"].values())}')
            elif label == 'Area Total':
                section = None
                if value != sum(funds['areas'].values()):
                    raise SystemExit(f'S1 area funds total {value} != {sum(funds["areas"].values())}')
            elif label in ('Total', 'Grand Total'):
                if value != funds['openingBalance'] + sum(funds['additions'].values()):
                    raise SystemExit(f'S1 fund total {value} does not tie')
            continue
        if section and value is not None:
            funds[section][label] = value
            if section in ('central', 'areas'):
                previous = num(row[3]) if len(row) > 3 else None
                if previous is not None:
                    funds['centralOpening' if section == 'central' else 'areasOpening'][label] = previous
    assert sum(funds['central'].values()) + sum(funds['areas'].values()) == funds['closingBalance'], 'S1 detail total mismatch'
    data['funds'] = funds

    # ── Schedule 2 — cash & bank ────────────────────────────────────────────
    s2 = tables(DOCS / 'schedule_2_cash_and_bank_balance_fy_2081_082.md')
    bank_rows = []
    for row in s2[1:]:
        if len(row) < 6:
            continue
        label = row[1].strip().replace('**', '')
        if label in ('', 'Central Balance Details', 'Central Total', 'Grand Total'):
            continue
        bank_rows.append(
            {
                'account': label,
                'cash': num(row[2]),
                'savings': num(row[3]),
                'fixedDeposit': num(row[4]),
                'total': num(row[5]),
                'previousYear': num(row[6]) if len(row) > 6 else num(row[5]),
            }
        )
    # Rows 1-5 are central bank accounts, then one row per illaka in area order.
    central_rows, area_rows = bank_rows[:5], bank_rows[5:]
    for name, row in zip(AREA_NAMES, area_rows):
        row['area'] = name
    data['cashBank'] = {'central': central_rows, 'areas': area_rows}

    # ── Schedule 3 — fixed assets ───────────────────────────────────────────
    s3 = tables(DOCS / 'schedule_3_fixed_assets_statement_fy_2081_082.md')
    fixed = {'summary': {}, 'otherAssets': []}
    for row in s3:
        if len(row) < 6:
            continue
        label = row[1].strip().replace('**', '')
        if label in ('Cost Price of Assets', "Last Year's Balance", 'Additions This Year', 'Total', 'Closing Balance'):
            fixed['summary'][label] = {
                'land': num(row[2]),
                'building': num(row[3]),
                'other': num(row[4]),
                'total': num(row[5]),
            }
        elif label in ('Depreciation Rate',):
            fixed['summary']['Depreciation Rate'] = {'building': row[3].strip(), 'other': row[4].strip()}
        elif label in ('Depreciation Expense',):
            fixed['summary']['Depreciation Expense'] = {
                'land': num(row[2]),
                'building': num(row[3]),
                'other': num(row[4]),
                'total': num(row[5]),
            }
        elif label and label not in ('Particulars', 'S.N.', 'Details of Other Assets'):
            fixed['otherAssets'].append(
                {
                    'name': label,
                    'cost': num(row[1 + 1]) if len(row) > 5 else None,
                    'costPrice': num(row[1]),
                    'valueBeforeDepreciation': num(row[2]),
                    'depreciation': num(row[3]),
                    'closingBalance': num(row[4]),
                }
            )
    # The other-assets detail block reuses rows; rebuild it cleanly.
    detail_header = next(
        i
        for i, row in enumerate(s3)
        if row and row[0].strip().lower() == 'particulars' and any('Cost' in c for c in row)
    )
    fixed['otherAssets'] = []
    for row in s3[detail_header + 1:]:
        if len(row) < 5 or not row[0] or not row[1]:
            continue
        name = row[0].strip().replace('**', '')
        if name.lower() == 'total':
            continue
        fixed['otherAssets'].append(
            {
                'name': name,
                'costPrice': num(row[1]),
                'valueBeforeDepreciation': num(row[2]),
                'depreciation': num(row[3]),
                'closingBalance': num(row[4]),
            }
        )
    assert sum(a['costPrice'] for a in fixed['otherAssets']) == 136400, 'S3 other-assets cost mismatch'
    data['fixedAssets'] = fixed

    # ── Schedule 4 — program expenses ──────────────────────────────────────
    s4 = tables(DOCS / 'schedule_4_program_expenses_statement.md')
    programs = []
    for row in s4[1:]:
        if len(row) < 4:
            continue
        label = row[1].strip().replace('**', '')
        if not label:
            continue
        programs.append({'name': label, 'area': row[2].strip(), 'amount': num(row[3])})
    data['programExpenses'] = programs

    # ── Schedule 5 — palisha day ───────────────────────────────────────────
    s5 = tables(DOCS / 'schedule_5_palisha_day_expenses_statement.md')
    palisha = []
    for row in s5[1:]:
        if len(row) < 3 or not row[1]:
            continue
        label = row[1].strip().replace('**', '')
        if label == 'Total':
            continue
        palisha.append({'name': label, 'amount': num(row[2])})
    data['palishaDay'] = palisha

    # ── Schedule 6/7 — area-wise income and expenditure ───────────────────
    income = area_table(DOCS / 'schedule_6_area_wise_income_statement.md', AREA_NAMES)
    expenditure = area_table(DOCS / 'schedule_7_area_wise_expenditure_statement.md', AREA_NAMES)
    # Income rows up to the printed "Total Income" row are revenue; the fund /
    # deposit lines below it are capital receipts.
    data['income'] = income
    data['expenditure'] = expenditure

    # ── cross-statement checks ──────────────────────────────────────────────
    checks = []

    def check(name, actual, expected):
        checks.append({'name': name, 'actual': actual, 'expected': expected, 'passed': actual == expected})
        if actual != expected:
            raise SystemExit(f'{name}: actual {actual} expected {expected}')

    check('S1 fund opening', funds['openingBalance'], sum(funds['centralOpening'].values()) + sum(funds['areasOpening'].values()))
    check('S1 fund closing', funds['closingBalance'], sum(funds['central'].values()) + sum(funds['areas'].values()))
    check('S1 additions', funds['closingBalance'] - funds['openingBalance'], sum(funds['additions'].values()))

    cash_total = sum(row['total'] for row in central_rows) + sum(row['total'] for row in area_rows)
    cash_prev = sum(row['previousYear'] for row in central_rows) + sum(row['previousYear'] for row in area_rows)
    check('S2 total (FY 2081/082)', cash_total, 9252471)
    check('S2 total (FY 2080/081)', cash_prev, 8353811)

    check('S3 depreciation', fixed['summary']['Depreciation Expense']['total'], 200363)
    check('S3 closing balance', fixed['summary']['Closing Balance']['total'], 6081210)
    check('S3 other-assets detail', sum(a['costPrice'] for a in fixed['otherAssets']), 136400)
    check('S4 program total', sum(row['amount'] for row in programs), 1042418)
    check('S5 palisha total', sum(row['amount'] for row in palisha), 523304)

    check('S6 total income', income['Total Income']['total'], 2733663)
    check('S7 total expenditure', expenditure['Total Expenditure']['total'], 2501691)
    check('S7 fixed asset purchase', expenditure['Fixed Asset Purchase']['center'], 30400)

    accumulated_savings_opening = 797350
    accumulated_savings_closing = (
        accumulated_savings_opening
        + income['Total Income']['total']
        - expenditure['Total Expenditure']['total']
        - 11300
        - 200363
        - 4062
    )
    check('Accumulated savings closing', accumulated_savings_closing, 813597)
    liabilities = (
        funds['closingBalance']
        + accumulated_savings_closing
        + 11150
        + 4912
        + 25000
        + 8204
    )
    assets = cash_total + 250000 + fixed['summary']['Closing Balance']['total']
    check('Balance sheet total', liabilities, assets)
    check('Balance sheet total (printed)', liabilities, 15583681)

    discrepancies = {
        'schedule6_total_income': 80,
        'schedule7_printing_and_stationery': -400,
        'schedule2_previous_year_vs_balance_sheet': 8000,
    }

    header = {
        'source': 'docs/syasya-data (FY 2081/082 statements of Syasya Samaj, Yala)',
        'fiscalYear': {'bsYear': 2081, 'label': '2081/082', 'startDate': '2024-07-16', 'endDate': '2025-07-15'},
        'areas': AREA_NAMES,
        'checks': checks,
        'discrepancies': discrepancies,
    }
    payload = {'meta': header, **data}
    OUT.write_text(json.dumps(payload, indent=1) + '\n')
    print(f'wrote {OUT.relative_to(ROOT)}')
    print('income total   :', income['Total Income']['total'])
    print('expense total  :', expenditure['Total Expenditure']['total'])
    print(f'checks passed  : {len(checks)}/{len(checks)}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
