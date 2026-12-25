// storage-adapter-import-placeholder
import { postgresAdapter } from '@payloadcms/db-postgres'

import sharp from 'sharp' // sharp-import
import path from 'path'
import { buildConfig, PayloadRequest } from 'payload'
import { fileURLToPath } from 'url'

import { Categories } from './collections/Categories'
import { Elders } from './collections/Elders'
import { Media } from './collections/Media'
import { Pages } from './collections/Pages'
import { Posts } from './collections/Posts'
import { Timeline } from './collections/Timeline'
import { Users } from './collections/Users'
import { Footer } from './Footer/config'
import { Header } from './Header/config'
import { plugins } from './plugins'
import { defaultLexical } from '@/fields/defaultLexical'
import { getServerSideURL } from './utilities/getURL'
import { resendAdapter } from '@payloadcms/email-resend'
import { Events } from './collections/Events'
import { Orders } from './collections/Orders'
import { Tickets } from './collections/Tickets'
import { Tenants } from './collections/Tenants'
import { Notifications } from './collections/Notifications'
import { Favorites } from './collections/Favorites'
import { trustedOriginsValues } from './trustedOrigin'
import Redis from 'ioredis'
import { Members } from './collections/Members'
import { Archives } from './collections/Archives'
import { Messages } from './collections/Messages'
import { Parties } from './collections/Parties'
import { Documents } from './collections/Documents'
import { DocSequences } from './collections/DocSequences'
import { BillingSettings } from './globals/BillingSettings'
import { PayrollSettings } from './globals/PayrollSettings'
import { PayGroups } from './collections/PayGroups'
import { SalaryComponents } from './collections/SalaryComponents'
import { SalaryStructures } from './collections/SalaryStructures'
import { SalaryStructureAssignments } from './collections/SalaryStructureAssignments'
import { AdditionalSalaries } from './collections/AdditionalSalaries'
import { Loans } from './collections/Loans'
import { LoanTypes } from './collections/LoanTypes'
import { TaxExemptionDeclarations } from './collections/TaxExemptionDeclarations'
import { PayrollPeriods } from './collections/PayrollPeriods'
import { PayrollComponentAccounts } from './collections/PayrollComponentAccounts'
import { FlexibleBenefitReturns } from './collections/FlexibleBenefitReturns'
import { SalaryStructureFlexibleBenefits } from './collections/SalaryStructureFlexibleBenefits'
import { PayrollRunEmployees } from './collections/PayrollRunEmployees'
import { PayrollSlips } from './collections/PayrollSlips'
import { ChatRooms } from './collections/ChatRooms'
import { AccountGroups } from './collections/AccountGroups'
import { Accounts } from './collections/Accounts'
import { JournalEntries } from './collections/JournalEntries'
import { Items } from './collections/Items'
import { StockMovements } from './collections/StockMovements'
import { TaxTypes } from './collections/TaxTypes'
import { MembershipTypes } from './collections/MembershipTypes'
import { MembershipFeeSchedules } from './collections/MembershipFeeSchedules'
import { MembershipTransactions } from './collections/MembershipTransactions'
import { Funds } from './collections/Funds'
import { FundLedgerEntries } from './collections/FundLedgerEntries'
import { BankStatements } from './collections/BankStatements'
import { FixedAssets } from './collections/FixedAssets'
import { AssetCategories } from './collections/AssetCategories'
import { DepreciationRuns } from './collections/DepreciationRuns'
import { AuditLogs } from './collections/AuditLogs'
import { RecurringSchedules } from './collections/RecurringSchedules'
import { ExpenseClaims } from './collections/ExpenseClaims'
import { Employees } from './collections/Employees'
import { PayrollRuns } from './collections/PayrollRuns'
import { FiscalYears } from './collections/FiscalYears/index'
import { OpeningBalances } from './collections/OpeningBalances'
import { OpeningBalanceBatches } from './collections/OpeningBalanceBatches'
import { ClosingBatches } from './collections/ClosingBatches'
import { AccountMappings } from './collections/AccountMappings'
import { CoaTemplateAccounts } from './collections/CoaTemplateAccounts'
import { CoaTemplateGroups } from './collections/CoaTemplateGroups'
import { OpeningBalanceLines } from './collections/OpeningBalanceLines'
import { DataOps } from './collections/DataOps'
import { companyConfigurationEndpoints } from './endpoints/companyConfiguration'
import { companyUsersEndpoints } from './endpoints/companyUsers'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const createRedisClient = () => {
  if (!process.env.REDIS_HOST && !process.env.REDIS_URL) {
    return {
      get: async () => null,
      set: async () => 'OK',
      del: async () => 0,
      on: () => {},
    } as unknown as Redis
  }
  const client = new Redis({
    host: process.env.REDIS_HOST,
    port: Number(process.env.REDIS_PORT) || 6379,
    password: process.env.REDIS_PASSWORD,
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  })
  client.on('error', () => {})
  return client
}
export const redis = createRedisClient()
export default buildConfig({
  debug: true,
  admin: {
    components: {
      beforeDashboard: ['@/components/admin/TenantInit/index#TenantInit'],
    },
    importMap: {
      baseDir: path.resolve(dirname),
    },
    user: Users.slug,
    livePreview: {
      breakpoints: [
        {
          label: 'Mobile',
          name: 'mobile',
          width: 375,
          height: 667,
        },
        {
          label: 'Tablet',
          name: 'tablet',
          width: 768,
          height: 1024,
        },
        {
          label: 'Desktop',
          name: 'desktop',
          width: 1440,
          height: 900,
        },
      ],
    },
  },
  // This config helps us configure global or default features that the other editors can inherit
  editor: defaultLexical,
  db: postgresAdapter({
    push: process.env.NODE_ENV === 'development' && process.env.PAYLOAD_PUSH !== 'false',
    pool: {
      connectionString: process.env.DATABASE_URI || '',
      // 4 connections was too few for the SPA's polling plus cleanup traffic;
      // when a client aborted mid-transaction the session stayed `idle in
      // transaction` and starved the rest of the pool until a restart.
      max: 10,
      idleTimeoutMillis: 30_000,
      application_name: 'syasyah-app',
      // Reap abandoned transactions (aborted HTTP requests), fail fast on row
      // locks instead of hanging the request for minutes, and cap runaway
      // statements so one bad delete cannot wedge the application.
      options:
        '-c idle_in_transaction_session_timeout=15000 -c lock_timeout=10000 -c statement_timeout=120000',
    },
  }),
  email: resendAdapter({
    apiKey: process.env.RESEND_API_KEY || '',
    defaultFromAddress: 'noreply@afnoevents.co.uk',
    defaultFromName: 'Afno',
  }),
  collections: [
    Pages,
    Posts,
    Media,
    Categories,
    Users,
    Timeline,
    Events,
    Orders,
    Tickets,
    AccountGroups,
    Accounts,
    JournalEntries,
    Parties,
    Documents,
    DocSequences,
    Items,
    StockMovements,
    TaxTypes,
    Tenants,
    Notifications,
    Favorites,
    Members,
    Archives,
    Messages,
    ChatRooms,
    Elders,
    MembershipTypes,
    MembershipFeeSchedules,
    MembershipTransactions,
    Funds,
    FundLedgerEntries,
    BankStatements,
    FixedAssets,
    AssetCategories,
    DepreciationRuns,
    AuditLogs,
    RecurringSchedules,
    ExpenseClaims,
    Employees,
    FiscalYears,
    OpeningBalances,
    OpeningBalanceBatches,
    ClosingBatches,
    AccountMappings,
    CoaTemplateAccounts,
    CoaTemplateGroups,
    OpeningBalanceLines,
    DataOps,
    PayGroups,
    PayrollRuns,
  PayrollSlips,
  SalaryComponents,
  SalaryStructures,
  SalaryStructureAssignments,
  AdditionalSalaries,
  Loans,
  LoanTypes,
  TaxExemptionDeclarations,
  PayrollPeriods,
  PayrollComponentAccounts,
  FlexibleBenefitReturns,
  SalaryStructureFlexibleBenefits,
  PayrollRunEmployees,
  ],
  cors: [getServerSideURL(), ...trustedOriginsValues].filter(Boolean),
  endpoints: [...companyConfigurationEndpoints, ...companyUsersEndpoints],
  globals: [Header, Footer, BillingSettings, PayrollSettings],
  plugins: [
    ...plugins,
    // storage-adapter-placeholder
  ],
  secret: process.env.PAYLOAD_SECRET,
  sharp,
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  jobs: {
    access: {
      run: ({ req }: { req: PayloadRequest }): boolean => {
        // Allow logged in users to execute this endpoint (default)
        if (req.user) return true

        // If there is no logged in user, then check
        // for the Vercel Cron secret to be present as an
        // Authorization header:
        const authHeader = req.headers.get('authorization')
        return authHeader === `Bearer ${process.env.CRON_SECRET}`
      },
    },
    tasks: [],
  },
  localization: {
    locales: [
      {
        label: 'English',
        code: 'en',
      },
      {
        label: 'Nepali',
        code: 'ne',
      },
      {
        label: 'Newari',
        code: 'new',
      },
    ],
    defaultLocale: 'en', // required
    fallback: true, // defaults to true
  },
})
