# MCP Tool Reference

The server registers 74 tools: 43 read-only, 26 destructive and 5 non-destructive
write tools. The authoritative source is `src/mcp/toolIndex.ts` plus the
`server({ name, ... })` registrations in `src/tools/*.ts`. `get_capabilities`
returns a summary only; some of its example names are illustrative and are not
part of the live inventory.

Every tool returns the same envelope:

```json
{
  "ok": true,
  "operation": "tool_name",
  "operationId": "tool_name_lx8c3k_1",
  "data": {},
  "checks": [],
  "errors": [],
  "meta": {}
}
```

Failures set `ok: false` and return `errors` with a stable `code`, a message and
an optional `hint`. Destructive tools additionally require
`API_MCP_ENV=test` and `API_MCP_ALLOW_DESTRUCTIVE=1`; read-only mode
(`API_MCP_READ_ONLY=1`) blocks all mutating tools.

Access legend:

- **Read-only** — GET requests and local computation; safe at any time.
- **Write** — mutates authentication, roles or session context, but not business
  accounting data.
- **Destructive** — creates or changes accounting records, or deletes test data.
  Requires the destructive gates.

## 1. Discovery

| Tool | Access | Purpose |
| --- | --- | --- |
| `get_health` | Read-only | Probe application reachability, environment, version, git commit and whether authentication is configured. |
| `get_environment` | Read-only | Return app/Payload versions, API base URL, safety mode and database target for run traceability. |
| `list_modules` | Read-only | List supported organisation types together with module and transaction-type capabilities. |
| `list_operations` | Read-only | List known API operations by module with auth, tenant scoping and risk level. |
| `list_entity_types` | Read-only | List collections with key fields and custom endpoints. |
| `inspect_api_schema` | Read-only | Explain one operation: method, path, auth, tenant scoping, inputs, outputs and notes. |
| `get_business_rules` | Read-only | Return documented double-entry, posting, fiscal-year, VAT, inventory, fixed-asset, tenancy and permission rules. |
| `get_capabilities` | Read-only | Summarise capability groups and representative tools. Use this document, not its examples, as the inventory. |

## 2. Authentication and users

| Tool | Access | Purpose |
| --- | --- | --- |
| `create_test_user` | Write | Create a better-auth login and assign a global role plus optional company roles; reuses an existing email idempotently. |
| `authenticate_test_user` | Write | Sign in a test user as a labelled actor session for later calls. |
| `assign_roles` | Write | Change a user's global role and/or company roles while preserving existing memberships. |
| `switch_organization` | Write | Set the active company for a session after verifying membership. |
| `get_effective_permissions` | Read-only | Show roles, memberships and company configuration, with live allowed/denied read probes. |
| `revoke_session` | Write | Sign out one or all MCP-held actor sessions; the service session is preserved by default. |
| `list_test_users` | Read-only | List users recorded in the MCP state registry, optionally filtered by run. |

`get_effective_permissions` does not re-implement permission evaluation. It
reports the roles and memberships and probes the API, which remains the
enforcement point.

## 3. Organizations

| Tool | Access | Purpose |
| --- | --- | --- |
| `get_organization` | Read-only | Fetch one organisation with its configuration profile and record counts. |
| `list_organizations` | Read-only | List visible organisations, filtered by name/code substring and/or test marker. |
| `create_test_organization` | Destructive | Create an isolated organisation whose name or code carries the configured test prefix; optionally seed a chart and create a company admin. |
| `configure_organization` | Destructive | Apply organisation type, module and transaction configuration through the canonical configuration endpoint. |
| `set_organization_active` | Destructive | Toggle the accounting-active flag on a test organisation. Reversible; used for negative tests. |

`create_test_organization` records the new tenant id in `.state/registry.json`
so cleanup can prove provenance later.

## 4. Accounting setup

| Tool | Access | Purpose |
| --- | --- | --- |
| `setup_fiscal_year` | Destructive | Create a fiscal year from explicit AD start/end dates or a Bikram Sambat year, optionally activating it. |
| `list_fiscal_years` | Read-only | List fiscal years for an organisation with status and date range. |
| `close_fiscal_year` | Destructive | Close a fiscal year. The application requires a successor year before closing. |
| `setup_chart_of_accounts` | Destructive | Seed the default chart of accounts for a test organisation. |
| `create_account_groups` | Destructive | Create account groups. |
| `create_accounts` | Destructive | Create general-ledger accounts with type, class and posting rules. |
| `create_tax_types` | Destructive | Create VAT, GST or TDS tax types at a configured rate. |
| `save_opening_balances` | Destructive | Save opening balances in the draft/approved workflow. |
| `post_opening_balances` | Destructive | Approve and post saved opening balances so the opening journal entry exists and reports include it. |
| `get_opening_balances` | Read-only | Read opening-balance rows and their posting status. |

Opening balances are never inserted as journal entries by the MCP. The
application's posting engine produces the entry, so the validation engine sees
the same data a real user would produce.

## 5. Transactions and documents

| Tool | Access | Purpose |
| --- | --- | --- |
| `create_party` | Destructive | Create a customer, vendor or both, with optional account mappings and opening balance. |
| `create_item` | Destructive | Create an inventory or service item with rate, unit and tax configuration. |
| `create_document` | Destructive | Create any supported business document or voucher. |
| `post_document` | Destructive | Post a document through the application posting service. |
| `void_document` | Destructive | Void a posted document with a mandatory reason. |
| `get_document` | Read-only | Fetch one document with lines and posting metadata. |
| `list_documents` | Read-only | List documents filtered by type, date, party or status. |
| `create_journal_entry` | Destructive | Create a manual journal entry with debit and credit lines. |
| `void_journal_entry` | Destructive | Void a journal entry with a mandatory reason, producing a reversal. |
| `list_journal_entries` | Read-only | List journal entries with lines, status and posting metadata. |
| `create_fixed_asset` | Destructive | Create a fixed asset with cost, residual, useful life and acquisition date. |
| `run_depreciation` | Destructive | Run depreciation for a period and post the resulting entry. |
| `create_member` | Destructive | Create a member for membership receipts. |
| `list_parties` | Read-only | List customers, vendors and donors. |
| `list_items` | Read-only | List inventory and service items. |

Supported document types are `sales-quote`, `sales-order`, `sales-invoice`,
`purchase-order`, `purchase-invoice`, `payment-voucher`, `receipt-voucher`,
`credit-note`, `debit-note`, `petty-cash-voucher`, `grn`, `delivery-challan`,
`journal-voucher`, `contra`, `membership-receipt` and `donation-receipt`.

Document amounts are positive. The posting service determines the ledger sides
from the document type and account mappings.

## 6. Reports

| Tool | Access | Purpose |
| --- | --- | --- |
| `get_trial_balance` | Read-only | Read the application trial balance for a company and fiscal year. |
| `get_ledger` | Read-only | Read ledger movements for one account. |
| `get_profit_and_loss` | Read-only | Read the application profit-and-loss statement. |
| `get_balance_sheet` | Read-only | Read the application balance sheet. |
| `get_account_balances` | Read-only | Read GL account balances for a company and period. |
| `get_daybook` | Read-only | Read the daybook of documents and journal entries. |
| `get_aging` | Read-only | Read receivable and payable aging buckets. |
| `get_chart_of_accounts` | Read-only | Read account groups and accounts. |
| `get_consolidated_report` | Read-only | Read a parent company report including its registered child companies. |

These tools return what the application reports. They are evidence for
comparison, not a substitute for independent validation.

## 7. Billing settings

| Tool | Access | Purpose |
| --- | --- | --- |
| `get_billing_settings` | Read-only | Read the global billing-settings document, including account mappings. |
| `configure_billing_settings` | Destructive | Update global account mappings used when posting documents. |
| `restore_billing_settings` | Destructive | Restore a previously captured billing-settings snapshot. |

Billing settings are stored in the global `billing-settings` collection and are
shared by every tenant. A scenario or agent that changes them must capture the
previous document, restore it in a `finally` block, and verify the restore.
Leaving them pointed at a disposable company breaks posting for every other
company.

## 8. Independent validation

| Tool | Access | Purpose |
| --- | --- | --- |
| `validate_accounting` | Read-only | Recompute all statements from raw posted data, compare them with application reports and evaluate scenario expectations. |
| `validate_journal_entry` | Read-only | Validate one journal entry for balance, line sides, account existence and postability, fiscal year and tenant scope. |

`validate_accounting` is separate from the report tools by design. It reads raw
journal lines and documents, computes the statements in TypeScript, and only
then compares with the application. A 200 response from a report endpoint is
never treated as proof of correctness. See
[ACCOUNTING_VALIDATION.md](ACCOUNTING_VALIDATION.md).

## 9. Database inspection

| Tool | Access | Purpose |
| --- | --- | --- |
| `describe_database_target` | Read-only | Describe the configured PostgreSQL/SQLite target with credentials redacted. |
| `inspect_database_integrity` | Read-only | Run SELECT-only integrity checks for orphan references, unbalanced postings, duplicate vouchers, tenant mismatches and related invariants. |
| `inspect_database_record` | Read-only | Inspect one record and its related rows, including orphan reference detection. |
| `list_integrity_checks` | Read-only | List available integrity check codes, descriptions, severities and remediation hints. |

The inspector never writes, repairs or truncates. See
[SAFETY_AND_CLEANUP.md](SAFETY_AND_CLEANUP.md).

## 10. Test data and cleanup

| Tool | Access | Purpose |
| --- | --- | --- |
| `list_test_baselines` | Read-only | List baseline types and previously created baselines from `.state/baselines.json`. |
| `create_test_baseline` | Destructive | Provision a seeded test organisation for a named profile. |
| `preview_cleanup` | Read-only | Dry-run cleanup for one test organisation: per-collection counts, users to detach and blocked reasons. |
| `execute_cleanup` | Destructive | Delete an eligible test organisation and its records. Requires explicit `confirm: true`. |

Baseline kinds are `normal-business`, `non-profit`, `vat-registered`, `non-vat`,
`inventory-enabled` and `inventory-disabled`.

Cleanup is not a pattern match. It requires registration in the local state
registry, the test marker in the name or code, an environment that is not
production, both destructive flags, and a request within
`API_MCP_MAX_CLEANUP_ORGS`. Preview first; execute only after reviewing the plan.

## 11. Test execution and reporting

| Tool | Access | Purpose |
| --- | --- | --- |
| `list_test_suites` | Read-only | List suites and their scenario ids. |
| `list_test_scenarios` | Read-only | List scenarios with documented expected behaviour, optionally filtered to one suite. |
| `run_test_suite` | Destructive | Execute a suite or selected scenarios, creating isolated test companies and persisting a structured report. |
| `get_run_report` | Read-only | Load a persisted report by run id, optionally without evidence. |
| `get_latest_run_report` | Read-only | Load the most recent report, optionally filtered by suite. |
| `list_run_reports` | Read-only | List persisted reports with status, totals and artefact paths. |
| `export_run_report_markdown` | Read-only | Return the Markdown rendering of a persisted report. |

`run_test_suite` defaults to the `full` suite. Its parameters are `suiteId`,
`scenarioIds`, `runId`, `notes`, `stopOnFailure` and `timeoutMs` (10 seconds to
1 hour, default 15 minutes per scenario). Reports are written to
`reports/<runId>/report.json` and `reports/<runId>/report.md`.

`run_test_suite` is classified destructive because it provisions organisations
and posts accounting records, not because it deletes anything.
