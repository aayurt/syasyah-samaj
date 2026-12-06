import {
  isBillingUser,
  isCentralUser,
  isIllakaUser,
} from '@/access/tenantScoped'
import {
  resolveAccountingEntityId,
  resolveUserAccountingEntityId,
} from '@/utilities/accountingEntity'
import type { CollectionConfig } from 'payload'
import { assignTenant } from '@/utilities/tenantScope'
import { extractID } from '@/utilities/extractID'
import { sumPostedByAccount } from '@/utilities/journalSums'
import { round2, toNum } from '@/utilities/journalValidation'
import {
  idOf,
  isDebitNormal,
  resolveOpeningAmounts,
  summarizeOpeningPositions,
} from '@/utilities/openingPositions'
import { adYearLabel, bsYearFromAdStart, labelFromBsYear } from './bsYear'

/**
 * Fiscal years for the billing module.
 *
 * Each year has a label (e.g. "2083-84"), a start and end date, and a
 * status: `active` (editable) or `closed` (read-only). Exactly one year
 * per tenant is flagged `isActive` — the "working year" used for voucher
 * numbering and new entries.
 *
 * The server now stores the fiscal year's Bikram Sambat identity as `bs_year`,
 * so the canonical label is derived from that field instead of being guessed
 * from the AD start date.
 *
 * Defect fixes applied:
 * - [BUG-1] Date validation rejects invalid dates (e.g. 2082-03-32)
 * - [BUG-3] Only open fiscal years may be set as working year
 * - [BUG-4] Only one fiscal year can be active; clear user-facing messages
 * - [NEW]   Overlap detection prevents overlapping years per tenant
 * - [NEW]   Span validation warns if year is not ~365 days
 */

function bestLabel(d: any): string {
  if (Number.isFinite(Number(d.bs_year))) {
    const fromBs = labelFromBsYear(Number(d.bs_year))
    if (fromBs) return fromBs
  }
  const fromAd = labelFromBsYear(bsYearFromAdStart(d.startDate))
  if (fromAd) return fromAd
  return adYearLabel(d.startDate)
}

export const FiscalYears: CollectionConfig = {
  slug: 'fiscal-years',
  labels: { singular: 'Fiscal Year', plural: 'Fiscal Years' },
  admin: {
    useAsTitle: 'label',
    group: 'Billing',
    defaultColumns: ['label', 'startDate', 'endDate', 'status', 'isActive', 'updatedAt'],
    description:
      'Accounting periods. Active years are editable; closed years are read-only.',
  },
  access: {
    // Fiscal years are owned by the parent accounting entity. Branch users may
    // read their parent's calendar, but only central users can manage it.
    create: ({ req }) => isCentralUser(req.user),
    read: async ({ req }) => {
      if (!req.user) return false
      if (isCentralUser(req.user)) return true
      if (isIllakaUser(req.user)) {
        const parentId = await resolveUserAccountingEntityId(req.payload, req.user)
        return parentId ? { tenant: { equals: parentId } } : false
      }
      return false
    },
    update: ({ req }) => isCentralUser(req.user),
    delete: ({ req }) => isCentralUser(req.user),
  },
  hooks: {
    beforeValidate: [
      assignTenant,
      async ({ data, req, operation, context }) => {
        const d = data as any
        if (!d) return data

        // ── 1. Date validation (BUG-2 fix) ────────────────────────────
        // Reject invalid dates like 2082-03-32.
        if (d.startDate) {
          const sd = new Date(d.startDate)
          if (isNaN(sd.getTime())) {
            throw new Error(`Invalid start date "${d.startDate}". Please enter a valid date.`)
          }
          // Cross-check: the parsed date must round-trip to the same day
          const roundTrip = sd.toISOString().slice(0, 10)
          if (roundTrip !== String(d.startDate).slice(0, 10)) {
            throw new Error(`Invalid start date "${d.startDate}". Please enter a valid date.`)
          }
        }
        if (d.endDate) {
          const ed = new Date(d.endDate)
          if (isNaN(ed.getTime())) {
            throw new Error(`Invalid end date "${d.endDate}". Please enter a valid date.`)
          }
          const roundTrip = ed.toISOString().slice(0, 10)
          if (roundTrip !== String(d.endDate).slice(0, 10)) {
            throw new Error(`Invalid end date "${d.endDate}". Please enter a valid date.`)
          }
        }
        if (d.startDate && d.endDate) {
          const sd = new Date(d.startDate)
          const ed = new Date(d.endDate)
          if (ed <= sd) {
            throw new Error('Fiscal year end date must be after the start date.')
          }
          // Warn if the year span is outside the normal 12-month range
          const dayDiff = (ed.getTime() - sd.getTime()) / (1000 * 60 * 60 * 24)
          if (dayDiff < 300 || dayDiff > 400) {
            throw new Error(
              `Fiscal year span is ${Math.round(dayDiff)} days (expected ~365). Please verify the dates.`,
            )
          }
        }

        // ── 2. Auto-generate label ─────────────────────────────────────
        if (!d.label) {
          // Prefer the supplied BS year; fall back to the AD start date.
          const bsYear = Number(d.bs_year) || bsYearFromAdStart(d.startDate)
          const fromBs = labelFromBsYear(bsYear)
          if (fromBs) {
            d.label = fromBs
          } else {
            const fromAd = labelFromBsYear(bsYearFromAdStart(d.startDate))
            d.label = fromAd || adYearLabel(d.startDate)
          }
        }
        if (!d.label) {
          throw new Error('Fiscal year needs a label (or a start date to generate one).')
        }
        if (d.bs_year == null && d.startDate) {
          d.bs_year = bsYearFromAdStart(d.startDate)
        }

        // Resolve tenant to the parent accounting entity. Fiscal years are
        // owned by the parent; branch tenants share the parent calendar.
        const tenantRef = d.tenant ?? (req as any).user?.tenants?.[0]?.tenant
        const resolvedTenantId = await resolveAccountingEntityId(req.payload, tenantRef)
        if (resolvedTenantId != null) d.tenant = resolvedTenantId
        const tenantId = resolvedTenantId
        const tenantFilter = tenantId ? { tenant: { equals: tenantId } } : null

        // ── 3. BUG-3: Only open/active years may be the working year ─────────
        if (d.isActive && d.status === 'closed') {
          throw new Error(
            'Cannot set a closed fiscal year as the working year. ' +
            'Open the year first, then mark it as working.',
          )
        }

        // ── 4. Exactly one active working year per tenant ─────────────
        // When a year is flagged active or isActive = true:
        // Automatically demote any other active/working year for this tenant to 'open' and isActive = false.
        // We use direct SQL via payload.db.pool to guarantee atomicity and avoid hook loops.
        const currentDocId = (req as any)?.routeParams?.id ?? (req as any)?.id ?? d.id ?? context?.currentId
        const isTargetActive = Boolean(d.isActive || d.status === 'active')
        if (isTargetActive) {
          d.isActive = true
          d.status = 'active'

          const pool = (req.payload.db as any)?.pool
          if (pool && tenantId) {
            try {
              if (currentDocId) {
                await pool.query(
                  `UPDATE fiscal_years 
                   SET is_active = false, status = 'open' 
                   WHERE tenant_id = $1 AND id != $2 AND (is_active = true OR status = 'active')`,
                  [tenantId, currentDocId]
                )
              } else {
                await pool.query(
                  `UPDATE fiscal_years 
                   SET is_active = false, status = 'open' 
                   WHERE tenant_id = $1 AND (is_active = true OR status = 'active')`,
                  [tenantId]
                )
              }
            } catch (err) {
              req.payload.logger.error?.(`Failed to demote previous active fiscal years: ${err}`)
            }
          }
        }

        // ── 5. Overlap detection (only if dates are present and creating or modifying dates) ────
        if (d.startDate && d.endDate && tenantId) {
          try {
            const overlaps = await req.payload.find({
              collection: 'fiscal-years',
              where: {
                and: [
                  { tenant: { equals: tenantId } },
                  { startDate: { less_than_equal: d.endDate } },
                  { endDate: { greater_than_equal: d.startDate } },
                ],
              },
              limit: 10,
              depth: 0,
            } as any)
            const existing = (overlaps.docs as any[]).filter(
              (fy) => {
                return String(fy.id) !== String(currentDocId)
              },
            )
            if (existing.length > 0) {
              const labels = existing.map((fy) => fy.label).join(', ')
              throw new Error(
                `This fiscal year overlaps with existing year(s): ${labels}. ` +
                'Fiscal years cannot overlap within the same tenant.',
              )
            }
          } catch (err: any) {
            if (err?.message?.includes('overlaps')) throw err
          }
        }

        return data
      },
    ],
  },
  endpoints: [
    {
      // POST /api/fiscal-years/:id/close — close an open year and carry each
      // balance-sheet account's year-end balance forward as an opening
      // balance of the next year. Income/expense accounts are closed to zero.
      path: '/:id/close',
      method: 'post',
      handler: async (req) => {
        if (!isBillingUser(req.user)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const id = Number(req.routeParams?.id)
        const fy = await req.payload.findByID({
          collection: 'fiscal-years',
          id,
          depth: 0,
          overrideAccess: true,
        })
        if (!fy) {
          return Response.json({ error: 'Fiscal year not found.' }, { status: 404 })
        }
        if (fy.status === 'closed') {
          return Response.json({ error: 'This fiscal year is already closed.' }, { status: 400 })
        }
        const tenantId = fy.tenant != null ? (typeof fy.tenant === 'object' ? fy.tenant.id : fy.tenant) : undefined

        // The successor period is the next year for the same tenant whose
        // stored BS identity is exactly one greater.
        const nextRes = await req.payload.find({
          collection: 'fiscal-years',
          where: {
            and: [
              { tenant: { equals: tenantId } },
              { bs_year: { equals: (Number(fy.bs_year) || 0) + 1 } },
            ],
          },
          limit: 1,
          depth: 0,
        })
        const nextYear = nextRes.docs?.[0] as any
        if (!nextYear) {
          return Response.json(
            {
              error: `Create the next fiscal year first — it must be BS ${Number(fy.bs_year) || '?'} → ${Number(fy.bs_year) + 1} (the year after ${fy.label || ''}).`,
            },
            { status: 400 },
          )
        }

        // ── Provenance-aware opening position + movement ────────────────
        // The canonical store of opening positions is the `opening-balances`
        // collection; the deprecated per-account `gl-accounts.openingBalance`
        // field is only a tenant-level fallback. `summarizeOpeningPositions`
        // mirrors `loadJournalForBalanceSheet` in consolidatedFinancialStatements:
        //   - a row linked to a *posted* journal entry is represented by that
        //     entry and is skipped — the entry is already in the movement sums
        //     below. Posting an opening-balance batch creates such a JE (with
        //     `isOpenBalanceEntry: true`) dated on the fiscal-year start date,
        //     so adding the OB rows on top of the JE would double count the
        //     opening balance;
        //   - an approved/posted row with no posted JE is an unposted opening
        //     position and is added exactly once (signed, debit-positive);
        //   - draft/reversed/rejected/unknown rows are not effective and are
        //     ignored.
        const obRes = await req.payload.find({
          collection: 'opening-balances',
          where: {
            and: [
              { fiscalYear: { equals: id } },
              { tenant: { equals: tenantId } },
            ],
          },
          limit: 1000,
          depth: 0,
          overrideAccess: true,
        })
        const obDocs = obRes.docs as any[]

        // Resolve the journal entries referenced by the opening-balance rows so
        // a linked posted JE can be recognised as the row's representation.
        const linkedObJeIds = Array.from(
          new Set(
            obDocs
              .map((ob) => idOf(ob.postedJournalEntry))
              .filter((linkedId): linkedId is number => linkedId != null),
          ),
        )
        const linkedJes: any[] = linkedObJeIds.length
          ? ((await req.payload.find({
              collection: 'journal-entries',
              where: { id: { in: linkedObJeIds } },
              limit: 1000,
              depth: 0,
              overrideAccess: true,
            })).docs as any[])
          : []
        const linkedJeById = new Map<number, any>()
        for (const je of linkedJes) linkedJeById.set(Number(je.id), je)
        const positions = summarizeOpeningPositions(obDocs, linkedJes)

        // All posted entries in the closed year, counted once by their own
        // lines (opening JEs included; their OB rows are skipped above).
        const sums = await sumPostedByAccount(req.payload, {
          tenant: { equals: tenantId },
          date: { greater_than_equal: fy.startDate, less_than_equal: fy.endDate },
        }, true)

        // Guard 1 — only an opening position that nets to zero may be carried
        // forward. Effective rows are those represented by a posted JE plus the
        // approved/posted unposted ones; drafts and reversed/rejected history are
        // excluded. The error names the closed fiscal year and the difference.
        let openingNet = 0
        for (const ob of obDocs) {
          const linkedId = idOf(ob.postedJournalEntry)
          const linkedJe = linkedId != null ? linkedJeById.get(linkedId) : null
          const represented = !!linkedJe && linkedJe.status === 'posted'
          const status = String(ob.status || '')
          if (!represented && status !== 'approved' && status !== 'posted') continue
          openingNet = round2(openingNet + round2(toNum(ob.amount)))
        }
        if (Math.abs(openingNet) >= 0.01) {
          return Response.json(
            {
              error: `Fiscal year “${fy.label || id}” opening balances are out of balance: they net to ${openingNet.toFixed(2)}. Opening balances must net to zero before the year can be closed.`,
              openingNet,
            },
            { status: 400 },
          )
        }

        const acctRes = await req.payload.find({
          collection: 'gl-accounts',
          where: { tenant: { equals: tenantId } },
          limit: 1000,
          depth: 0,
          overrideAccess: true,
        })
        const accounts = acctRes.docs as any[]

        // Canonical opening-source precedence (opening-balances for the FY,
        // falling back to the deprecated per-account field only for tenants with
        // no rows at all): the two stores are never mixed per account.
        const resolution = resolveOpeningAmounts({
          accounts,
          positions,
          fiscalYearScoped: true,
          fiscalYearLabel: fy.label,
        })

        const carry: { account: number; amount: number }[] = []
        for (const a of accounts) {
          // Nominal accounts are closed to zero — they start the new year empty.
          if (a.type === 'income' || a.type === 'expense') continue
          const s = sums.get(Number(a.id)) || { debit: 0, credit: 0 }
          // `resolveOpeningAmounts` presents the opening in the account's normal
          // orientation; carry amounts are debit-positive for every account type
          // (liability/equity credit balances are negative).
          const opening = resolution.openingByAccount.get(Number(a.id)) ?? 0
          const openingDebitPositive = isDebitNormal(a.type) ? opening : round2(-opening)
          const balance = round2(openingDebitPositive + s.debit - s.credit)
          if (Math.abs(balance) >= 0.01) {
            carry.push({ account: Number(a.id), amount: balance })
          }
        }

        // A year can only close when its carried positions net to zero —
        // otherwise the close would carry an unbalanced position forward.
        const carryNet = round2(carry.reduce((t, c) => t + c.amount, 0))
        if (Math.abs(carryNet) >= 0.01) {
          return Response.json(
            {
              error: `Fiscal year is out of balance: carried positions net to ${carryNet.toFixed(2)}. Reconcile before closing.`,
              carryNet,
            },
            { status: 400 },
          )
        }

        // Replace the target year's opening balances (re-close is idempotent).
        // A posted opening-balance batch in the target year is real ledger data:
        // deleting it here would silently unbalance the successor year, so abort
        // and require an explicit reversal first. Only draft/approved/rejected
        // rows (including rows generated by a previous close) are safe to replace.
        const existing = await req.payload.find({
          collection: 'opening-balances',
          where: {
            and: [
              { fiscalYear: { equals: nextYear.id } },
              { tenant: { equals: tenantId } },
            ],
          },
          limit: 1000,
          depth: 0,
          overrideAccess: true,
        })
        const postedTargetRows = (existing.docs as any[]).filter(
          (doc) => doc.status === 'posted' || doc.postedJournalEntry != null,
        )
        if (postedTargetRows.length > 0) {
          return Response.json(
            {
              error: `Target fiscal year “${nextYear.label || nextYear.id}” already has posted opening balances (${postedTargetRows.length} record(s)). Reverse them before closing ${fy.label || id}.`,
              targetYear: { id: nextYear.id, label: nextYear.label },
              postedOpeningBalances: postedTargetRows.length,
            },
            { status: 400 },
          )
        }
        for (const doc of existing.docs as any[]) {
          await req.payload.delete({
            collection: 'opening-balances',
            id: doc.id,
            // Phase 3 contract: system-generated opening-balance writes may
            // touch restricted/closed-period rows; hooks must allow them.
            context: { systemOpeningWrite: true },
            overrideAccess: true,
          })
        }
        let saved = 0
        for (const c of carry) {
          await req.payload.create({
            collection: 'opening-balances',
            data: {
              account: c.account,
              fiscalYear: nextYear.id,
              amount: c.amount,
              tenant: tenantId,
            } as any,
            // Phase 3 contract: carry-forward rows are written by the system,
            // not by a user workflow — let OpeningBalances hooks allow it.
            context: { systemOpeningWrite: true },
            overrideAccess: true,
          })
          saved++
        }

        await req.payload.update({
          collection: 'fiscal-years',
          id,
          // A closed year can never be the working year: clear `isActive` in
          // the same write so the beforeValidate guard does not reject the
          // close (and so the tenant is left without a stale working year).
          data: { status: 'closed', isActive: false },
          context: { currentId: id },
          overrideAccess: true,
        })

        return Response.json({
          message: `Year closed. ${saved} opening balance(s) carried forward to “${nextYear.label || nextYear.id}”.`,
          closed: { id: fy.id, label: fy.label, status: 'closed' },
          targetYear: { id: nextYear.id, label: nextYear.label },
          carriedForward: saved,
        })
      },
    },
  ],
  fields: [
    {
      name: 'bs_year',
      type: 'number',
      admin: {
        description: 'Stored Bikram Sambat year for this fiscal year. The label is derived from this field.',
      },
    },
    {
      name: 'label',
      type: 'text',
      required: true,
      admin: {
        description: 'Display label, e.g. "2083-84". Auto-generated from bs_year when left empty.',
      },
    },
    {
      name: 'startDate',
      type: 'date',
      required: true,
      admin: { description: 'First day of the fiscal year (AD). Entered as BS in the SPA.' },
    },
    {
      name: 'endDate',
      type: 'date',
      required: true,
      admin: { description: 'Last day of the fiscal year (AD).' },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'open',
      options: [
        { label: 'Active (working year)', value: 'active' },
        { label: 'Open', value: 'open' },
        { label: 'Closed (read-only)', value: 'closed' },
      ],
      admin: {
        position: 'sidebar',
        description:
          'Active = the single working year for new entries (only one per parent company). Open = a non-working period that can be reopened. Closed = read-only; the posting engine refuses new entries in this period.',
      },
    },
    {
      name: 'isActive',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        position: 'sidebar',
        description:
          'The working year for new entries and voucher numbering. Only one year can be active per tenant.',
      },
    },
    {
      name: 'tenant',
      type: 'relationship',
      relationTo: 'tenants',
      required: false,
      admin: {
        position: 'sidebar',
        description: 'Leave blank for global fiscal years not tied to a specific tenant.',
      },
    },
  ],
}
