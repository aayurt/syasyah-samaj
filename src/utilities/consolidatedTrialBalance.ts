import { extractID } from '@/utilities/extractID'
import { sumPostedByAccount } from '@/utilities/journalSums'
import { resolveReportPeriod, toAccountingLocalISO } from '@/utilities/fiscalPeriod'
import { resolveAccountingEntityId, resolveUserAccountingEntityId } from '@/utilities/accountingEntity'
import { ensureMappingValid } from '@/utilities/accountMappingValidation'
import { toNum, round2 } from '@/utilities/journalValidation'

export type ConsolidatedParams = {
  fiscalYear?: string | number | null
  from?: string
  to?: string
  branch?: string | number | null
  includeUnmapped?: boolean
  compare?: string | null
}

async function resolveBranches(payload: any, parentId: any): Promise<any[]> {
  const res = await payload.find({
    collection: 'tenants',
    where: { parent: { equals: parentId } },
    limit: 1000,
    depth: 0,
    overrideAccess: true,
  })
  return (res.docs as any[]) || []
}

export async function computeConsolidatedTrialBalance(payload: any, user: any, params: ConsolidatedParams) {
  const parentId = await resolveUserAccountingEntityId(payload, user)
  if (parentId == null) throw new Error('No accounting entity for user')

  // Validate requested parent (central users may pass parent via... actually parent is from user)
  const branches = await resolveBranches(payload, parentId)
  const allowedTenantIds = [parentId, ...branches.map((b: any) => b.id)]
  const allowedSet = new Set(allowedTenantIds.map(String))

  // Determine target tenants
  let targetTenantIds = [...allowedTenantIds]
  if (params.branch) {
    const bId = String(params.branch)
    if (!allowedSet.has(bId)) throw new Error('Unauthorized tenant')
    targetTenantIds = [params.branch]
  }

  const period = await resolveReportPeriod(payload, {
    fiscalYear: params.fiscalYear ?? undefined,
    from: params.from,
    to: params.to,
  })
  const { from, to, fiscalYearId } = period

  // Fiscal year record for opening-balance handling
  let fyDoc: any = null
  if (fiscalYearId) {
    try { fyDoc = await payload.findByID({ collection: 'fiscal-years', id: fiscalYearId, depth: 0, overrideAccess: true }) } catch { fyDoc = null }
  }
  const fyStart = fyDoc?.startDate ? toAccountingLocalISO(new Date(fyDoc.startDate)) : null
  const fromAfterStart = !!(from && fyStart && new Date(from) > new Date(fyStart))
  const integrityWarnings: string[] = []

  // Period sums per tenant group: we'll compute for all target tenants together
  const extraWhere: any = {}
  if (from) extraWhere.date = { ...extraWhere.date, greater_than_equal: from }
  if (to) extraWhere.date = { ...extraWhere.date, less_than_equal: to }
  if (fiscalYearId) extraWhere.fiscalYear = { equals: fiscalYearId }

  // Period sums (all target tenants)
  const periodSums = await sumPostedByAccount(payload, { ...extraWhere, tenant: { in: targetTenantIds } }, true)

  // Opening sums: posted entries before `from`
  let openingSums = new Map<number, { debit: number; credit: number }>()
  if (from) {
    const beforeWhere: any = { date: { less_than: from } }
    if (fiscalYearId) beforeWhere.fiscalYear = { equals: fiscalYearId }
    beforeWhere.tenant = { in: targetTenantIds }
    openingSums = await sumPostedByAccount(payload, beforeWhere, true)
  }

  // Opening-balance adjustment (per FY, per tenant)
  if (fiscalYearId && fyStart && from) {
    // Fetch opening balances for the FY + target tenants
    const obRes = await payload.find({
      collection: 'opening-balances',
      where: {
        and: [
          { fiscalYear: { equals: fiscalYearId } },
          { tenant: { in: targetTenantIds } },
        ],
      },
      limit: 10000,
      depth: 0,
      overrideAccess: true,
    })
    // Batch-fetch linked journal entries for provenance checks.
    const linkedIds = Array.from(new Set((obRes.docs as any[]).map((o) => o.postedJournalEntry).filter(Boolean).map((x: any) => (typeof x === 'object' ? x.id : x))))
    const linkedJeMap = new Map<number, any>()
    if (linkedIds.length) {
      const jeRes = await payload.find({ collection: 'journal-entries', where: { id: { in: linkedIds } }, limit: 10000, depth: 0, overrideAccess: true })
      for (const j of (jeRes.docs as any[]) || []) linkedJeMap.set(Number(j.id), j)
    }
    for (const ob of (obRes.docs as any[]) || []) {
      const acctId = Number(extractID(ob.account))
      const amount = toNum(ob.amount)
      const tenantId = Number(extractID(ob.tenant))
      // Only adjust if this tenant is in our target set
      if (!targetTenantIds.map(String).includes(String(tenantId))) continue

      const linkedJeId = ob.postedJournalEntry ? Number(typeof ob.postedJournalEntry === 'object' ? ob.postedJournalEntry.id : ob.postedJournalEntry) : null
      const linkedJe = linkedJeId ? linkedJeMap.get(linkedJeId) : null

      // Determine whether this opening balance is already captured by a
      // posted journal entry (via explicit provenance, not date inference).
      let alreadyInSums = false
      if (linkedJeId) {
        if (linkedJe && linkedJe.status === 'posted') {
          alreadyInSums = true
        } else if (linkedJe && linkedJe.status === 'void') {
          // Voided: follow reversal workflow; do not re-add.
          alreadyInSums = true
        } else if (linkedJe && linkedJe.status === 'draft') {
          integrityWarnings.push(`Opening balance ${ob.id} linked journal entry ${linkedJeId} is draft; not added.`)
          alreadyInSums = true
        } else if (!linkedJe) {
          integrityWarnings.push(`Opening balance ${ob.id} linked journal entry ${linkedJeId} not found (missing); integrity error.`)
          alreadyInSums = true
        }
      } else if (ob.postedToJournal === true) {
        // Unresolved historical: postedToJournal=true but no link.
        integrityWarnings.push(`Opening balance ${ob.id} is unresolved (postedToJournal=true but no postedJournalEntry link).`)
        alreadyInSums = true
      } else {
        // Unresolved, postedToJournal=false: add amount (treat as unposted).
        alreadyInSums = false
      }

      const posted = alreadyInSums
      if (fromAfterStart) {
        if (!posted) {
          const s = openingSums.get(acctId) || { debit: 0, credit: 0 }
          if (amount > 0) s.debit += amount
          else s.credit += Math.abs(amount)
          openingSums.set(acctId, s)
        }
      } else {
        if (!posted) {
          const s = openingSums.get(acctId) || { debit: 0, credit: 0 }
          if (amount > 0) s.debit += amount
          else s.credit += Math.abs(amount)
          openingSums.set(acctId, s)
        }
      }
    }
  }

  // Collect all account ids
  const allIds = new Set<number>()
  for (const id of periodSums.keys()) allIds.add(id)
  for (const id of openingSums.keys()) allIds.add(id)

  // Fetch GL accounts
  const acctRes = allIds.size
    ? await payload.find({ collection: 'gl-accounts', where: { id: { in: [...allIds] } }, limit: 10000, depth: 0, overrideAccess: true })
    : { docs: [] }
  const acctById = new Map((acctRes.docs as any[]).map((a: any) => [Number(a.id), a]))

  // Fetch mappings for all source accounts (batch)
  const mappingRes = allIds.size
    ? await payload.find({ collection: 'account-mappings', where: { sourceAccount: { in: [...allIds] }, status: { equals: 'active' } }, limit: 10000, depth: 0, overrideAccess: true })
    : { docs: [] }
  const mappingsByAccount = new Map<number, any>()
  for (const m of (mappingRes.docs as any[]) || []) {
    const sid = Number(extractID(m.sourceAccount))
    mappingsByAccount.set(sid, m)
  }

  // Also fetch inactive/invalid mappings for exception reporting
  const allMappingRes = allIds.size
    ? await payload.find({ collection: 'account-mappings', where: { sourceAccount: { in: [...allIds] } }, limit: 10000, depth: 0, overrideAccess: true })
    : { docs: [] }
  const allMappingsByAccount = new Map<number, any[]>()
  for (const m of (allMappingRes.docs as any[]) || []) {
    const sid = Number(extractID(m.sourceAccount))
    if (!allMappingsByAccount.has(sid)) allMappingsByAccount.set(sid, [])
    allMappingsByAccount.get(sid)!.push(m)
  }

  // Revalidate mappings and classify
  const validMapped = new Map<number, { mapping: any; templateId: number }>() // sourceAccount -> template
  const unmappedAccounts: any[] = []
  const inactiveMappings: any[] = []
  const invalidMappings: any[] = []

  for (const acctId of allIds) {
    const acct = acctById.get(acctId)
    const mappings = allMappingsByAccount.get(acctId) || []
    const activeMapping = mappings.find((m: any) => m.status === 'active')

    if (!activeMapping) {
      // check if there's an inactive mapping
      if (mappings.some((m: any) => m.status === 'inactive')) {
        inactiveMappings.push({ account: acct, mappings })
      } else {
        unmappedAccounts.push({ account: acct })
      }
      continue
    }

    // Revalidate
    const validated = await ensureMappingValid(payload, activeMapping)
    const v = validated?.validation || activeMapping.validation || {}
    const isValid = v.typeCompatible && v.financialStatementCompatible && v.currencyCompatible && v.templateActive

    if (!isValid) {
      invalidMappings.push({ account: acct, mapping: validated })
      continue
    }

    const templateId = Number(extractID(validated.parentTemplateAccount))
    validMapped.set(acctId, { mapping: validated, templateId })
  }

  // Fetch template accounts
  const templateIds = new Set<number>()
  for (const { templateId } of validMapped.values()) templateIds.add(templateId)
  const tmplRes = templateIds.size
    ? await payload.find({ collection: 'coa-template-accounts', where: { id: { in: [...templateIds] } }, limit: 10000, depth: 0, overrideAccess: true })
    : { docs: [] }
  const tmplById = new Map((tmplRes.docs as any[]).map((t: any) => [Number(t.id), t]))

  // Build consolidated mapped rows by template account
  const templateRows = new Map<number, {
    template: any
    openingDebit: number; openingCredit: number
    periodDebit: number; periodCredit: number
    sourceAccounts: number[]
  }>()

  for (const acctId of allIds) {
    const info = validMapped.get(acctId)
    if (!info) continue
    const tid = info.templateId
    if (!templateRows.has(tid)) {
      templateRows.set(tid, {
        template: tmplById.get(tid),
        openingDebit: 0, openingCredit: 0,
        periodDebit: 0, periodCredit: 0,
        sourceAccounts: [],
      })
    }
    const row = templateRows.get(tid)!
    row.sourceAccounts.push(acctId)

    const opening = openingSums.get(acctId) || { debit: 0, credit: 0 }
    const period = periodSums.get(acctId) || { debit: 0, credit: 0 }
    row.openingDebit += opening.debit
    row.openingCredit += opening.credit
    row.periodDebit += period.debit
    row.periodCredit += period.credit
  }

  // Build mapped rows array
  const mappedRows = [...templateRows.entries()].map(([tid, r]) => {
    const closingDebit = round2(r.openingDebit + r.periodDebit - (r.openingCredit + r.periodCredit) > 0 ? r.openingDebit + r.periodDebit - r.openingCredit - r.periodCredit : 0)
    // Actually closing as debit/credit based on net
    const net = (r.openingDebit + r.periodDebit) - (r.openingCredit + r.periodCredit)
    const closingDebitVal = net > 0 ? round2(net) : 0
    const closingCreditVal = net < 0 ? round2(Math.abs(net)) : 0
    return {
      templateAccount: r.template ? { id: r.template.id, code: r.template.code, name: r.template.name, type: r.template.type, group: r.template.group } : { id: tid },
      openingDebit: round2(r.openingDebit),
      openingCredit: round2(r.openingCredit),
      periodDebit: round2(r.periodDebit),
      periodCredit: round2(r.periodCredit),
      closingDebit: closingDebitVal,
      closingCredit: closingCreditVal,
      sourceAccounts: r.sourceAccounts.map((id) => {
        const a = acctById.get(id)
        const opening = openingSums.get(id) || { debit: 0, credit: 0 }
        const period = periodSums.get(id) || { debit: 0, credit: 0 }
        const net = (opening.debit + period.debit) - (opening.credit + period.credit)
        return {
          id,
          code: a?.code,
          name: a?.name,
          tenant: a?.tenant,
          openingDebit: round2(opening.debit),
          openingCredit: round2(opening.credit),
          periodDebit: round2(period.debit),
          periodCredit: round2(period.credit),
          closingDebit: net > 0 ? round2(net) : 0,
          closingCredit: net < 0 ? round2(Math.abs(net)) : 0,
        }
      }),
    }
  })

  // Unmapped rows. The row list is only returned when requested, but the
  // totals must always include every mapped/unmapped/exception account so the
  // grand total and the balance check never depend on a presentation toggle.
  const allUnmappedRows = unmappedAccounts.map(({ account }) => {
    const acctId = Number(account.id)
    const opening = openingSums.get(acctId) || { debit: 0, credit: 0 }
    const period = periodSums.get(acctId) || { debit: 0, credit: 0 }
    const net = (opening.debit + period.debit) - (opening.credit + period.credit)
    return {
      account: { id: account.id, code: account.code, name: account.name, type: account.type, tenant: account.tenant },
      openingDebit: round2(opening.debit),
      openingCredit: round2(opening.credit),
      periodDebit: round2(period.debit),
      periodCredit: round2(period.credit),
      closingDebit: net > 0 ? round2(net) : 0,
      closingCredit: net < 0 ? round2(Math.abs(net)) : 0,
    }
  })
  const unmappedRows = params.includeUnmapped !== false ? allUnmappedRows : []

  // Invalid/inactive exception rows
  const exceptionRows = [
    ...inactiveMappings.map(({ account }) => {
      const acctId = Number(account.id)
      const opening = openingSums.get(acctId) || { debit: 0, credit: 0 }
      const period = periodSums.get(acctId) || { debit: 0, credit: 0 }
      const net = (opening.debit + period.debit) - (opening.credit + period.credit)
      return { type: 'inactive-mapping', account: { id: account.id, code: account.code, name: account.name, tenant: account.tenant }, openingDebit: round2(opening.debit), openingCredit: round2(opening.credit), periodDebit: round2(period.debit), periodCredit: round2(period.credit), closingDebit: net > 0 ? round2(net) : 0, closingCredit: net < 0 ? round2(Math.abs(net)) : 0 }
    }),
    ...invalidMappings.map(({ account }) => {
      const acctId = Number(account.id)
      const opening = openingSums.get(acctId) || { debit: 0, credit: 0 }
      const period = periodSums.get(acctId) || { debit: 0, credit: 0 }
      const net = (opening.debit + period.debit) - (opening.credit + period.credit)
      return { type: 'invalid-mapping', account: { id: account.id, code: account.code, name: account.name, tenant: account.tenant }, openingDebit: round2(opening.debit), openingCredit: round2(opening.credit), periodDebit: round2(period.debit), periodCredit: round2(period.credit), closingDebit: net > 0 ? round2(net) : 0, closingCredit: net < 0 ? round2(Math.abs(net)) : 0 }
    }),
  ]

  // Totals
  function sumRows(rows: any[]) {
    return rows.reduce((acc, r) => ({
      openingDebit: acc.openingDebit + r.openingDebit,
      openingCredit: acc.openingCredit + r.openingCredit,
      periodDebit: acc.periodDebit + r.periodDebit,
      periodCredit: acc.periodCredit + r.periodCredit,
      closingDebit: acc.closingDebit + r.closingDebit,
      closingCredit: acc.closingCredit + r.closingCredit,
    }), { openingDebit: 0, openingCredit: 0, periodDebit: 0, periodCredit: 0, closingDebit: 0, closingCredit: 0 })
  }

  const mappedTotals = sumRows(mappedRows)
  const unmappedTotals = sumRows(allUnmappedRows)
  const exceptionTotals = sumRows(exceptionRows)
  const allTotals = {
    openingDebit: round2(mappedTotals.openingDebit + unmappedTotals.openingDebit + exceptionTotals.openingDebit),
    openingCredit: round2(mappedTotals.openingCredit + unmappedTotals.openingCredit + exceptionTotals.openingCredit),
    periodDebit: round2(mappedTotals.periodDebit + unmappedTotals.periodDebit + exceptionTotals.periodDebit),
    periodCredit: round2(mappedTotals.periodCredit + unmappedTotals.periodCredit + exceptionTotals.periodCredit),
    closingDebit: round2(mappedTotals.closingDebit + unmappedTotals.closingDebit + exceptionTotals.closingDebit),
    closingCredit: round2(mappedTotals.closingCredit + unmappedTotals.closingCredit + exceptionTotals.closingCredit),
  }

  // Per-tenant totals
  const perTenantTotals: any[] = []
  for (const tid of targetTenantIds) {
    // compute per-tenant period/opening by filtering sums... we already have combined. 
    // For per-tenant, recompute quickly from periodSums/openingSums? Those are combined.
    // Instead, fetch per-tenant sums.
    const tPeriodWhere: any = { ...extraWhere, tenant: { equals: tid } }
    const tPeriod = await sumPostedByAccount(payload, tPeriodWhere, true)
    const tOpeningWhere: any = from ? { date: { less_than: from }, tenant: { equals: tid } } : null
    const tOpening = tOpeningWhere ? await sumPostedByAccount(payload, { ...tOpeningWhere, ...(fiscalYearId ? { fiscalYear: { equals: fiscalYearId } } : {}) }, true) : new Map()
    let od = 0, oc = 0, pd = 0, pc = 0
    for (const s of tPeriod.values()) { pd += s.debit; pc += s.credit }
    for (const s of tOpening.values()) { od += s.debit; oc += s.credit }
    perTenantTotals.push({
      tenant: tid,
      openingDebit: round2(od), openingCredit: round2(oc),
      periodDebit: round2(pd), periodCredit: round2(pc),
      closingDebit: round2(Math.max(0, (od + pd) - (oc + pc))),
      closingCredit: round2(Math.max(0, (oc + pc) - (od + pd))),
    })
  }

  // Branch comparison
  let branchComparison = null
  if (params.compare === 'branches') {
    branchComparison = perTenantTotals
  }

  return {
    consolidated: {
      mapped: mappedRows,
      unmapped: unmappedRows,
      exceptions: exceptionRows,
      totals: {
        mapped: { ...mappedTotals, openingDebit: round2(mappedTotals.openingDebit), openingCredit: round2(mappedTotals.openingCredit), periodDebit: round2(mappedTotals.periodDebit), periodCredit: round2(mappedTotals.periodCredit), closingDebit: round2(mappedTotals.closingDebit), closingCredit: round2(mappedTotals.closingCredit) },
        unmapped: { ...unmappedTotals, openingDebit: round2(unmappedTotals.openingDebit), openingCredit: round2(unmappedTotals.openingCredit), periodDebit: round2(unmappedTotals.periodDebit), periodCredit: round2(unmappedTotals.periodCredit), closingDebit: round2(unmappedTotals.closingDebit), closingCredit: round2(unmappedTotals.closingCredit) },
        exceptions: { ...exceptionTotals, openingDebit: round2(exceptionTotals.openingDebit), openingCredit: round2(exceptionTotals.openingCredit), periodDebit: round2(exceptionTotals.periodDebit), periodCredit: round2(exceptionTotals.periodCredit), closingDebit: round2(exceptionTotals.closingDebit), closingCredit: round2(exceptionTotals.closingCredit) },
        all: allTotals,
      },
      balanced: Math.abs(allTotals.periodDebit + allTotals.openingDebit - (allTotals.periodCredit + allTotals.openingCredit)) <= 0.01,
    },
    perTenant: perTenantTotals,
    branchComparison,
    integrityWarnings,
    reconciled: integrityWarnings.length === 0,
    metadata: {
      parentTenant: parentId,
      selectedTenants: targetTenantIds,
      branchTenants: branches.map((b: any) => b.id),
      fiscalYear: fiscalYearId || null,
      from: from || null,
      to: to || null,
      generatedAt: new Date().toISOString(),
    },
  }
}
