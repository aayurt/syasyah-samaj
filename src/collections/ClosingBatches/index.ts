import {
  isBillingUser,
  isCentralUser,
  isIllakaUser,
  userTenantId,
} from '@/access/tenantScoped'
import {
  resolveAccountingEntityId,
  resolveUserAccountingEntityId,
} from '@/utilities/accountingEntity'
import type { CollectionConfig } from 'payload'
import { extractID } from '@/utilities/extractID'
import { sumPostedByAccount } from '@/utilities/journalSums'
import { summarizeOpeningPositions } from '@/utilities/openingPositions'
import { round2, toNum } from '@/utilities/journalValidation'
import {
  computeClosingReadiness,
  evaluateClosingCandidates,
} from '@/utilities/closingReadiness'

type BranchState = {
  branch: number
  branchName: string
  status: 'pending' | 'validated' | 'je_created' | 'ob_reconciled' | 'completed' | 'failed'
  error: string | null
  closingJournalEntry: number | null
  carriedAccounts: number
  generatedOpeningBalances: number[]
  recognizedOpeningBalances: number[]
  independentSuccessorOBsPreserved: boolean
}

function parseBranchResults(raw: any): BranchState[] {
  return (Array.isArray(raw) ? raw : []).map((r: any) => ({
    branch: Number(r.branch),
    branchName: String(r.branchName ?? ''),
    status: (r.status as BranchState['status']) || 'pending',
    error: r.error ?? null,
    closingJournalEntry: r.closingJournalEntry != null ? Number(r.closingJournalEntry) : null,
    carriedAccounts: Number(r.carriedAccounts || 0),
    generatedOpeningBalances: Array.isArray(r.generatedOpeningBalances)
      ? r.generatedOpeningBalances.map((x: any) => Number(typeof x === 'object' ? x.id : x)).filter(Boolean)
      : [],
    recognizedOpeningBalances: Array.isArray(r.recognizedOpeningBalances)
      ? r.recognizedOpeningBalances.map((x: any) => Number(typeof x === 'object' ? x.id : x)).filter(Boolean)
      : [],
    independentSuccessorOBsPreserved: Boolean(r.independentSuccessorOBsPreserved),
  }))
}

async function persistBatchState(req: any, batchId: number, patch: Record<string, unknown>) {
  await req.payload.update({
    collection: 'closing-batches',
    id: batchId,
    data: patch as any,
    overrideAccess: true,
  })
}

// Advisory lock held on a single dedicated connection for the whole critical
// section. Session-level locks are released only by the acquiring session, so
// we keep one client checked out until finally.
async function acquireAdvisoryLock(req: any, key: string): Promise<{ client: any; locked: boolean }> {
  const pool = (req.payload.db as any)?.pool
  if (!pool) return { client: null, locked: true }
  const client = await pool.connect()
  try {
    const res = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS locked', [key])
    const locked = Boolean(res?.rows?.[0]?.locked)
    if (!locked) {
      client.release()
      return { client: null, locked: false }
    }
    return { client, locked: true }
  } catch (e) {
    client.release()
    throw e
  }
}

async function releaseAdvisoryLock(client: any, key: string): Promise<void> {
  if (!client) return
  try {
    await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key])
  } catch { /* ignore */ }
  try { client.release() } catch { /* ignore */ }
}

/**
 * Year-end inputs for one branch: posted ledger movement by account plus the
 * canonical, provenance-aware opening position.
 *
 * Opening positions come from `summarizeOpeningPositions` (the same rules the
 * balance/report endpoints use) so a posted opening-balance row that is already
 * represented by its linked posted journal entry is counted exactly once. The
 * previous hand-rolled version added every posted opening-balance row on top of
 * the posted journal movement, which double-counted linked rows and inflated
 * the carry-forward into the successor year.
 *
 * The returned `openingByAccount` map is directional (positive = debit,
 * negative = credit), matching `opening-balances.amount`.
 */
async function computeBranchYearEnd(payload: any, branchId: number, sourceFyId: number) {
  const sums = await sumPostedByAccount(payload, {
    tenant: { equals: branchId },
    fiscalYear: { equals: sourceFyId },
  }, true)

  const obRes = await payload.find({
    collection: 'opening-balances',
    where: {
      and: [
        { fiscalYear: { equals: sourceFyId } },
        { tenant: { equals: branchId } },
      ],
    },
    limit: 2000,
    depth: 0,
    overrideAccess: true,
  })
  const obDocs = (obRes.docs as any[]) || []
  const linkedJeIds = Array.from(
    new Set(
      obDocs
        .map((d) => {
          const pj = d.postedJournalEntry
          const raw = pj && typeof pj === 'object' ? pj.id : pj
          return raw == null || raw === '' ? null : Number(raw)
        })
        .filter((id): id is number => id != null && Number.isFinite(id)),
    ),
  )
  const linkedJes = linkedJeIds.length
    ? (((await payload.find({
        collection: 'journal-entries',
        where: { id: { in: linkedJeIds } },
        limit: linkedJeIds.length,
        depth: 0,
        overrideAccess: true,
      }))?.docs as any[]) || [])
    : []
  const positions = summarizeOpeningPositions(obDocs, linkedJes)

  const acctRes = await payload.find({
    collection: 'gl-accounts',
    where: { tenant: { equals: branchId } },
    limit: 1000,
    depth: 0,
    overrideAccess: true,
  })
  const accounts = acctRes.docs as any[]

  const openingByAccount = new Map<number, number>()
  const hasFyStoreRows = positions.tenantsWithPositions.has(Number(branchId))
  for (const a of accounts) {
    const id = Number(a.id)
    if (!Number.isFinite(id)) continue
    if (hasFyStoreRows) {
      // Canonical FY store wins for the whole tenant; no per-account legacy mix.
      const s = positions.openingSums.get(id)
      openingByAccount.set(id, round2((s?.debit ?? 0) - (s?.credit ?? 0)))
    } else {
      openingByAccount.set(id, round2(toNum(a.openingBalance)))
    }
  }

  return { sums, openingByAccount, accounts, positions }
}

function expectedCarryForward(accounts: any[], sums: Map<number, { debit: number; credit: number }>, openingByAccount: Map<number, number>) {
  const carry: { account: number; amount: number }[] = []
  for (const a of accounts) {
    if (a.type === 'income' || a.type === 'expense') continue
    const s = sums.get(Number(a.id)) || { debit: 0, credit: 0 }
    const balance = round2((openingByAccount.get(Number(a.id)) ?? 0) + s.debit - s.credit)
    if (Math.abs(balance) >= 0.01) carry.push({ account: Number(a.id), amount: balance })
  }
  return carry
}

export const ClosingBatches: CollectionConfig = {
  slug: 'closing-batches',
  labels: { singular: 'Closing Batch', plural: 'Closing Batches' },
  admin: {
    useAsTitle: 'id',
    group: 'Billing',
    defaultColumns: ['parent', 'sourceFiscalYear', 'successorFiscalYear', 'status', 'initiatedBy', 'completedAt'],
    description: 'Auditable, idempotent, resumable year-end closing batches across all branches of a parent accounting entity.',
  },
  access: {
    create: ({ req }) => isCentralUser(req.user),
    read: async ({ req }) => {
      if (!req.user) return false
      if (isCentralUser(req.user)) return true
      if (isIllakaUser(req.user)) {
        const parentId = await resolveUserAccountingEntityId(req.payload, req.user)
        return parentId ? { parent: { equals: parentId } } : false
      }
      return false
    },
    update: ({ req }) => isCentralUser(req.user),
    delete: ({ req }) => isCentralUser(req.user),
  },
  endpoints: [
    {
      path: '/initiate',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user) || !isCentralUser(req.user)) {
          return Response.json({ error: 'Unauthorized: central user required.' }, { status: 401 })
        }
        const body = (await req.json?.().catch(() => ({}))) as { sourceFiscalYear?: number; parent?: number }
        if (!body?.sourceFiscalYear) {
          return Response.json({ error: 'sourceFiscalYear is required.' }, { status: 400 })
        }

        const sourceFy = await req.payload.findByID({
          collection: 'fiscal-years', id: body.sourceFiscalYear, depth: 0, overrideAccess: true,
        }) as any
        if (!sourceFy) return Response.json({ error: 'Source fiscal year not found.' }, { status: 404 })

        const parentIdRaw = body.parent ?? sourceFy.tenant
        const parentId = await resolveAccountingEntityId(req.payload, parentIdRaw)
        if (!parentId) return Response.json({ error: 'Could not resolve parent accounting entity.' }, { status: 400 })
        const fyTenant = Number(extractID(sourceFy.tenant))
        if (fyTenant !== Number(parentId)) {
          return Response.json({ error: 'Fiscal year does not belong to the parent accounting entity.' }, { status: 400 })
        }

        const nextRes = await req.payload.find({
          collection: 'fiscal-years',
          where: { and: [{ tenant: { equals: parentId } }, { bs_year: { equals: (Number(sourceFy.bs_year) || 0) + 1 } }] },
          limit: 1, depth: 0, overrideAccess: true,
        })
        const successorFy = nextRes.docs?.[0] as any
        if (!successorFy) {
          return Response.json({ error: `Create the successor fiscal year (BS ${(Number(sourceFy.bs_year) || 0) + 1}) first.` }, { status: 400 })
        }

        const lockKey = `closing:${parentId}:${body.sourceFiscalYear}:${successorFy.id}`
        const { client, locked } = await acquireAdvisoryLock(req, lockKey)
        if (!locked) {
          return Response.json({ error: 'Closing is already in progress for this fiscal year.' }, { status: 409 })
        }

        try {
          const existingRes = await req.payload.find({
            collection: 'closing-batches',
            where: {
              and: [
                { parent: { equals: parentId } },
                { sourceFiscalYear: { equals: body.sourceFiscalYear } },
                { successorFiscalYear: { equals: successorFy.id } },
                { status: { not_equals: 'reversed' } },
              ],
            },
            limit: 1, depth: 0, overrideAccess: true,
          })
          let batch = existingRes.docs?.[0] as any

          if (batch?.status === 'completed') {
            return Response.json({ message: 'Closing already completed for this fiscal year. Returning existing batch.', batch, idempotent: true })
          }

          if (sourceFy.status === 'closed' && batch?.status !== 'in_progress' && batch?.status !== 'failed') {
            return Response.json({ error: 'Source fiscal year is already closed.' }, { status: 400 })
          }

          const userId = (req.user as any)?.id ?? null
          const now = new Date().toISOString()

          const branchesRes = await req.payload.find({
            collection: 'tenants',
            where: { or: [{ parent: { equals: parentId } }, { id: { equals: parentId } }] },
            limit: 1000, depth: 0, overrideAccess: true,
          })
          const branches = branchesRes.docs as any[]
          if (branches.length === 0) return Response.json({ error: 'No branches found for parent accounting entity.' }, { status: 400 })

          const expectedBranchIds = branches.map((b: any) => Number(b.id))

          if (!batch) {
            batch = await req.payload.create({
              collection: 'closing-batches',
              data: {
                parent: parentId,
                sourceFiscalYear: body.sourceFiscalYear,
                successorFiscalYear: successorFy.id,
                status: 'in_progress',
                initiatedBy: userId,
                startedAt: now,
                expectedBranches: expectedBranchIds.map((id) => ({ id })),
                branchResults: branches.map((b: any) => ({
                  branch: Number(b.id), branchName: b.name, status: 'pending', error: null,
                  closingJournalEntry: null, carriedAccounts: 0,
                  generatedOpeningBalances: [], recognizedOpeningBalances: [],
                  independentSuccessorOBsPreserved: false,
                })),
                generatedJournalEntries: [],
                generatedOpeningBalances: [],
                reversalReferences: [],
                errors: [],
              } as any,
              overrideAccess: true,
            }) as any
          } else {
            const states = parseBranchResults(batch.branchResults)
            // Branch snapshot: use expectedBranches if present; else migrate.
            const snapRaw = batch.expectedBranches
            const snap = Array.isArray(snapRaw)
              ? snapRaw.map((x: any) => Number(typeof x === 'object' ? x.id : x)).filter(Boolean)
              : expectedBranchIds
            // Add any new branches to state but keep snapshot as the authoritative scope.
            for (const b of branches) {
              if (!states.find((s) => s.branch === Number(b.id))) {
                states.push({ branch: Number(b.id), branchName: b.name, status: 'pending', error: null, closingJournalEntry: null, carriedAccounts: 0, generatedOpeningBalances: [], recognizedOpeningBalances: [], independentSuccessorOBsPreserved: false })
              }
            }
            await persistBatchState(req, batch.id, { status: 'in_progress', expectedBranches: snap.map((id: number) => ({ id })), branchResults: states, errors: [] })
            batch = await req.payload.findByID({ collection: 'closing-batches', id: batch.id, depth: 0, overrideAccess: true }) as any
          }

          let states = parseBranchResults(batch.branchResults)
          const snapRaw2 = batch.expectedBranches
          const expectedSnap = Array.isArray(snapRaw2)
            ? snapRaw2.map((x: any) => Number(typeof x === 'object' ? x.id : x)).filter(Boolean)
            : expectedBranchIds
          const errors: string[] = []
          let failed = false

          // Process only the snapshot branches (stable scope).
          const toProcess = branches.filter((b: any) => expectedSnap.includes(Number(b.id)))

          for (const branch of toProcess) {
            const branchId = Number(branch.id)
            let st = states.find((s) => s.branch === branchId)!
            if (st.status === 'completed') continue
            st.status = 'pending'
            st.error = null

            try {
              const drafts = await req.payload.find({
                collection: 'journal-entries',
                where: { and: [{ tenant: { equals: branchId } }, { fiscalYear: { equals: body.sourceFiscalYear } }, { status: { not_equals: 'posted' } }] },
                limit: 1, depth: 0, overrideAccess: true,
              })
              if (drafts.totalDocs > 0) throw new Error(`Branch ${branch.name}: unposted draft journal entries exist.`)

              const nonTerminalOB = await req.payload.find({
                collection: 'opening-balances',
                where: { and: [{ tenant: { equals: branchId } }, { fiscalYear: { equals: body.sourceFiscalYear } }, { status: { in: ['draft', 'approved'] } }] },
                limit: 1, depth: 0, overrideAccess: true,
              })
              if (nonTerminalOB.totalDocs > 0) throw new Error(`Branch ${branch.name}: opening balances are not fully posted.`)

              const { sums, openingByAccount, accounts } = await computeBranchYearEnd(req.payload, branchId, Number(body.sourceFiscalYear))
              let branchDebit = 0, branchCredit = 0
              for (const s of sums.values()) { branchDebit += s.debit; branchCredit += s.credit }
              if (Math.abs(round2(branchDebit - branchCredit)) >= 0.01) {
                throw new Error(`Branch ${branch.name}: ledger out of balance (diff ${round2(branchDebit - branchCredit)}).`)
              }

              const isNonProfit = branch.isNonProfit === true
              const closingRole = isNonProfit ? 'accumulated_fund' : 'retained_earnings'
              const closingAcctRes = await req.payload.find({
                collection: 'gl-accounts',
                where: { and: [{ tenant: { equals: branchId } }, { closingRole: { equals: closingRole } }] },
                limit: 50, depth: 0, overrideAccess: true,
              })
              // Phase 5.3.1 — reuse the readiness rules instead of taking the
              // first matching row: exactly one expected-role account, equity,
              // active, posting-eligible, matching section and tenant.
              const closingReadiness = evaluateClosingCandidates({
                tenant: branch,
                expectedRole: closingRole,
                accounts: closingAcctRes.docs ?? [],
              })
              if (!closingReadiness.ready || !closingReadiness.closingAccount) {
                const detail = closingReadiness.checks
                  .filter((c) => !c.ok)
                  .map((c) => `${c.code}: ${c.detail}`)
                  .join('; ')
                throw new Error(`Branch ${branch.name}: no GL account configured with closing role '${closingRole}'.${detail ? ` ${detail}` : ''}`)
              }
              const closingAccount = await req.payload.findByID({
                collection: 'gl-accounts',
                id: closingReadiness.closingAccount.id,
                depth: 0, overrideAccess: true,
              }).catch(() => null) as any
              if (!closingAccount) throw new Error(`Branch ${branch.name}: no GL account configured with closing role '${closingRole}'.`)

              st.status = 'validated'

              // Durable JE idempotency: look up by closingBatch + branch first.
              let closingJeId = st.closingJournalEntry
              if (closingJeId) {
                const exists = await req.payload.findByID({ collection: 'journal-entries', id: closingJeId, depth: 0, overrideAccess: true }).catch(() => null)
                if (!exists) closingJeId = null
              }
              if (!closingJeId) {
                const existingJe = await req.payload.find({
                  collection: 'journal-entries',
                  where: { and: [{ tenant: { equals: branchId } }, { closingBatch: { equals: batch.id } }] },
                  limit: 1, depth: 0, overrideAccess: true,
                })
                if (existingJe.docs?.[0]) {
                  closingJeId = Number(existingJe.docs[0].id)
                }
              }
              if (!closingJeId) {
                const closingLines: any[] = []
                for (const a of accounts) {
                  if (a.type !== 'income' && a.type !== 'expense') continue
                  const s = sums.get(Number(a.id)) || { debit: 0, credit: 0 }
                  const universalBalance = round2((openingByAccount.get(Number(a.id)) ?? 0) + s.debit - s.credit)
                  if (Math.abs(universalBalance) < 0.01) continue
                  const amt = Math.abs(universalBalance)
                  if (a.type === 'income') {
                    closingLines.push({ account: Number(a.id), debit: amt })
                    closingLines.push({ account: Number(closingAccount.id), credit: amt })
                  } else {
                    closingLines.push({ account: Number(a.id), credit: amt })
                    closingLines.push({ account: Number(closingAccount.id), debit: amt })
                  }
                }
                if (closingLines.length > 0) {
                  let d = 0, c = 0
                  for (const l of closingLines) { d += toNum(l.debit); c += toNum(l.credit) }
                  if (Math.abs(round2(d - c)) >= 0.01) throw new Error(`Branch ${branch.name}: closing entries do not balance.`)
                  const fyEnd = String(sourceFy.endDate || sourceFy.startDate).slice(0, 10)
                  const je = await req.payload.create({
                    collection: 'journal-entries',
                    data: {
                      date: fyEnd,
                      narration: `Year-end closing — ${branch.name} — ${sourceFy.label || sourceFy.id}`,
                      status: 'posted',
                      tenant: branchId,
                      fiscalYear: Number(body.sourceFiscalYear),
                      closingBatch: batch.id,
                      lines: closingLines,
                    } as any,
                    overrideAccess: true,
                  }) as any
                  closingJeId = Number(je.id)
                }
              }
              st.closingJournalEntry = closingJeId
              st.status = 'je_created'
              await persistBatchState(req, batch.id, { branchResults: states, generatedJournalEntries: states.flatMap((s) => s.closingJournalEntry ? [s.closingJournalEntry] : []) })

              // Step 2: Successor OB reconciliation & generation (idempotent)
              const carry = expectedCarryForward(accounts, sums, openingByAccount)
              const carryNet = round2(carry.reduce((t, x) => t + x.amount, 0))
              if (Math.abs(carryNet) >= 0.01) throw new Error(`Branch ${branch.name}: carried positions net to ${carryNet} (unbalanced).`)

              const existingSucc = await req.payload.find({
                collection: 'opening-balances',
                where: { and: [{ tenant: { equals: branchId } }, { fiscalYear: { equals: successorFy.id } }] },
                limit: 2000, depth: 0, overrideAccess: true,
              })
              const existingByAcct = new Map<number, any[]>()
              for (const ob of existingSucc.docs as any[]) {
                const aid = Number(ob.account)
                if (!existingByAcct.has(aid)) existingByAcct.set(aid, [])
                existingByAcct.get(aid)!.push(ob)
              }

              const expectedByAcct = new Map<number, number>(carry.map((c) => [c.account, c.amount]))
              const diffs: string[] = []
              const recognized: number[] = [...st.recognizedOpeningBalances]
              const generated: number[] = [...st.generatedOpeningBalances]

              for (const [acct, expectedAmt] of expectedByAcct.entries()) {
                const existing = existingByAcct.get(acct) || []
                if (existing.length === 0) continue
                const postedExisting = existing.filter((e) => e.status === 'posted')
                const existingSum = round2(postedExisting.reduce((t, e) => t + toNum(e.amount), 0))
                if (Math.abs(existingSum - expectedAmt) < 0.01) {
                  for (const e of postedExisting) {
                    const cb = e.closingBatch ? Number(extractID(e.closingBatch)) : null
                    if (cb === Number(batch.id)) {
                      if (!generated.includes(Number(e.id))) generated.push(Number(e.id))
                    } else if (cb == null) {
                      if (!recognized.includes(Number(e.id))) {
                        await req.payload.update({
                          collection: 'opening-balances', id: e.id,
                          data: { closingBatch: batch.id } as any, overrideAccess: true,
                        })
                        recognized.push(Number(e.id))
                      }
                    } else {
                      diffs.push(`acct ${acct}: linked to different closing batch ${cb}`)
                    }
                  }
                } else {
                  diffs.push(`acct ${acct}: expected ${expectedAmt}, found ${existingSum}`)
                }
              }

              if (diffs.length > 0) {
                throw new Error(`Branch ${branch.name}: successor opening balance mismatch: ${diffs.join('; ')}`)
              }

              for (const c of carry) {
                const existing = (existingByAcct.get(c.account) || []).filter((e) => e.status === 'posted')
                const existingSum = round2(existing.reduce((t, e) => t + toNum(e.amount), 0))
                if (Math.abs(existingSum - c.amount) < 0.01) continue
                // Idempotency: skip if a generated OB for this account already exists in this batch
                const already = existing.find((e) => e.closingBatch && Number(extractID(e.closingBatch)) === Number(batch.id))
                if (already) continue
                const created = await req.payload.create({
                  collection: 'opening-balances',
                  data: {
                    account: c.account,
                    fiscalYear: successorFy.id,
                    amount: c.amount,
                    tenant: branchId,
                    status: 'posted',
                    postedToJournal: false,
                    createdBy: userId,
                    updatedBy: userId,
                    closingBatch: batch.id,
                  } as any,
                  overrideAccess: true,
                }) as any
                generated.push(Number(created.id))
              }

              st.generatedOpeningBalances = generated
              st.recognizedOpeningBalances = recognized
              st.carriedAccounts = carry.length
              st.independentSuccessorOBsPreserved = recognized.length > 0
              st.status = 'completed'
              st.error = null
              await persistBatchState(req, batch.id, {
                branchResults: states,
                generatedJournalEntries: states.flatMap((s) => s.closingJournalEntry ? [s.closingJournalEntry] : []),
                generatedOpeningBalances: states.flatMap((s) => s.generatedOpeningBalances || []),
              })
            } catch (err: any) {
              st.status = 'failed'
              st.error = err?.message || 'Unknown error'
              failed = true
              errors.push(st.error as string)
              await persistBatchState(req, batch.id, { branchResults: states, errors })
            }
          }

          // Verify all expected snapshot branches completed.
          const allExpectedCompleted = expectedSnap.every((bid: number) => {
            const s = states.find((x) => x.branch === bid)
            return s?.status === 'completed'
          })
          const allCompleted = allExpectedCompleted && states.filter((s) => expectedSnap.includes(s.branch)).every((s) => s.status === 'completed')
          const finalStatus = allCompleted ? 'completed' : 'failed'
          const finishPatch: any = {
            status: finalStatus,
            branchResults: states,
            errors: allCompleted ? [] : errors,
            generatedJournalEntries: states.flatMap((s) => s.closingJournalEntry ? [s.closingJournalEntry] : []),
            generatedOpeningBalances: states.flatMap((s) => s.generatedOpeningBalances || []),
          }
          if (allCompleted) finishPatch.completedAt = new Date().toISOString()

          await persistBatchState(req, batch.id, finishPatch)

          if (allCompleted) {
            await req.payload.update({
              collection: 'fiscal-years', id: body.sourceFiscalYear,
              data: { status: 'closed' }, context: { currentId: body.sourceFiscalYear }, overrideAccess: true,
            })
          }

          const updatedBatch = await req.payload.findByID({ collection: 'closing-batches', id: batch.id, depth: 0, overrideAccess: true })
          return Response.json({
            message: allCompleted ? `Year closed. ${toProcess.length} branch(es) processed.` : `Closing failed: ${errors.join('; ')}`,
            batch: updatedBatch,
            failed: !allCompleted,
          }, { status: allCompleted ? 200 : 400 })
        } finally {
          await releaseAdvisoryLock(client, lockKey)
        }
      },
    },

    {
      path: '/:id/reopen',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user) || !isCentralUser(req.user)) {
          return Response.json({ error: 'Unauthorized: central user required.' }, { status: 401 })
        }
        try {
          const id = Number(req.routeParams?.id)
          const batch = await req.payload.findByID({ collection: 'closing-batches', id, depth: 0, overrideAccess: true }) as any
          if (!batch) return Response.json({ error: 'Closing batch not found.' }, { status: 404 })
          if (batch.status !== 'completed') return Response.json({ error: 'Only completed batches can be reopened.' }, { status: 400 })

          const parentId = Number(extractID(batch.parent))
          const sourceFyId = Number(extractID(batch.sourceFiscalYear))
          const successorFyId = Number(extractID(batch.successorFiscalYear))

          const branchesRes = await req.payload.find({
            collection: 'tenants',
            where: { or: [{ parent: { equals: parentId } }, { id: { equals: parentId } }] },
            limit: 1000, depth: 0, overrideAccess: true,
          })
          const branches = branchesRes.docs as any[]

          // Expanded successor activity detection
          for (const branch of branches) {
            const bid = Number(branch.id)

            const succJournals = await req.payload.find({
              collection: 'journal-entries',
              where: { and: [{ tenant: { equals: bid } }, { fiscalYear: { equals: successorFyId } }, { status: { equals: 'posted' } }] },
              limit: 1, depth: 0, overrideAccess: true,
            })
            if (succJournals.totalDocs > 0) {
              return Response.json({ error: `Reopening blocked: successor-year journal activity exists for branch ${branch.name}.` }, { status: 400 })
            }

            const succOB = await req.payload.find({
              collection: 'opening-balances',
              where: { and: [{ tenant: { equals: bid } }, { fiscalYear: { equals: successorFyId } }, { status: { equals: 'posted' } }] },
              limit: 1000, depth: 0, overrideAccess: true,
            })
            for (const ob of succOB.docs as any[]) {
              const cb = ob.closingBatch ? Number(extractID(ob.closingBatch)) : null
              if (cb !== id) {
                return Response.json({ error: `Reopening blocked: manual/unrelated successor opening balance exists for branch ${branch.name}.` }, { status: 400 })
              }
              // Recognized independent OBs: block reopen unless explicitly reconciled.
              const states = parseBranchResults(batch.branchResults)
              const recognized = new Set<number>(states.flatMap((s) => s.recognizedOpeningBalances || []))
              if (recognized.has(Number(ob.id))) {
                return Response.json({ error: `Reopening blocked: successor opening balance ${ob.id} was an independent balance recognized during closing; reconcile it manually before reopening.` }, { status: 400 })
              }
            }

            const succOBB = await req.payload.find({
              collection: 'opening_balance_batches',
              where: { and: [{ tenant: { equals: bid } }, { fiscal_year: { equals: successorFyId } }] },
              limit: 1, depth: 0, overrideAccess: true,
            })
            if (succOBB.totalDocs > 0) {
              return Response.json({ error: `Reopening blocked: successor opening-balance batch exists for branch ${branch.name}.` }, { status: 400 })
            }

            const succStock = await req.payload.find({
              collection: 'stock-movements',
              where: { and: [{ tenant: { equals: bid } }, { fiscalYear: { equals: successorFyId } }] },
              limit: 1, depth: 0, overrideAccess: true,
            }).catch(() => ({ totalDocs: 0, docs: [] }))
            if ((succStock as any).totalDocs > 0) {
              return Response.json({ error: `Reopening blocked: successor-year stock movements exist for branch ${branch.name}.` }, { status: 400 })
            }

            for (const col of ['documents', 'expense-claims', 'payroll-runs']) {
              const res = await req.payload.find({
                collection: col as any,
                where: { and: [{ tenant: { equals: bid } }, { fiscalYear: { equals: successorFyId } }] },
                limit: 1, depth: 0, overrideAccess: true,
              }).catch(() => ({ totalDocs: 0 }))
              if ((res as any).totalDocs > 0) {
                return Response.json({ error: `Reopening blocked: successor-year ${col} activity exists for branch ${branch.name}.` }, { status: 400 })
              }
            }
          }

          const userId = (req.user as any)?.id ?? null
          const now = new Date().toISOString()
          const reversalRefs: any[] = []

          for (const jeId of (batch.generatedJournalEntries || [])) {
            const rawId = Number(typeof jeId === 'object' ? jeId.id : jeId)
            if (!rawId) continue
            const je = await req.payload.findByID({ collection: 'journal-entries', id: rawId, depth: 0, overrideAccess: true }).catch(() => null) as any
            if (!je) continue
            const lines = (je.lines || []).map((l: any) => ({
              account: typeof l.account === 'object' ? l.account.id : l.account,
              debit: toNum(l.credit),
              credit: toNum(l.debit),
            }))
            const reversalJe = await req.payload.create({
              collection: 'journal-entries',
              data: {
                date: String((await req.payload.findByID({ collection: 'fiscal-years', id: sourceFyId, depth: 0, overrideAccess: true }) as any)?.endDate || '').slice(0, 10),
                narration: `Reversal of year-end closing — batch ${id}`,
                status: 'posted',
                tenant: typeof je.tenant === 'object' ? je.tenant.id : je.tenant,
                fiscalYear: sourceFyId,
                lines,
              } as any,
              overrideAccess: true,
            }) as any
            reversalRefs.push({ kind: 'journal-entry', originalId: rawId, reversalId: reversalJe.id })
          }

          const states = parseBranchResults(batch.branchResults)
          const generatedOBIds = new Set<number>(states.flatMap((s) => s.generatedOpeningBalances || []))
          for (const obId of generatedOBIds) {
            const ob = await req.payload.findByID({ collection: 'opening-balances', id: obId, depth: 0, overrideAccess: true }).catch(() => null) as any
            if (!ob) continue
            if (ob.status === 'reversed') continue
            const amt = toNum(ob.amount)
            await req.payload.update({
              collection: 'opening-balances', id: ob.id,
              data: { status: 'reversed', reversedBy: userId, reversedAt: now, reversalReason: `Year-end closing reopen (batch ${id})`, updatedBy: userId } as any,
              overrideAccess: true,
            })
            const mirror = await req.payload.create({
              collection: 'opening-balances',
              data: {
                account: typeof ob.account === 'object' ? ob.account.id : ob.account,
                fiscalYear: successorFyId,
                amount: -amt,
                tenant: typeof ob.tenant === 'object' ? ob.tenant.id : ob.tenant,
                status: 'posted',
                postedToJournal: false,
                sourceBatch: ob.id,
                closingBatch: id,
                createdBy: userId,
                updatedBy: userId,
              } as any,
              overrideAccess: true,
            }) as any
            reversalRefs.push({ kind: 'opening-balance', originalId: ob.id, mirrorId: mirror.id })
          }

          const recognizedOBIds = new Set<number>(states.flatMap((s) => s.recognizedOpeningBalances || []))
          for (const obId of recognizedOBIds) {
            const ob = await req.payload.findByID({ collection: 'opening-balances', id: obId, depth: 0, overrideAccess: true }).catch(() => null) as any
            if (!ob) continue
            if (Number(extractID(ob.closingBatch)) === id) {
              await req.payload.update({ collection: 'opening-balances', id: obId, data: { closingBatch: null } as any, overrideAccess: true })
              reversalRefs.push({ kind: 'recognized-opening-balance-unlinked', id: obId })
            }
          }

          await req.payload.update({
            collection: 'fiscal-years', id: sourceFyId,
            data: { status: 'open' }, context: { currentId: sourceFyId }, overrideAccess: true,
          })

          await req.payload.update({
            collection: 'closing-batches', id,
            data: { status: 'reversed', reversedAt: now, reversedBy: userId, reversalReferences: reversalRefs } as any,
            overrideAccess: true,
          })

          return Response.json({ message: `Reopened closing batch ${id}. Generated records reversed; recognized independent balances preserved.`, reversed: true, reversalReferences: reversalRefs })
        } catch (err) {
          return Response.json({ error: (err as Error).message || 'Reopen failed' }, { status: 400 })
        }
      },
    },    {
      // Phase 5.3.1 — read-only closing readiness for the parent accounting
      // entity and every selected branch. No writes: never creates, selects or
      // reassigns a closing account.
      path: '/readiness',
      method: 'get',
      handler: async (req) => {
        if (!isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        try {
          const { searchParams } = new URL(req.url || '/')
          const requested = searchParams.get('tenant')
          const central = isCentralUser(req.user)
          const userEntity = await resolveUserAccountingEntityId(req.payload, req.user)

          let parentId: number | string | undefined
          if (requested) {
            parentId = requested
          } else if (central) {
            parentId = userEntity as any
          } else {
            parentId = userTenantId(req.user) as any
          }
          if (parentId == null) {
            return Response.json({ error: 'tenant is required.' }, { status: 400 })
          }

          if (central && requested && userEntity != null) {
            const requestedTenant = (await req.payload
              .findByID({ collection: 'tenants', id: requested, depth: 0, overrideAccess: true })
              .catch(() => null)) as any
            const requestedParent = requestedTenant?.parent
              ? extractID(requestedTenant.parent)
              : requestedTenant?.id
            if (
              requestedParent != null &&
              String(requestedParent) !== String(userEntity) &&
              String(requestedTenant?.id) !== String(userEntity)
            ) {
              return Response.json(
                { error: 'Forbidden: tenant is outside your accounting entity.' },
                { status: 403 },
              )
            }
          }
          if (!central) {
            const own = userTenantId(req.user)
            if (own != null && String(parentId) !== String(own) && String(parentId) !== String(userEntity)) {
              return Response.json(
                { error: 'Forbidden: branch users may only read their own entity.' },
                { status: 403 },
              )
            }
          }

          const branchIds = searchParams
            .getAll('branch')
            .flatMap((v) => v.split(','))
            .map((v) => v.trim())
            .filter(Boolean)

          const report = await computeClosingReadiness(req.payload, {
            parentId: parentId as any,
            branchIds: branchIds.length ? branchIds : undefined,
          })
          return Response.json(report)
        } catch (error: any) {
          return Response.json(
            { error: error?.message ? String(error.message) : 'Readiness check failed.' },
            { status: 400 },
          )
        }
      },
    },

  ],
  fields: [
    { name: 'parent', type: 'relationship', relationTo: 'tenants', required: true, admin: { position: 'sidebar' } },
    { name: 'sourceFiscalYear', type: 'relationship', relationTo: 'fiscal-years', required: true },
    { name: 'successorFiscalYear', type: 'relationship', relationTo: 'fiscal-years', required: true },
    {
      name: 'status', type: 'select', required: true, defaultValue: 'pending',
      options: [
        { label: 'Pending', value: 'pending' },
        { label: 'In progress', value: 'in_progress' },
        { label: 'Completed', value: 'completed' },
        { label: 'Failed', value: 'failed' },
        { label: 'Reversed', value: 'reversed' },
      ],
      admin: { position: 'sidebar' },
    },
    { name: 'initiatedBy', type: 'relationship', relationTo: 'users', admin: { position: 'sidebar' } },
    { name: 'startedAt', type: 'date', admin: { position: 'sidebar' } },
    { name: 'completedAt', type: 'date', admin: { position: 'sidebar' } },
    { name: 'reversedAt', type: 'date', admin: { position: 'sidebar' } },
    { name: 'reversedBy', type: 'relationship', relationTo: 'users', admin: { position: 'sidebar' } },
    {
      name: 'expectedBranches', type: 'array',
      fields: [{ name: 'id', type: 'number' }],
      admin: { description: 'Stable snapshot of branch IDs captured at initiation.' },
    },
    {
      name: 'branchResults', type: 'array',
      fields: [
        { name: 'branch', type: 'number' },
        { name: 'branchName', type: 'text' },
        { name: 'status', type: 'text' },
        { name: 'error', type: 'text' },
        { name: 'closingJournalEntry', type: 'number' },
        { name: 'carriedAccounts', type: 'number' },
        { name: 'generatedOpeningBalances', type: 'array', fields: [{ name: 'id', type: 'number' }] },
        { name: 'recognizedOpeningBalances', type: 'array', fields: [{ name: 'id', type: 'number' }] },
        { name: 'independentSuccessorOBsPreserved', type: 'checkbox' },
      ],
    },
    { name: 'generatedJournalEntries', type: 'array', fields: [{ name: 'id', type: 'number' }] },
    { name: 'generatedOpeningBalances', type: 'array', fields: [{ name: 'id', type: 'number' }] },
    { name: 'reversalReferences', type: 'array', fields: [{ name: 'kind', type: 'text' }, { name: 'originalId', type: 'number' }, { name: 'reversalId', type: 'number' }, { name: 'mirrorId', type: 'number' }, { name: 'id', type: 'number' }] },
    { name: 'errors', type: 'array', fields: [{ name: 'message', type: 'text' }] },
  ],
  hooks: {},
}
