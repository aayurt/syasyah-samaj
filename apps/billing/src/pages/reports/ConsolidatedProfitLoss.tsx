import ConsolidatedStatementReport from '../../components/ConsolidatedStatementReport'

/** Phase 5.3.2 — consolidated (parent + branches) Profit & Loss, central only. */
export default function ConsolidatedProfitLoss() {
  return <ConsolidatedStatementReport kind="profit-loss" />
}
