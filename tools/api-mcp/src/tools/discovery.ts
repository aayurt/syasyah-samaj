/**
 * Discovery tools. These are safe, read-only entry points an AI agent should
 * call first: health, environment, modules, operations, entity types, schemas
 * and business rules. None of them expose credentials.
 */

import { z } from 'zod'
import { api } from '../http/client.js'
import { config } from '../config.js'
import { environmentInfo } from '../discovery/environment.js'
import {
  BUSINESS_RULE_TOPICS,
  ENTITY_TYPES,
  MODULES,
  OPERATIONS,
  ORGANISATION_TYPES,
  TRANSACTION_TYPES,
  findOperation,
  operationsByModule,
} from '../discovery/catalog.js'
import { markdownSection, readTextIfExists, resolvePackagePath } from '../utils/fs.js'
import type { ToolRegister } from '../mcp/registry.js'
import { ok, runTool, ToolFailure, type ToolResponse } from '../types.js'

const BUSINESS_RULES_PATH = () => resolvePackagePath('docs/BUSINESS_RULES.md')

export function registerDiscoveryTools(server: ToolRegister): void {
  server(
    {
      name: 'get_health',
      title: 'Health check',
      description:
        'Probe the running application and report environment, version, git commit, reachability and whether authentication is configured. Call this first.',
      inputSchema: {},
      readOnly: true,
    },
    async () =>
      runTool('get_health', async () => {
        const env = environmentInfo()
        const started = Date.now()
        let reachable = false
        let httpStatus: number | null = null
        let error: string | null = null
        try {
          const response = await api.get<{ user?: unknown } | null>('/auth/get-session', {
            anonymous: true,
            timeoutMs: 10_000,
          })
          reachable = response.status < 500
          httpStatus = response.status
        } catch (err) {
          error = err instanceof Error ? err.message : String(err)
        }

        const checks = [
          { name: 'app-reachable', passed: reachable, actual: httpStatus, severity: 'critical' as const },
          { name: 'credentials-configured', passed: Boolean(config.credentials), severity: 'high' as const },
          { name: 'database-configured', passed: Boolean(config.databaseUrl), severity: 'medium' as const },
        ]

        return {
          data: {
            status: reachable ? 'reachable' : 'unreachable',
            latencyMs: Date.now() - started,
            httpStatus,
            error,
            environment: env,
            safety: {
              environment: config.safety.environment,
              readOnly: config.safety.readOnly,
              allowDestructive: config.safety.allowDestructive,
              cleanupExecuteEnabled: config.safety.allowCleanupExecute,
              testOrgPrefix: config.safety.testOrgPrefix,
            },
            warnings: [
              ...(config.safety.environment === 'unknown'
                ? ['API_MCP_ENV is not set; destructive capabilities are disabled and reports may be misclassified.']
                : []),
              ...(config.safety.environment === 'production'
                ? ['Target is labelled production: run read-only tests only.']
                : []),
              ...(reachable ? [] : ['Application is not reachable. Check docker compose services and the origin URL.']),
            ],
          },
          checks,
        }
      }),
  )

  server(
    {
      name: 'get_environment',
      title: 'Environment and version info',
      description:
        'Return app version, git commit/branch, Payload version, API base URL, safety mode and database target for test-run traceability.',
      inputSchema: {},
      readOnly: true,
    },
    async () =>
      runTool('get_environment', async () => ({
        data: environmentInfo(true),
        meta: { catalogVersion: 1 },
      })),
  )

  server(
    {
      name: 'list_modules',
      title: 'List business modules',
      description:
        'List organization types and the modules/transaction types the application supports (sales, purchases, inventory, fixed assets, payroll...).',
      inputSchema: {},
      readOnly: true,
    },
    async () =>
      runTool('list_modules', async () => ({
        data: {
          organisationTypes: ORGANISATION_TYPES,
          modules: MODULES,
          transactionTypes: TRANSACTION_TYPES,
          notes: [
            'Module and transaction availability is resolved per company through GET /api/company-configuration.',
            'A module being listed here does not guarantee the company has it enabled — always check configuration.',
          ],
        },
      })),
  )

  server(
    {
      name: 'list_operations',
      title: 'List API operations',
      description:
        'List the API operations the MCP layer knows about, grouped by module, with auth requirements, tenant scoping and risk level. Filter by module or risk.',
      inputSchema: {
        module: z.string().optional().describe('Restrict to one module, e.g. reports, transactions, organisations'),
        risk: z.enum(['read', 'write', 'posting', 'destructive']).optional().describe('Restrict to a risk level'),
      },
      readOnly: true,
    },
    async (args) =>
      runTool('list_operations', async () => {
        let operations = OPERATIONS
        if (typeof args.module === 'string') {
          operations = operations.filter((op) => op.module === args.module)
        }
        if (typeof args.risk === 'string') {
          operations = operations.filter((op) => op.risk === args.risk)
        }
        const grouped = Object.fromEntries(
          Object.entries(operationsByModule()).map(([module, ops]) => [
            module,
            ops.filter((op) => operations.includes(op)),
          ]),
        )
        return {
          data: {
            total: operations.length,
            operations,
            byModule: grouped,
          },
        }
      }),
  )

  server(
    {
      name: 'list_entity_types',
      title: 'List entity types',
      description:
        'List application collections (entities) with their key fields and custom endpoints, so an agent can discover what records exist.',
      inputSchema: {
        search: z.string().optional().describe('Substring filter on slug or label'),
      },
      readOnly: true,
    },
    async (args) =>
      runTool('list_entity_types', async () => {
        const search = typeof args.search === 'string' ? args.search.toLowerCase() : ''
        const entities = search
          ? ENTITY_TYPES.filter(
              (entity) =>
                entity.slug.toLowerCase().includes(search) || entity.label.toLowerCase().includes(search),
            )
          : ENTITY_TYPES
        return { data: { total: entities.length, entities } }
      }),
  )

  server(
    {
      name: 'inspect_api_schema',
      title: 'Inspect operation schema',
      description:
        'Explain one operation: method, path, auth, tenant scoping, input fields, output hints and notes. Use before calling an unfamiliar operation.',
      inputSchema: {
        operation: z.string().describe('Operation id (e.g. reports.trialBalance) or path (e.g. /journal-entries/trial-balance)'),
      },
      readOnly: true,
    },
    async (args) =>
      runTool('inspect_api_schema', async () => {
        const id = String(args.operation || '')
        const operation = findOperation(id)
        if (!operation) {
          throw new ToolFailure('OPERATION_NOT_FOUND', `No catalogued operation matches "${id}"`, {
            hint: 'Call list_operations to see valid ids. Operations not in the catalog may still exist in the app.',
          })
        }
        return {
          data: {
            operation,
            curl: `${operation.method} ${config.apiBaseUrl}${operation.path}`,
            requestRules: {
              origin: config.appUrl,
              auth: operation.auth,
              tenantHeader: operation.tenantScoped
                ? 'x-active-company-id: <tenantId> is required by middleware for company-protected routes'
                : 'not required',
              query: 'Use bracket notation where[field][equals]=value; JSON where= payloads are ignored by this Payload build.',
            },
          },
        }
      }),
  )

  server(
    {
      name: 'get_business_rules',
      title: 'Get business rules',
      description:
        'Return documented accounting/business rules (double entry, posting, fiscal year, opening balances, VAT, inventory, fixed assets, tenancy, permissions).',
      inputSchema: {
        topic: z
          .string()
          .optional()
          .describe('Topic id or heading, e.g. double-entry, vat. Omit to list available topics.'),
      },
      readOnly: true,
    },
    async (args): Promise<ToolResponse<Record<string, unknown>>> =>
      runTool<Record<string, unknown>>('get_business_rules', async () => {
        const topicArg = typeof args.topic === 'string' ? args.topic.trim() : ''
        if (!topicArg) {
          return {
            data: {
              topics: BUSINESS_RULE_TOPICS,
              hint: 'Call again with a topic id to read the documented rules.',
              documentPath: BUSINESS_RULES_PATH(),
            },
          }
        }
        const topic =
          BUSINESS_RULE_TOPICS.find((entry) => entry.id === topicArg.toLowerCase()) ||
          BUSINESS_RULE_TOPICS.find((entry) => entry.title.toLowerCase() === topicArg.toLowerCase())
        const markdown = readTextIfExists(BUSINESS_RULES_PATH())
        if (!markdown) {
          throw new ToolFailure('BUSINESS_RULES_DOC_MISSING', 'docs/BUSINESS_RULES.md has not been generated yet', {
            hint: 'Run the API cartography task or read the docs/accounting-*.md files directly.',
          })
        }
        const heading = topic?.docHeading || topicArg
        const section = markdownSection(markdown, heading)
        if (!section) {
          return {
            data: {
              found: false,
              requested: heading,
              availableTopics: BUSINESS_RULE_TOPICS.map((entry) => entry.docHeading),
              hint: 'No section with that heading exists in the business-rules document.',
            },
          }
        }
        return {
          data: {
            found: true,
            topic: topic?.id ?? heading,
            heading,
            summary: topic?.summary ?? null,
            rules: section,
            documentPath: BUSINESS_RULES_PATH(),
          },
        }
      }),
  )

  server(
    {
      name: 'get_capabilities',
      title: 'Summarize agent capabilities',
      description:
        'One-call overview: which capability groups the MCP exposes (discovery, auth, organizations, accounting, transactions, reports, validation, database, testing, cleanup) and the main tools in each.',
      inputSchema: {},
      readOnly: true,
    },
    async () =>
      runTool('get_capabilities', async () => {
        const groups: Record<string, string[]> = {
          discovery: ['get_health', 'get_environment', 'list_modules', 'list_operations', 'list_entity_types', 'inspect_api_schema', 'get_business_rules'],
          authentication: ['create_test_user', 'authenticate_test_user', 'assign_roles', 'switch_organization', 'get_effective_permissions', 'revoke_session'],
          organizations: ['create_test_organization', 'get_organization', 'configure_organization', 'activate_organization', 'preview_cleanup'],
          'accounting-setup': ['setup_fiscal_year', 'create_account_groups', 'create_accounts', 'seed_chart_of_accounts', 'save_opening_balances', 'post_opening_balances', 'create_tax_types'],
          transactions: ['create_document', 'post_document', 'void_document', 'create_journal_entry', 'create_party', 'create_item', 'create_member'],
          reports: ['get_trial_balance', 'get_ledger', 'get_profit_loss', 'get_balance_sheet', 'get_account_balances'],
          validation: ['validate_journal', 'reconcile_ledger', 'validate_financial_statements', 'validate_accounting_cycle'],
          database: ['inspect_integrity', 'inspect_record'],
          testing: ['list_test_suites', 'run_test_suite', 'get_test_results', 'export_test_report'],
          cleanup: ['preview_cleanup', 'cleanup_test_organization'],
        }
        return {
          data: {
            groups,
            conventions: {
              envelope: 'Every tool returns {ok, operation, operationId, data?, checks?, errors?, meta?}.',
              checks: 'checks[] carries {name, passed, expected, actual, difference, severity}.',
              severities: ['critical', 'high', 'medium', 'low', 'info'],
              safety: 'Destructive tools require API_MCP_ENV=test, API_MCP_ALLOW_DESTRUCTIVE=1 and a test-org prefix match.',
            },
          },
        }
      }),
  )
}
