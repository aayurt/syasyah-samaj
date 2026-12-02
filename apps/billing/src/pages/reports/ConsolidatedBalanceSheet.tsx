import ConsolidatedStatementReport from '../../components/ConsolidatedStatementReport'

/** Phase 5.3.2 — consolidated (parent + branches) Balance Sheet, central only. */
export default function ConsolidatedBalanceSheet() {
  return <ConsolidatedStatementReport kind="balance-sheet" />
}
