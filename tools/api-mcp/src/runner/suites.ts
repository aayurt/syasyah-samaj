/**
 * Suites group scenarios for repeatable regression runs. Suites are ordered
 * from cheapest/fastest to most expensive so a smoke run fails fast.
 */

import type { ScenarioDefinition, SuiteDefinition } from './types.js'
import { allScenarios, scenarioById } from '../scenarios/index.js'

function pick(ids: string[]): ScenarioDefinition[] {
  return ids.map((id) => {
    const scenario = scenarioById(id)
    if (!scenario) throw new Error(`Suite references unknown scenario: ${id}`)
    return scenario
  })
}

const suiteList: SuiteDefinition[] = [
  {
    id: 'smoke',
    title: 'Smoke suite',
    description: 'Fast confidence run: organization setup plus a minimal accounting cycle and negative guards.',
    scenarios: pick(['basic-org-setup', 'basic-accounting-cycle', 'negative-testing']),
  },
  {
    id: 'accounting',
    title: 'Accounting suite',
    description: 'Full accounting behaviour: cycle, sales, purchases, fiscal-year close and non-profit reporting.',
    scenarios: pick([
      'basic-accounting-cycle',
      'sales-and-payment',
      'purchase-and-payment',
      'fiscal-year-transition',
      'non-profit-org',
    ]),
  },
  {
    id: 'security',
    title: 'Security and tenancy suite',
    description: 'Cross-tenant isolation, RBAC enforcement and negative/authorization testing.',
    scenarios: pick(['multi-company-isolation', 'rbac-permission-matrix', 'negative-testing']),
  },
  {
    id: 'donation-membership',
    title: 'Donation and membership suite',
    description:
      'Phase-5 validation: monetary/in-kind donations, restricted-fund policies, fund utilisation, approval and closed-period gates, membership lifecycle, deferral, discounts and RBAC controls.',
    scenarios: pick([
      'donation-monetary-fund-tagging',
      'donation-inkind-assets-inventory',
      'donation-restricted-service-policies',
      'fund-utilisation-controls',
      'donation-lifecycle-and-idempotency',
      'membership-registration-renewal-lifetime',
      'membership-discount-override-deferral',
      'membership-controls-negative',
      'donation-approval-and-closed-period',
      'donation-missing-account-mappings',
    ]),
  },
  {
    id: 'full',
    title: 'Full backend regression suite',
    description: 'All eight documented backend validation scenarios plus the RBAC matrix.',
    scenarios: allScenarios,
  },
]

export function suites(): SuiteDefinition[] {
  return suiteList
}

export function suiteById(id: string): SuiteDefinition | undefined {
  return suiteList.find((suite) => suite.id === id)
}

/** The suite used when a caller does not name one. */
export function mainSuite(): SuiteDefinition {
  const full = suiteList.find((suite) => suite.id === 'full')
  if (!full) throw new Error('Full suite is not registered')
  return full
}

export { allScenarios }
