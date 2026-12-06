/**
 * Scenario registry. Every scenario in this array is part of the executable
 * backend-validation contract; docs/scenarios.md mirrors this list.
 */

import type { ScenarioDefinition } from '../runner/types.js'
import { coreScenarios } from './core.js'
import { fiscalScenarios } from './fiscal.js'
import { isolationScenarios } from './isolation.js'
import { nonProfitScenarios } from './nonprofit.js'
import { rbacScenarios } from './rbac.js'

export const allScenarios: ScenarioDefinition[] = [
  ...coreScenarios,
  ...isolationScenarios,
  ...fiscalScenarios,
  ...nonProfitScenarios,
  ...rbacScenarios,
]

export function scenarioById(id: string): ScenarioDefinition | undefined {
  return allScenarios.find((scenario) => scenario.id === id)
}

export { coreScenarios, fiscalScenarios, isolationScenarios, nonProfitScenarios, rbacScenarios }
