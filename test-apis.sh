#!/usr/bin/env bash
# =============================================================================
# Syasyah Samaj Billing API — direct curl test script
# Domain-folders, dependency-ordered, cleanup on exit (success or failure)
#
# Usage:
#   BASE=https://syasyahsamaj.com TENANT_ID=<ilaka-id> PASSWORD=<pw> ./test-apis.sh
#
# Env:
#   BASE        API base URL (default https://syasyahsamaj.com)
#   EMAIL       better-auth email (default demo@syasyahsamaj.com)
#   PASSWORD    better-auth password (REQUIRED)
#   TENANT_ID   tenant (ilaka) id for tenant-scoped calls (REQUIRED)
# =============================================================================
set -euo pipefail

BASE="${BASE:-https://syasyahsamaj.com}"
EMAIL="${EMAIL:-aayurtshrestha@gmail.com}"
PASSWORD="${PASSWORD:?set PASSWORD env var}"
TENANT_ID="${TENANT_ID:?set TENANT_ID env var}"

WORK="$(mktemp -d)"
COOKIE="$WORK/cookies.txt"
rm -f "$COOKIE"

FAIL_COUNT=0
CREATED_IDS=()   # "collection:id" pairs for fallback DELETE cleanup

log()   { echo "[INFO] $*"; }
warn()  { echo "[WARN] $*"; }
fail()  { echo "[FAIL] $*"; FAIL_COUNT=$((FAIL_COUNT+1)); }

# ── helpers ──────────────────────────────────────────────────────────────────

# http <label> <method> <url> <body_file|-> [curl extra args...]
http() {
  local label="$1"; shift
  local method="$1"; shift
  local url="$1"; shift
  local body_file="$1"; shift

  local out="$WORK/out.json"
  rm -f "$out"
  local code
  if [ "$body_file" != "-" ]; then
    code=$(curl -s -o "$out" -w "%{http_code}" -X "$method" "$url" \
      -b "$COOKIE" -c "$COOKIE" \
      -H "Content-Type: application/json" \
      -H "Origin: $BASE" \
      --data-binary "@$body_file" "$@" || echo "000")
  else
    code=$(curl -s -o "$out" -w "%{http_code}" -X "$method" "$url" \
      -b "$COOKIE" -c "$COOKIE" \
      -H "Content-Type: application/json" \
      -H "Origin: $BASE" \
      "$@" || echo "000")
  fi
  HTTP_CODE="$code"
  BODY_FILE="$out"

  if [ "$code" -ge 200 ] && [ "$code" -lt 300 ]; then
    log "OK   $label ($code)"
    return 0
  fi
  fail "$label (http $code)"
  cat "$out" 2>/dev/null || true
  echo
  return 1
}

# extract <var> <python-expr-on-d>
extract() {
  local var="$1"; shift
  local expr="$1"; shift
  local val
  val=$(python3 -c "import json, os; d=json.load(open('$BODY_FILE')); print($expr)" 2>/dev/null || true)
  printf -v "$var" '%s' "$val"
  export "$var"="${!var}"
}

# track <collection> <id>
track() { CREATED_IDS+=("$1:$2"); }

# assert_eq <label> <actual> <expected>
assert_eq() {
  local label="$1" actual="$2" expected="$3"
  if [ "$actual" = "$expected" ]; then
    log "ASSERT $label = $actual"
  else
    fail "ASSERT $label: expected '$expected', got '$actual'"
  fi
}

# mkjson <file> <python-expr>
# Builds a JSON body file using python3 eval() (avoids bash quoting hell).
# Pass the python expression as a single quoted arg; os.environ is available.
mkjson() {
  local file="$1"; shift
  cat > "$WORK/_mkjson.py" <<'PYEOF'
import json, os, sys
print(json.dumps(eval(sys.argv[1])))
PYEOF
  python3 "$WORK/_mkjson.py" "$@" > "$file"
  echo "$file"
}

# ── cleanup ──────────────────────────────────────────────────────────────────

cleanup() {
  local rc=$?
  echo
  echo "============================================="
  echo "CLEANUP"
  echo "============================================="

  # 0) Restore the global billing settings patched in for the run.
  if [ -n "${SETTINGS_PATCHED:-}" ]; then
    if [ -n "${ORIG_ACCRUED:-}" ] && [ "$ORIG_ACCRUED" != "None" ]; then
      mkjson "$WORK/settings_restore.json" '{"accruedPayableAccount": int(os.environ["ORIG_ACCRUED"])}'
    else
      mkjson "$WORK/settings_restore.json" '{"accruedPayableAccount": None}'
    fi
    HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/globals/billing-settings" \
      -b "$COOKIE" -c "$COOKIE" -H "Content-Type: application/json" -H "Origin: $BASE" \
      --data-binary "@$WORK/settings_restore.json" 2>/dev/null || echo "000")
    log "restore billing-settings accruedPayableAccount ($HTTP_CODE)"
  fi

  # 1) Bulk tenant wipe FIRST (best effort): removes all transaction-level
  # rows (documents, journal entries, stock, claims, bank statements, opening
  # balances) so the master rows below are no longer FK-referenced. If this
  # ran after the master deletes, every gl-account/group/item/party delete
  # would fail on a foreign-key constraint and the tenant would be left dirty.
  if [ -n "${TENANT_ID:-}" ]; then
    mkjson "$WORK/cleanup.json" '{"tenant": os.environ["TENANT_ID"]}'
    # Raw curl: the bulk wipe is best-effort housekeeping and must never be
    # counted as a test failure, but log its status so a stuck wipe is visible.
    BULK_CODE=$(curl -s -o "$WORK/bulkcleanup.out" -w "%{http_code}" -X POST "$BASE/api/data-ops/cleanup" \
      -b "$COOKIE" -c "$COOKIE" -H "Content-Type: application/json" -H "Origin: $BASE" \
      --data-binary "@$WORK/cleanup.json" 2>/dev/null || echo "000")
    log "bulk tenant wipe (tenant=$TENANT_ID) ($BULK_CODE)"
  fi

  # 2) DELETE the tracked MASTER rows created by this run (reverse order).
  # Transaction-level ids were already removed by the wipe; only masters are
  # deleted here, and failures stay warnings (test correctness is unaffected).
  local i coll id code
  local master_colls=" gl-accounts account-groups items parties fiscal-years "
  for ((i=${#CREATED_IDS[@]}-1; i>=0; i--)); do
    IFS=':' read -r coll id <<< "${CREATED_IDS[$i]}"
    case "$master_colls" in *" $coll "*) ;; *) continue ;; esac
    if [ -n "${id:-}" ]; then
      code=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE "$BASE/api/$coll/$id" \
        -b "$COOKIE" -c "$COOKIE" -H "Origin: $BASE" 2>/dev/null || echo "000")
      [ "$code" -ge 200 ] && [ "$code" -lt 300 ] || warn "cleanup DELETE $coll/$id -> $code"
    fi
  done

  rm -rf "$WORK"
  echo "Failures: $FAIL_COUNT"
  if [ "$rc" -ne 0 ] || [ "$FAIL_COUNT" -gt 0 ]; then
    echo "RESULT: FAILURE"
    exit 1
  fi
  echo "RESULT: ALL PASS"
  exit 0
}
trap cleanup EXIT

# =============================================================================
echo "============================================="
echo "Syasyah Samaj API test run"
echo "BASE=$BASE  TENANT=$TENANT_ID  EMAIL=$EMAIL"
echo "============================================="

# =============================================================================
# 00 AUTH
# =============================================================================
export EMAIL PASSWORD
mkjson "$WORK/signin.json" '{"email": os.environ["EMAIL"], "password": os.environ["PASSWORD"]}'
http "sign-in" POST "$BASE/api/auth/sign-in/email" "$WORK/signin.json"

# ── pre-cleanup: wipe orphaned test data from prior failed runs ──
mkjson "$WORK/precleanup.json" '{"tenant": os.environ["TENANT_ID"]}'
BULK_CODE=$(curl -s -o "$WORK/precleanup.out" -w "%{http_code}" -X POST "$BASE/api/data-ops/cleanup" \
  -b "$COOKIE" -c "$COOKIE" -H "Content-Type: application/json" -H "Origin: $BASE" \
  --data-binary "@$WORK/precleanup.json" 2>/dev/null || echo "000")
log "pre-cleanup tenant wipe ($BULK_CODE)"

# =============================================================================
# 01 SETTINGS
# =============================================================================
http "GET billing-settings" GET "$BASE/api/globals/billing-settings" "-"

# =============================================================================
# 02 MASTERS (CRUD)
# =============================================================================

export AG_CODE ACCT_CODE PARTY_NAME ITEM_CODE TENANT_ID

# --- account groups ---
AG_CODE="test-ag-$(date +%s)"
export AG_CODE
mkjson "$WORK/agroup.json" '{"code": os.environ["AG_CODE"], "name": "Test Group", "type": "asset", "sortOrder": 999, "tenant": int(os.environ["TENANT_ID"])}'
http "POST account-groups" POST "$BASE/api/account-groups" "$WORK/agroup.json"
extract agroupId 'd.get("doc",{}).get("id")'
track "account-groups" "$agroupId"

# --- accounts ---
ACCT_CODE="1999-$(date +%s)"
export ACCT_CODE
mkjson "$WORK/account.json" '{"code": os.environ["ACCT_CODE"], "name": "Test Account", "type": "asset", "class": "other", "group": int(os.environ["agroupId"]), "currency": "NPR", "tenant": int(os.environ["TENANT_ID"])}'
http "POST accounts" POST "$BASE/api/gl-accounts" "$WORK/account.json"
extract accountId 'd.get("doc",{}).get("id")'
track "gl-accounts" "$accountId"

http "GET accounts/:id" GET "$BASE/api/gl-accounts/$accountId" "-"

# --- parties ---
PARTY_NAME="Test Party $(date +%s)"
export PARTY_NAME
mkjson "$WORK/party.json" '{"name": os.environ["PARTY_NAME"], "type": "customer", "email": "test@example.com", "phone": "9800000000", "openingBalance": 0, "receivableAccount": int(os.environ["accountId"]), "tenant": int(os.environ["TENANT_ID"])}'
http "POST parties" POST "$BASE/api/parties" "$WORK/party.json"
extract partyId 'd.get("doc",{}).get("id")'
track "parties" "$partyId"

# --- items ---
ITEM_CODE="TEST-$(date +%s)"
export ITEM_CODE
mkjson "$WORK/item.json" '{"code": os.environ["ITEM_CODE"], "name": "Test Item", "unit": "pcs", "salePrice": 100, "purchasePrice": 60, "reorderLevel": 5, "tenant": int(os.environ["TENANT_ID"])}'
http "POST items" POST "$BASE/api/items" "$WORK/item.json"
extract itemId 'd.get("doc",{}).get("id")'
track "items" "$itemId"

# --- stock: add qtyIn so sales invoice can post ---
mkjson "$WORK/stock.json" '{"item": int(os.environ["itemId"]), "qtyIn": 5, "unitCost": 60, "tenant": int(os.environ["TENANT_ID"])}'
http "POST stock-movements" POST "$BASE/api/stock-movements" "$WORK/stock.json"
extract stockId 'd.get("doc",{}).get("id") or d.get("id")'
track "stock-movements" "$stockId"

# --- fiscal years: purge stale test periods, then create far in the future ---
# Previous interrupted runs can leave a CLOSED "FY Test ..." behind (fiscal
# years survive the transaction-level tenant wipe); a closed period rejects the
# vouchers created below, so remove any leftovers and start clean.
http "GET fiscal-years (pre-purge)" GET "$BASE/api/fiscal-years?tenant=$TENANT_ID&limit=100" "-"
for staleFyId in $(python3 -c "
import json
d = json.load(open('$BODY_FILE'))
for item in d.get('docs', []):
    if item.get('label') in ('FY Test Permanent', 'FY Test Successor'):
        print(item.get('id') or item.get('doc', {}).get('id'))
"); do
  STALE_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE "$BASE/api/fiscal-years/$staleFyId" \
    -b "$COOKIE" -c "$COOKIE" -H "Origin: $BASE" 2>/dev/null || echo "000")
  log "purge stale fiscal-year/$staleFyId ($STALE_CODE)"
done

mkjson "$WORK/fy.json" '{"label": "FY Test Permanent", "startDate": "2064-01-01", "endDate": "2065-01-01", "status": "open", "tenant": int(os.environ["TENANT_ID"])}'
http "POST fiscal-years" POST "$BASE/api/fiscal-years" "$WORK/fy.json"
extract fyId 'd.get("doc",{}).get("id") or d.get("id")'
track "fiscal-years" "$fyId"

# =============================================================================
# 03 DOCUMENTS (vouchers)
# =============================================================================
export partyId itemId
mkjson "$WORK/voucher.json" '{"docType": "sales-invoice", "date": "2064-06-01", "party": int(os.environ["partyId"]), "narration": "API test voucher", "status": "draft", "currency": "NPR", "exchangeRate": 1, "tenant": int(os.environ["TENANT_ID"]), "lines": [{"description": "Test line", "qty": 2, "rate": 100, "amount": 200, "item": int(os.environ["itemId"])}]}'
http "POST documents (draft)" POST "$BASE/api/documents" "$WORK/voucher.json"
extract docId 'd.get("doc",{}).get("id") or d.get("id")'
track "documents" "$docId"

http "POST documents/:id/post" POST "$BASE/api/documents/$docId/post" "-"

# =============================================================================
# 04 REPORTS
# =============================================================================
http "GET trial-balance" GET "$BASE/api/journal-entries/trial-balance?tenant=$TENANT_ID" "-"
http "GET ledger" GET "$BASE/api/journal-entries/ledger?account=$accountId&tenant=$TENANT_ID" "-"
http "GET balances" GET "$BASE/api/gl-accounts/balances?tenant=$TENANT_ID" "-"
http "GET stock-levels" GET "$BASE/api/items/stock-levels?tenant=$TENANT_ID" "-"
http "GET valuation" GET "$BASE/api/items/valuation?tenant=$TENANT_ID" "-"
http "GET fixed-assets/register" GET "$BASE/api/fixed-assets/register?tenant=$TENANT_ID" "-"

# =============================================================================
# 05 FISCAL CLOSE
# =============================================================================
# --- successor fiscal year: created fresh (start of run purged stale ones) ---
mkjson "$WORK/nextfy.json" '{"label": "FY Test Successor", "startDate": "2065-01-02", "endDate": "2066-01-02", "status": "open", "tenant": int(os.environ["TENANT_ID"])}'
http "POST fiscal-years (successor)" POST "$BASE/api/fiscal-years" "$WORK/nextfy.json"
extract nextfyId 'd.get("doc",{}).get("id") or d.get("id")'
track "fiscal-years" "$nextfyId"

# =============================================================================
# 06 OPENING BALANCES
# =============================================================================
# liability control account so the opening batch can balance Dr = Cr.
LIAB_CODE="2999-$(date +%s)"
export LIAB_CODE
mkjson "$WORK/liab_account.json" '{"code": os.environ["LIAB_CODE"], "name": "Test Liability", "type": "liability", "class": "other", "group": int(os.environ["agroupId"]), "currency": "NPR", "tenant": int(os.environ["TENANT_ID"])}'
http "POST accounts (liability)" POST "$BASE/api/gl-accounts" "$WORK/liab_account.json"
extract liabAccountId 'd.get("doc",{}).get("id")'
track "gl-accounts" "$liabAccountId"

http "GET opening-balances/for-year" GET "$BASE/api/opening-balances/for-year?fiscalYear=$fyId&tenant=$TENANT_ID" "-"

# --- save-wizard: balanced non-zero batch (asset debit 2000 / liability credit 2000) ---
export fyId accountId liabAccountId
mkjson "$WORK/obwizard.json" '{"fiscalYear": int(os.environ["fyId"]), "tenant": int(os.environ["TENANT_ID"]), "confirmReplace": True, "balances": [{"account": int(os.environ["accountId"]), "amount": 2000}, {"account": int(os.environ["liabAccountId"]), "amount": -2000}]}'
http "POST opening-balances/save-wizard" POST "$BASE/api/opening-balances/save-wizard" "$WORK/obwizard.json"
extract obSaved 'd.get("saved")'
extract obSkipped 'd.get("skipped")'
extract obStatus 'd.get("status")'
extract obIdsCount 'len(d.get("ids") or {})'
extract obAssetId 'str((d.get("ids") or {}).get(str(int(os.environ["accountId"]))))'
extract obLiabId 'str((d.get("ids") or {}).get(str(int(os.environ["liabAccountId"]))))'
assert_eq "save-wizard saved" "$obSaved" "2"
assert_eq "save-wizard skipped" "$obSkipped" "0"
assert_eq "save-wizard status" "$obStatus" "draft"
assert_eq "save-wizard ids count" "$obIdsCount" "2"
[ -n "$obAssetId" ] && [ "$obAssetId" != "None" ] || fail "save-wizard ids missing asset account id"
[ -n "$obLiabId" ] && [ "$obLiabId" != "None" ] || fail "save-wizard ids missing liability account id"
track "opening-balances" "$obAssetId"
track "opening-balances" "$obLiabId"

# --- re-submit without confirmReplace must be refused (duplicate-draft guard) ---
mkjson "$WORK/obwizard_again.json" '{"fiscalYear": int(os.environ["fyId"]), "tenant": int(os.environ["TENANT_ID"]), "balances": [{"account": int(os.environ["accountId"]), "amount": 2000}, {"account": int(os.environ["liabAccountId"]), "amount": -2000}]}'
HTTP_CODE=$(curl -s -o "$WORK/out.json" -w "%{http_code}" -X POST "$BASE/api/opening-balances/save-wizard" \
  -b "$COOKIE" -c "$COOKIE" -H "Content-Type: application/json" -H "Origin: $BASE" \
  --data-binary "@$WORK/obwizard_again.json" 2>/dev/null || echo "000")
BODY_FILE="$WORK/out.json"
log "EXPECT 409 POST opening-balances/save-wizard (no replace) ($HTTP_CODE)"
assert_eq "save-wizard no-replace http" "$HTTP_CODE" "409"

# --- validate contract (balanced, statusCounts, party reconciliation, warnings) ---
http "GET opening-balances/validate" GET "$BASE/api/opening-balances/validate?fiscalYear=$fyId&tenant=$TENANT_ID" "-"
extract obBalanced 'd.get("balanced")'
extract obTotalDebit 'd.get("totalDebit")'
extract obTotalCredit 'd.get("totalCredit")'
extract obAccountCount 'd.get("accountCount")'
extract obDraftCount '(d.get("statusCounts") or {}).get("draft")'
extract obUnpostedAdded 'd.get("unpostedAdded")'
extract obDraftIgnored 'd.get("draftIgnored")'
extract obHasPartyRecon '"partyReconciliation" in d'
extract obWarningsList 'isinstance(d.get("warnings"), list)'
assert_eq "validate balanced" "$obBalanced" "True"
assert_eq "validate totalDebit" "$obTotalDebit" "2000"
assert_eq "validate totalCredit" "$obTotalCredit" "2000"
assert_eq "validate accountCount" "$obAccountCount" "2"
assert_eq "validate statusCounts.draft" "$obDraftCount" "2"
assert_eq "validate unpostedAdded" "$obUnpostedAdded" "0"
assert_eq "validate draftIgnored" "$obDraftIgnored" "2"
assert_eq "validate partyReconciliation key" "$obHasPartyRecon" "True"
assert_eq "validate warnings is list" "$obWarningsList" "True"

# --- for-year carries workflow fields the wizard needs ---
http "GET opening-balances/for-year (after save)" GET "$BASE/api/opening-balances/for-year?fiscalYear=$fyId&tenant=$TENANT_ID" "-"
extract obForYearCount 'len(d.get("docs") or [])'
extract obForYearStatuses 'sorted({str(row.get("status")) for row in (d.get("docs") or [])})'
extract obForYearIds 'all("id" in row and "amount" in row for row in (d.get("docs") or []))'
assert_eq "for-year draft rows" "$obForYearCount" "2"
assert_eq "for-year statuses" "$obForYearStatuses" "['draft']"
assert_eq "for-year rows have id+amount" "$obForYearIds" "True"

# --- approve → post → validate → reverse round-trip ---
mkjson "$WORK/ob_scope.json" '{"fiscalYear": int(os.environ["fyId"]), "tenant": int(os.environ["TENANT_ID"])}'
http "POST opening-balances/approve" POST "$BASE/api/opening-balances/approve" "$WORK/ob_scope.json"
extract obApproved 'd.get("approved")'
assert_eq "approve count" "$obApproved" "2"

http "POST opening-balances/post" POST "$BASE/api/opening-balances/post" "$WORK/ob_scope.json"
extract obPosted 'd.get("posted")'
extract obPostedJournal 'd.get("journalId")'
assert_eq "post count" "$obPosted" "2"
[ -n "$obPostedJournal" ] && [ "$obPostedJournal" != "None" ] || fail "post response missing journalId"

http "GET opening-balances/validate (posted)" GET "$BASE/api/opening-balances/validate?fiscalYear=$fyId&tenant=$TENANT_ID" "-"
extract obPostedCount '(d.get("statusCounts") or {}).get("posted")'
extract obPostedBalanced 'd.get("balanced")'
assert_eq "validate statusCounts.posted" "$obPostedCount" "2"
assert_eq "validate balanced after post" "$obPostedBalanced" "True"

mkjson "$WORK/ob_reverse.json" '{"fiscalYear": int(os.environ["fyId"]), "tenant": int(os.environ["TENANT_ID"]), "reason": "test-apis round-trip"}'
http "POST opening-balances/reverse" POST "$BASE/api/opening-balances/reverse" "$WORK/ob_reverse.json"
extract obReversed 'd.get("reversed")'
extract obReverseJournal 'd.get("journalId")'
assert_eq "reverse count" "$obReversed" "2"
[ -n "$obReverseJournal" ] && [ "$obReverseJournal" != "None" ] || fail "reverse response missing journalId"

http "GET opening-balances/for-year (after reverse)" GET "$BASE/api/opening-balances/for-year?fiscalYear=$fyId&tenant=$TENANT_ID" "-"
extract obReversedRows '(d.get("docs") or []) and all(row.get("status") in ("reversed", "posted") for row in d.get("docs") or [])'
extract obMirrorRows 'len([row for row in (d.get("docs") or []) if row.get("sourceBatch")])'
assert_eq "for-year rows final after reverse" "$obReversedRows" "True"
assert_eq "for-year reversal mirrors" "$obMirrorRows" "2"

# --- fiscal close must succeed (no more || true masking) and carry positions forward ---
http "POST fiscal-years/:id/close" POST "$BASE/api/fiscal-years/$fyId/close" "-"
extract closeStatus 'd.get("status") or (d.get("closed") or {}).get("status")'
extract closeCarried 'd.get("carriedForward")'
assert_eq "close status" "$closeStatus" "closed"

http "GET fiscal-years/:id (closed)" GET "$BASE/api/fiscal-years/$fyId" "-"
extract closedFyStatus 'd.get("status")'
assert_eq "fiscal year closed" "$closedFyStatus" "closed"

http "GET opening-balances/for-year (successor)" GET "$BASE/api/opening-balances/for-year?fiscalYear=$nextfyId&tenant=$TENANT_ID" "-"
extract successorRowCount 'len(d.get("docs") or [])'
extract successorNetZero 'abs(round(sum(float(row.get("amount") or 0) for row in (d.get("docs") or [])), 2)) < 0.01'
assert_eq "successor carry rows net zero" "$successorNetZero" "True"
# A fully reversed year nets to zero, so zero carry rows is a valid outcome —
# what matters is that what the close reports it carried is exactly what the
# successor year now contains.
assert_eq "close carriedForward matches successor rows" "$closeCarried" "$successorRowCount"

# --- frozen: posted/reversed rows reject direct CRUD edits on a closed FY too ---
mkjson "$WORK/ob_update_closed.json" '{"amount": 1234}'
HTTP_CODE=$(curl -s -o "$WORK/out.json" -w "%{http_code}" -X PATCH "$BASE/api/opening-balances/$obAssetId" \
  -b "$COOKIE" -c "$COOKIE" -H "Content-Type: application/json" -H "Origin: $BASE" \
  --data-binary "@$WORK/ob_update_closed.json" 2>/dev/null || echo "000")
BODY_FILE="$WORK/out.json"
log "EXPECT 400 PATCH opening-balances/:id (closed FY) ($HTTP_CODE)"
assert_eq "closed-FY direct update http" "$HTTP_CODE" "400"

# =============================================================================
# 07 EXPENSE CLAIMS
# =============================================================================
# Approval posts through the accrued-payable control account; ensure the dev
# settings row maps one, then restore the original mapping during cleanup.
http "GET billing-settings (accrued mapping)" GET "$BASE/api/globals/billing-settings?depth=0" "-"
extract ORIG_ACCRUED 'd.get("accruedPayableAccount") if not isinstance(d.get("accruedPayableAccount"), dict) else (d.get("accruedPayableAccount") or {}).get("id")'
export ORIG_ACCRUED
mkjson "$WORK/settings_patch.json" '{"accruedPayableAccount": int(os.environ["liabAccountId"])}'
http "POST billing-settings (accrued payable)" POST "$BASE/api/globals/billing-settings" "$WORK/settings_patch.json"
SETTINGS_PATCHED=1

export partyId accountId TENANT_ID
mkjson "$WORK/claim.json" '{"status": "draft", "claimant": os.environ["partyId"], "date": "2065-06-01", "party": int(os.environ["partyId"]), "lines": [{"description": "Test expense", "amount": 500, "account": int(os.environ["accountId"])}], "tenant": int(os.environ["TENANT_ID"])}'
http "POST expense-claims" POST "$BASE/api/expense-claims" "$WORK/claim.json"
extract claimId 'd.get("doc",{}).get("id")'
track "expense-claims" "$claimId"

http "POST expense-claims/:id/submit" POST "$BASE/api/expense-claims/$claimId/submit" "-"
http "POST expense-claims/:id/approve" POST "$BASE/api/expense-claims/$claimId/approve" "-"

# =============================================================================
# 08 BANK RECONCILIATION
# =============================================================================
export accountId TENANT_ID
mkjson "$WORK/bankimport.json" '{"account": int(os.environ["accountId"]), "tenant": int(os.environ["TENANT_ID"]), "periodStart": "2026-07-01", "periodEnd": "2026-07-31", "openingBalance": 0, "closingBalance": 1000, "csv": "date,description,amount\n2026-07-10,Test deposit,1000\n"}'
http "POST bank-statements/import" POST "$BASE/api/bank-statements/import" "$WORK/bankimport.json"
extract stmtId 'd.get("statement",{}).get("id") or d.get("id")'
track "bank-statements" "$stmtId"

http "POST bank-statements/:id/reconcile" POST "$BASE/api/bank-statements/$stmtId/reconcile" "-"

# =============================================================================
echo
echo "============================================="
echo "CORE DOMAINS PASSED: auth, settings, masters (CRUD),"
echo "  documents (post), reports, fiscal-close, opening-balances,"
echo "  expense-claims (submit/approve), bank-recon (import/reconcile)"
echo "============================================="
