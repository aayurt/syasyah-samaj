import { NextRequest, NextResponse } from 'next/server'
import { getPayload } from 'payload'
import config from '@payload-config'
import { getCurrentUser } from '@/lib/auth/getCurrentUser'
import { isCentralUser } from '@/access/tenantScoped'
import { getUserTenantIDs } from '@/utilities/getUserTenantIDs'

/**
 * Unified sync endpoint: batch push operations + pull server changes.
 *
 * POST /api/sync
 * Body: { lastSyncAt?: string, operations?: SyncOperation[] }
 * Response: { serverTime, applied[], conflicts[], changes[] }
 *
 * Company Context: Requests must carry x-active-company-id (the middleware copies
 * it to x-verified-active-company-id). Because the id is client-supplied, this
 * handler authorises it against the session: central roles may use any company,
 * illaka-scoped users only the tenants assigned to them. All operations are then
 * scoped to that company to prevent cross-company data access.
 */

interface SyncOperation {
  op: 'create' | 'update' | 'delete'
  collection: string
  id?: number | string
  localId?: string
  data?: Record<string, unknown>
}

interface SyncResponse {
  serverTime: string
  applied: Array<{ index: number; localId?: string; serverId?: number; status: string }>
  conflicts: Array<{ index: number; reason: string }>
  changes: Array<{ op: string; collection: string; data: Record<string, unknown> }>
}

const ALLOWED_COLLECTIONS = new Set([
  'documents',
  'journal-entries',
  'parties',
  'items',
  'gl-accounts',
  'account-groups',
  'stock-movements',
  'tax-types',
  'members',
  'membership-types',
  'recurring-schedules',
  'expense-claims',
  'fiscal-years',
  'tenants',
  'audit-logs',
  'opening-balances',
  'doc-sequences',
])

const MAX_BATCH_SIZE = 100

// Collections that are scoped to a specific company (tenant)
// These must have a 'tenant' field that references the Tenants collection
const TENANT_SCOPED_COLLECTIONS = new Set([
  'documents',
  'journal-entries',
  'parties',
  'items',
  'gl-accounts',
  'account-groups',
  'stock-movements',
  'tax-types',
  'members',
  'membership-types',
  'recurring-schedules',
  'expense-claims',
  'fiscal-years',
  'opening-balances',
  'doc-sequences',
])

// Collections that are global (not tenant-scoped)
const GLOBAL_COLLECTIONS = new Set([
  'tenants',
  'audit-logs',
])

export async function POST(req: NextRequest) {
  let payload: any
  try {
    payload = await getPayload({ config })
  } catch {
    return NextResponse.json({ error: 'Server unavailable' }, { status: 503 })
  }

  // Extract verified company context from middleware headers
  // These headers are set by middleware after validating the client-provided headers
  const verifiedActiveCompanyId = req.headers.get('x-verified-active-company-id')

  // Server-side validation: require verified company context
  if (!verifiedActiveCompanyId) {
    return NextResponse.json(
      { error: 'Active company context required. Please select a company first.' },
      { status: 403 }
    )
  }

  // Auth check — require a logged-in billing user
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  // The company header is client-supplied, so authorise it against the session.
  // Central roles may use any company; everyone else only their own tenants.
  if (!isCentralUser(user as any)) {
    const allowedCompanyIds = getUserTenantIDs(user as any).map((id) => String(id))
    if (!allowedCompanyIds.includes(String(verifiedActiveCompanyId))) {
      return NextResponse.json(
        { error: 'Access denied for this company' },
        { status: 403 },
      )
    }
  }

  let body: { lastSyncAt?: string; operations?: SyncOperation[] }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const results: SyncResponse = {
    serverTime: new Date().toISOString(),
    applied: [],
    conflicts: [],
    changes: [],
  }

  // ── 1. Validate batch ──────────────────────────────────────────────

  const operations = body.operations || []
  if (operations.length > MAX_BATCH_SIZE) {
    return NextResponse.json(
      { error: `Max ${MAX_BATCH_SIZE} operations per request` },
      { status: 400 },
    )
  }

  for (let i = 0; i < operations.length; i++) {
    const op = operations[i]!
    if (!op.op || !op.collection) {
      results.conflicts.push({ index: i, reason: 'Missing op or collection' })
      continue
    }
    if (!ALLOWED_COLLECTIONS.has(op.collection)) {
      results.conflicts.push({
        index: i,
        reason: `Unauthorized collection: ${op.collection}`,
      })
      continue
    }
    if (!['create', 'update', 'delete'].includes(op.op)) {
      results.conflicts.push({ index: i, reason: `Unknown op: ${op.op}` })
      continue
    }

    // Validate tenant scoping for tenant-scoped collections
    // Client-provided data must match the verified active company
    if (TENANT_SCOPED_COLLECTIONS.has(op.collection) && op.data) {
      const dataTenantId = op.data.tenant
      if (dataTenantId && String(dataTenantId) !== String(verifiedActiveCompanyId)) {
        results.conflicts.push({
          index: i,
          reason: `Operation targets company ${dataTenantId} but active company is ${verifiedActiveCompanyId}. Cross-company operations are not allowed.`,
        })
        continue
      }
    }

    // For update/delete operations, validate the target document belongs to the active company
    if (TENANT_SCOPED_COLLECTIONS.has(op.collection) && op.id && ['update', 'delete'].includes(op.op)) {
      try {
        const existing = await payload.findByID({
          collection: op.collection,
          id: op.id,
          depth: 0,
          overrideAccess: true,
        })
        if (existing?.tenant && String(existing.tenant) !== String(verifiedActiveCompanyId)) {
          results.conflicts.push({
            index: i,
            reason: `Document ${op.id} belongs to company ${existing.tenant} but active company is ${verifiedActiveCompanyId}. Access denied.`,
          })
          continue
        }
      } catch {
        // If we can't verify, let the operation proceed but it will fail in processOperation
        // if the document doesn't exist or access is denied
      }
    }
  }

  // ── 2. Process operations in a single transaction ──────────────────

  if (operations.length > 0) {
    const validOps = operations.filter(
      (_, i) => !results.conflicts.some((c) => c.index === i),
    )

    if (validOps.length > 0) {
      const txnId = (await payload.db.beginTransaction()) ?? undefined

      try {
        for (let i = 0; i < operations.length; i++) {
          const op = operations[i]!
          // Skip already-conflicted operations
          if (results.conflicts.some((c) => c.index === i)) continue

          try {
            // Relationship validation expects the numeric tenant id; the
            // company header arrives as a string, so a raw string here makes
            // Payload reject every synced create/update with "invalid Tenant".
            const tenantValue = /^\d+$/.test(String(verifiedActiveCompanyId))
              ? Number(verifiedActiveCompanyId)
              : verifiedActiveCompanyId
            // Inject verified company context into operation data for create operations
            let processedOp = op
            if (op.op === 'create' && TENANT_SCOPED_COLLECTIONS.has(op.collection) && op.data) {
              processedOp = {
                ...op,
                data: {
                  ...op.data,
                  tenant: tenantValue, // Force tenant to verified active company
                },
              }
            } else if (
              op.op === 'update' &&
              TENANT_SCOPED_COLLECTIONS.has(op.collection) &&
              op.data &&
              op.data.tenant !== undefined
            ) {
              processedOp = {
                ...op,
                data: {
                  ...op.data,
                  tenant: tenantValue,
                },
              }
            }
            const result = await processOperation(payload, processedOp, txnId)
            results.applied.push({ index: i, ...result })
          } catch (err: any) {
            results.conflicts.push({
              index: i,
              reason: err?.message || 'Operation failed',
            })
          }
        }

        if (txnId) await payload.db.commitTransaction(txnId)
      } catch (txnErr) {
        try {
          if (txnId) await payload.db.rollbackTransaction(txnId)
        } catch {
          // transaction already ended
        }
        // Mark all non-conflicted as failed
        for (const applied of results.applied) {
          if (!results.conflicts.some((c) => c.index === applied.index)) {
            results.conflicts.push({
              index: applied.index,
              reason: 'Transaction rolled back',
            })
          }
        }
        results.applied = []
      }
    }
  }

  // ── 2b. Echo applied creates back to the client ─────────────────────
  // A client that just flushed a queued create holds only its optimistic
  // local body in cache (no server-assigned number, no computed totals, no
  // nested relations). The flush advances the client's cursor past the new
  // row, so the regular changes pull below would never include it — echo the
  // authoritative doc here so the client can replace its shallow copy.
  for (const applied of results.applied) {
    const op = operations[applied.index]
    if (op?.op !== 'create' || applied.serverId == null) continue
    try {
      const fresh = await payload.findByID({
        collection: op.collection,
        id: applied.serverId,
        // Documents lists render nested party/account names (depth 1).
        depth: op.collection === 'documents' ? 1 : 0,
      })
      if (fresh?.id != null) {
        results.changes.push({ op: 'update', collection: op.collection, data: fresh })
      }
    } catch {
      // Best-effort — the row exists server-side; a later pull or cache
      // invalidation reconciles the client copy.
    }
  }

  // ── 3. Pull changes since lastSyncAt ──────────────────────────────
  // Scope all queries to the verified active company

  if (body.lastSyncAt) {
    const changeCollections = [
      'documents',
      'journal-entries',
      'parties',
      'items',
      'gl-accounts',
      'account-groups',
      'tax-types',
      'stock-movements',
      'members',
      'membership-types',
      'recurring-schedules',
      'expense-claims',
      'fiscal-years',
      'opening-balances',
    ]

    for (const slug of changeCollections) {
      try {
        // Build where clause scoped to verified active company
        const whereClause: any = {
          updatedAt: { greater_than: body.lastSyncAt },
        }

        // Add tenant filter for tenant-scoped collections
        if (TENANT_SCOPED_COLLECTIONS.has(slug)) {
          whereClause.tenant = { equals: verifiedActiveCompanyId }
        }

        const res = await payload.find({
          collection: slug as any,
          where: whereClause,
          limit: 500,
          depth: 0,
          sort: 'updatedAt',
        })

        for (const doc of res.docs) {
          results.changes.push({
            op: 'update',
            collection: slug,
            data: doc as Record<string, unknown>,
          })
        }
      } catch {
        // collection may not exist or have different schema — skip
      }
    }
  }

  results.serverTime = new Date().toISOString()
  return NextResponse.json(results)
}

async function processOperation(
  payload: any,
  op: SyncOperation,
  transactionID?: string,
): Promise<{ status: string; serverId?: number; localId?: string }> {
  const reqOpts = transactionID ? { transactionID } : {}

  switch (op.op) {
    case 'create': {
      if (!op.data) throw new Error('Create requires data')
      const doc = await payload.create({
        collection: op.collection,
        data: op.data,
        overrideAccess: true,
        req: reqOpts,
      })
      return { status: 'created', serverId: doc.id, localId: op.localId }
    }

    case 'update': {
      if (!op.id) throw new Error('Update requires id')
      if (!op.data) throw new Error('Update requires data')

      // Conflict check: compare updatedAt timestamps
      try {
        const existing = await payload.findByID({
          collection: op.collection,
          id: op.id,
          depth: 0,
          overrideAccess: true,
        })

        if (existing?.updatedAt && (op.data as any).updatedAt) {
          const serverTime = new Date(existing.updatedAt as string).getTime()
          const clientTime = new Date((op.data as any).updatedAt as string).getTime()
          // Allow a 5-second tolerance to absorb clock skew between client
          // and server machines. Without this, a slightly-fast client clock
          // would cause every update to be rejected as a conflict.
          const SKEW_TOLERANCE_MS = 5_000
          if (serverTime > clientTime + SKEW_TOLERANCE_MS) {
            throw new Error(
              'Conflict: server version is newer. Discard this change to keep the server version.',
            )
          }
        }
      } catch (err: any) {
        if (err?.message?.startsWith('Conflict:')) throw err
        // If the document doesn't exist on server, treat as conflict
        if (err?.message?.includes('not found') || err?.status === 404) {
          throw new Error('Document no longer exists on server')
        }
      }

      // Strip readonly fields that Payload manages
      const { id: _id, collection: _c, createdAt: _ca, updatedAt: _ua, ...safeData } = op.data as any

      await payload.update({
        collection: op.collection,
        id: op.id,
        data: safeData,
        overrideAccess: true,
        req: reqOpts,
      })
      return { status: 'updated' }
    }

    case 'delete': {
      if (!op.id) throw new Error('Delete requires id')
      try {
        await payload.delete({
          collection: op.collection,
          id: op.id,
          overrideAccess: true,
          req: reqOpts,
        })
        return { status: 'deleted' }
      } catch (err: any) {
        // An outboxed delete can race a client that already deleted the row
        // (two devices, or a retried batch). Deleting a missing row is the
        // desired end state — treat it as success instead of stranding the
        // entry in the outbox as a permanent conflict.
        if (err?.status === 404 || /not found/i.test(String(err?.message || ''))) {
          return { status: 'already deleted' }
        }
        throw err
      }
    }

    default:
      throw new Error(`Unknown operation: ${(op as any).op}`)
  }
}

// Handle OPTIONS for CORS preflight
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  })
}
