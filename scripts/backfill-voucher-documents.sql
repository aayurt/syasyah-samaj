-- Backfill one posted voucher document per existing GL journal entry.
--
-- Context: the Syasya Samaj demo dataset was seeded as double-entry journals
-- only (tools/api-mcp/scripts/seed-syasyah-docs.ts). "All Transactions"
-- (/app/vouchers) lists voucher *documents*, so the screen was empty even
-- though the ledger held 61 posted entries. This script gives every journal
-- entry its voucher representation without touching the ledger — it does NOT
-- post anything, so the books and the reconciliation to the published
-- statements remain unchanged (1 document <-> 1 journal entry).
--
-- Safe to re-run: it aborts when the documents collection already has rows.
--
--   docker compose exec -T db psql -U postgres -d syasyah -v ON_ERROR_STOP=1 \
--     < scripts/backfill-voucher-documents.sql

BEGIN;

DO $$
BEGIN
  IF (SELECT count(*) FROM documents) > 0 THEN
    RAISE EXCEPTION 'documents is not empty — refusing to backfill again';
  END IF;
  IF (SELECT count(*) FROM journal_entries WHERE status = 'posted') = 0 THEN
    RAISE EXCEPTION 'no posted journal entries to backfill';
  END IF;
END
$$;

-- One journal-voucher document per posted journal entry, numbered per tenant
-- in the same format nextNumber() produces (JV-<FY label>-<0001>).
WITH numbered AS (
  SELECT
    j.id,
    j.narration,
    j.date,
    j.tenant_id,
    j.fiscal_year_id,
    j.posted_at,
    j.created_at,
    j.updated_at,
    row_number() OVER (PARTITION BY j.tenant_id ORDER BY j.date, j.id) AS seq,
    (
      SELECT coalesce(sum(l.debit), 0)
      FROM journal_entries_lines l
      WHERE l._parent_id = j.id
    ) AS total
  FROM journal_entries j
  WHERE j.status = 'posted'
)
INSERT INTO documents (
  doc_type, status, number, narration, order_status,
  confirmed_at, cancelled_at, posted_at, voided_amount,
  reference_to_id, reference_to_doc_type,
  net_total, tax_total, tax_rate, gross_total,
  party_id, date, tenant_id, fiscal_year_id, journal_entry_id,
  created_at, updated_at
)
SELECT
  'journal-voucher', 'posted',
  'JV-' || coalesce(nullif(x.clean_label, ''), to_char(n.date, 'YYYY')) || '-' || lpad(n.seq::text, 4, '0'),
  n.narration, NULL,
  coalesce(n.posted_at, n.created_at), NULL, coalesce(n.posted_at, n.created_at), NULL,
  NULL, NULL,
  n.total, 0, 0, n.total,
  NULL, n.date, n.tenant_id, n.fiscal_year_id, n.id,
  n.created_at, n.updated_at
FROM numbered n
LEFT JOIN fiscal_years fy ON fy.id = n.fiscal_year_id
CROSS JOIN LATERAL (
  SELECT regexp_replace(coalesce(fy.label, ''), '[^A-Za-z0-9]+', '-', 'g') AS clean_label
) x;

-- Mirror the journal lines into documents_lines so the voucher detail has
-- content and the "missing account" health filter reads them as healthy.
INSERT INTO documents_lines (_order, _parent_id, id, description, amount, account_id)
SELECT
  l._order,
  d.id,
  replace(gen_random_uuid()::text, '-', ''),
  coalesce(nullif(l.memo, ''), a.name),
  CASE WHEN coalesce(l.debit, 0) > 0 THEN l.debit ELSE -coalesce(l.credit, 0) END,
  l.account_id
FROM journal_entries_lines l
JOIN documents d ON d.journal_entry_id = l._parent_id
JOIN gl_accounts a ON a.id = l.account_id
ORDER BY l._parent_id, l._order;

-- Keep voucher numbering safe for future manual entries: the next number must
-- continue after the backfilled ones instead of colliding with them.
INSERT INTO doc_sequences (
  key, name, doc_type, prefix, format, fiscal_year_id, last_number,
  tenant_id, start_number, incremental, status, created_at, updated_at
)
SELECT
  'journal-voucher:' || d.fiscal_year_id || ':' || d.tenant_id,
  'Journal Voucher', 'journal-voucher', 'JV', '{prefix}{year}-{number}',
  d.fiscal_year_id, count(*), d.tenant_id, 1, true, 'enabled', now(), now()
FROM documents d
GROUP BY d.fiscal_year_id, d.tenant_id
ON CONFLICT (key) DO UPDATE
  SET last_number = GREATEST(doc_sequences.last_number, EXCLUDED.last_number),
      updated_at = now();

COMMIT;

SELECT
  count(*) AS voucher_documents,
  sum(gross_total) AS total_amount,
  count(DISTINCT tenant_id) AS tenants,
  count(DISTINCT journal_entry_id) AS linked_journal_entries
FROM documents
WHERE doc_type = 'journal-voucher';
