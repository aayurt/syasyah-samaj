import { round2, toNum } from '@/utilities/journalValidation'

/**
 * Donation / membership / fund accounting policy.
 *
 * No accounting treatment is hard-coded in this module: every account and every
 * "how should this be recognised" choice comes from `billing_settings`
 * (donationPolicy / membershipPolicy) or from the fund's own account mappings.
 * That keeps the restricted-vs-unrestricted, deferred-vs-income,
 * capitalise-vs-expense and memo-vs-recognise decisions configurable by an
 * accountant instead of being baked into the posting engine.
 */

export type PostingLine = {
  account: number
  debit?: number
  credit?: number
  memo?: string
}

/** What the posting engine must persist atomically alongside the journal entry. */
export interface DonationEffects {
  /** Fund movement to append to the fund ledger (null = no fund involved). */
  fundMovement: {
    fundId: number | string
    amount: number
    type: 'contribution'
    direction: 'in'
    narration: string
  } | null
  /** Fixed-asset register row to create for capitalised in-kind donations. */
  fixedAsset: {
    name: string
    category: string
    purchaseDate: string
    purchaseCost: number
    salvageValue: number
    usefulLifeYears: number
    location?: string
  } | null
  /** Inventory receipt to create through the stock-movement engine. */
  stockIn: {
    itemId: number | string
    qty: number
    unitCost: number
  } | null
  /** True when the document is recorded for the register but has no GL impact. */
  memorandum: boolean
}

export interface DonationPlan {
  lines: PostingLine[]
  effects: DonationEffects
  /** Human-readable explanation of the policy applied (audit trail / UI preview). */
  policyNotes: string[]
}

export interface MembershipPlan {
  lines: PostingLine[]
  deferred: boolean
  policyNotes: string[]
}

const DONATION_TYPES = new Set(['donation-receipt', 'membership-receipt'])

// The receipt form records the asset category as free text while the
// fixed-asset register constrains it to this list. Normalise instead of
// letting the Postgres enum reject the whole posting opaquely; an unknown
// label falls back to 'other' so the asset is still capitalised.
const FIXED_ASSET_CATEGORIES = new Set([
  'vehicle',
  'equipment',
  'furniture',
  'computer',
  'building',
  'land',
  'other',
])

const ASSET_CATEGORY_SYNONYMS: Array<[RegExp, string]> = [
  [/vehicle|car|van|truck|bus|motor|bike|scooter/i, 'vehicle'],
  [/equipment|machine|device|apparatus|medical|instrument|kit/i, 'equipment'],
  [/furniture|desk|chair|table|cupboard|cabinet|shelf/i, 'furniture'],
  [/computer|laptop|desktop|server|printer|scanner|network|electronic/i, 'computer'],
  [/building|house|office|structure|construction|halla|shed/i, 'building'],
  [/land|plot|field|property/i, 'land'],
]

export function normaliseAssetCategory(raw: unknown): string {
  const value = String(raw ?? '').trim().toLowerCase()
  if (!value) return 'other'
  if (FIXED_ASSET_CATEGORIES.has(value)) return value
  for (const [pattern, category] of ASSET_CATEGORY_SYNONYMS) {
    if (pattern.test(value)) return category
  }
  return 'other'
}

function acc(value: unknown): number {
  if (value && typeof value === 'object') return Number((value as any).id)
  return Number(value)
}

function hasAcc(value: unknown): boolean {
  const n = acc(value)
  return Number.isFinite(n) && n > 0
}

/** First positive account id among `keys` on the given object. */
function firstAcc(source: any, keys: string[]): number | null {
  for (const key of keys) {
    if (hasAcc(source?.[key])) return acc(source[key])
  }
  return null
}

/** Policy-group account first, then the legacy settings-level default. */
function policyAccount(
  policy: any,
  policyKeys: string[],
  settings: any,
  settingKeys: string[],
  docType: string,
  label: string,
): number {
  const fromPolicy = firstAcc(policy, policyKeys)
  if (fromPolicy) return fromPolicy
  const fromSettings = firstAcc(settings, settingKeys)
  if (fromSettings) return fromSettings
  const shown = [...policyKeys.map((k) => `donationPolicy.${k}`), ...settingKeys.map((k) => `"${k}"`)]
  throw new Error(
    `Posting a "${docType}" requires a "${label}" account. Set ${shown.join(' / ')} in Billing Settings → Donation policy.`,
  )
}

/** Account resolver matching the posting engine's contract (throws actionable errors). */
function needAccount(settings: any, keys: string[], docType: string, label: string): number {
  for (const key of keys) {
    const id = settings?.[key]
    if (hasAcc(id)) return acc(id)
  }
  const policy = keys.map((k) => `"${k}"`).join(' / ')
  throw new Error(
    `Posting a "${docType}" requires a "${label}" account. Set ${policy} in Billing Settings → Default accounts (Donation policy).`,
  )
}

/**
 * Settlement (cash/bank) account for a receipt.
 * Precedence: explicit document account → payment-method default.
 */
export function settlementAccountFor(doc: any, settings: any, docType: string): number {
  const explicit = hasAcc(doc?.settlementAccount)
    ? acc(doc.settlementAccount)
    : hasAcc(doc?.bankAccount)
      ? acc(doc.bankAccount)
      : 0
  if (explicit) return explicit

  const method = String(doc?.paymentMethod || doc?.donation?.paymentMethod || '')
  if (method === 'cash') {
    return needAccount(settings, ['cashAccount'], docType, 'Cash')
  }
  if (method === 'bank' || method === 'cheque' || method === 'mobile-wallet') {
    return needAccount(settings, ['bankAccount'], docType, 'Bank')
  }
  // No method supplied: prefer bank when configured, else cash — same default
  // the rest of the voucher engine uses.
  if (hasAcc(settings?.bankAccount)) return acc(settings.bankAccount)
  return needAccount(settings, ['cashAccount'], docType, 'Cash')
}

function inKindCategory(doc: any): string {
  return String(doc?.donation?.inKind?.category || 'other')
}

function inKindValuation(doc: any): number {
  const ik = doc?.donation?.inKind || {}
  const qty = toNum(ik.qty)
  const unit = toNum(ik.unitValuation)
  const stated = toNum(ik.totalValuation)
  if (stated > 0) return round2(stated)
  if (qty > 0 && unit > 0) return round2(qty * unit)
  return round2(toNum(doc?.grossTotal ?? doc?.netTotal))
}

/**
 * Build the journal lines + side effects for a donation receipt.
 *
 * Monetary donations follow the configured restricted-fund handling
 * (income / deferred liability / refundable advance). In-kind donations are
 * capitalised, stocked, expensed or recorded memo-only per policy — a donated
 * service is never automatically recognised as GL income.
 */
export function planDonationPosting(doc: any, settings: any): DonationPlan {
  const docType = String(doc?.docType || 'donation-receipt')
  if (!DONATION_TYPES.has(docType)) {
    throw new Error(`planDonationPosting called for unsupported document type "${docType}".`)
  }
  const policy = settings?.donationPolicy || {}
  const lines: PostingLine[] = []
  const policyNotes: string[] = []
  const effects: DonationEffects = {
    fundMovement: null,
    fixedAsset: null,
    stockIn: null,
    memorandum: false,
  }

  const fundId = hasAcc(doc?.fund) ? acc(doc.fund) : null
  const fund = doc?.fund && typeof doc.fund === 'object' ? doc.fund : null
  const restriction = String(doc?.restriction || fund?.restriction || 'unrestricted')
  const isRestricted = restriction !== 'unrestricted'

  const donationType = String(doc?.donation?.type || 'monetary')
  const amount = round2(toNum(doc?.grossTotal ?? doc?.netTotal))
  if (amount <= 0 && donationType === 'monetary') {
    throw new Error('A donation receipt needs a positive amount.')
  }

  const settlement = settlementAccountFor(doc, settings, docType)

  const incomeAccount = () => {
    if (fund && hasAcc(fund.incomeAccount)) return acc(fund.incomeAccount)
    if (isRestricted) {
      const restricted = firstAcc(policy, ['restrictedIncomeAccount'])
      if (restricted) return restricted
    }
    return policyAccount(
      policy,
      isRestricted ? ['unrestrictedIncomeAccount'] : ['unrestrictedIncomeAccount'],
      settings,
      ['donationAccount'],
      docType,
      'Donation income',
    )
  }

  const creditContribution = (value: number, memo: string) => {
    const handling = isRestricted ? String(policy.restrictedHandling || 'income') : 'income'
    if (isRestricted && handling === 'deferred-liability') {
      const account = hasAcc(fund?.liabilityAccount)
        ? acc(fund.liabilityAccount)
        : policyAccount(
            policy,
            ['deferredLiabilityAccount'],
            settings,
            ['deferredLiabilityAccount'],
            docType,
            'Deferred donation liability',
          )
      lines.push({ account, credit: value, memo })
      policyNotes.push('Restricted donation recognised as deferred liability (release required).')
      return
    }
    if (isRestricted && handling === 'refundable-advance') {
      const account = policyAccount(
        policy,
        ['refundableAdvanceAccount'],
        settings,
        ['refundableAdvanceAccount'],
        docType,
        'Refundable donation advance',
      )
      lines.push({ account, credit: value, memo })
      policyNotes.push('Restricted donation recognised as a refundable advance.')
      return
    }
    lines.push({ account: incomeAccount(), credit: value, memo })
    policyNotes.push(
      isRestricted
        ? 'Restricted donation recognised as income, tagged to its fund for utilisation control.'
        : 'Unrestricted donation recognised as income.',
    )
  }

  if (donationType !== 'in-kind') {
    lines.push({ account: settlement, debit: amount })
    creditContribution(amount, `Donation ${doc?.number || doc?.id || ''}`.trim())
    if (fundId) {
      effects.fundMovement = {
        fundId,
        amount,
        type: 'contribution',
        direction: 'in',
        narration: `Donation received — ${doc?.narration || doc?.number || doc?.id}`,
      }
    }
    return { lines, effects, policyNotes }
  }

  // ── In-kind ────────────────────────────────────────────────────────
  const ik = doc?.donation?.inKind || {}
  const category = inKindCategory(doc)
  const valuation = inKindValuation(doc)

  const memoOnly = (reason: string) => {
    effects.memorandum = true
    policyNotes.push(reason)
    return { lines, effects, policyNotes }
  }

  if (category === 'service') {
    const servicePolicy = String(policy.donatedServicesPolicy || 'memo-only')
    if (servicePolicy !== 'income-and-expense') {
      return memoOnly(
        'Donated service recorded in the donation register only — not recognised as GL income or expense (policy: memo-only).',
      )
    }
    if (!(valuation > 0)) {
      throw new Error(
        'Recognising a donated service as income and expense requires a positive valuation.',
      )
    }
    const expense = policyAccount(
      policy,
      ['inKindExpenseAccount'],
      settings,
      ['inKindExpenseAccount'],
      docType,
      'Donated services expense',
    )
    lines.push({ account: expense, debit: valuation })
    creditContribution(valuation, 'Donated service (policy: income and expense)')
    policyNotes.push('Donated service recognised as both expense and in-kind income by policy.')
    return { lines, effects, policyNotes }
  }

  if (valuation <= 0) {
    throw new Error(
      'An in-kind donation needs a positive valuation (total valuation, or quantity × unit valuation).',
    )
  }
  if (!ik.valuationMethod || ik.valuationMethod === 'na') {
    throw new Error(
      'In-kind donations must record a valuation method (market value, invoice value, donor declared or independent valuation).',
    )
  }

  if (category === 'fixed-asset') {
    const capitalise = String(policy.inKindAssetPolicy || 'capitalise') === 'capitalise'
    if (!capitalise) {
      const expense = policyAccount(
        policy,
        ['inKindExpenseAccount'],
        settings,
        ['inKindExpenseAccount'],
        docType,
        'In-kind expense',
      )
      lines.push({ account: expense, debit: valuation })
      policyNotes.push('In-kind asset expensed immediately (policy: expense).')
    } else {
      const assetCost = policyAccount(
        policy,
        ['inKindAssetCostAccount'],
        settings,
        ['fixedAssetCostAccount'],
        docType,
        'Fixed asset cost',
      )
      lines.push({ account: assetCost, debit: valuation, memo: 'Donated fixed asset' })
      policyNotes.push('In-kind asset capitalised to the fixed-asset register.')
      effects.fixedAsset = {
        name:
          String(ik.description || doc?.narration || '').trim() ||
          `Donated asset ${doc?.number || doc?.id || ''}`.trim(),
        category: normaliseAssetCategory(ik.assetCategory),
        purchaseDate: new Date(doc?.date || Date.now()).toISOString().slice(0, 10),
        purchaseCost: valuation,
        salvageValue: round2(toNum(ik.residualValue)),
        usefulLifeYears: toNum(ik.usefulLifeYears) > 0 ? toNum(ik.usefulLifeYears) : 5,
        location: ik.location ? String(ik.location) : undefined,
      }
    }
    creditContribution(valuation, 'In-kind donation')
    if (fundId) {
      effects.fundMovement = {
        fundId,
        amount: valuation,
        type: 'contribution',
        direction: 'in',
        narration: `In-kind donation — ${doc?.narration || doc?.number || doc?.id}`,
      }
    }
    return { lines, effects, policyNotes }
  }

  // Inventory / consumable / other physical goods.
  const holdAsInventory =
    category === 'inventory' ||
    (category === 'consumable' && String(policy.inKindConsumablePolicy || 'expense') === 'inventory')

  if (holdAsInventory) {
    const itemId = hasAcc(ik.item) ? acc(ik.item) : null
    if (!itemId) {
      throw new Error(
        'In-kind donations held as inventory must reference an inventory item (Items master) so stock can be recorded.',
      )
    }
    const qty = toNum(ik.qty)
    if (qty <= 0) {
      throw new Error('In-kind inventory donations need a positive quantity.')
    }
    const inventory = needAccount(settings, ['inventoryAccount'], docType, 'Inventory')
    lines.push({ account: inventory, debit: valuation, memo: 'Donated goods received' })
    creditContribution(valuation, 'In-kind donation')
    effects.stockIn = { itemId, qty, unitCost: round2(valuation / qty) }
    policyNotes.push('In-kind goods received into inventory at valuation cost.')
  } else {
    const expense = policyAccount(
      policy,
      ['inKindExpenseAccount'],
      settings,
      ['inKindExpenseAccount'],
      docType,
      'In-kind expense',
    )
    lines.push({ account: expense, debit: valuation, memo: 'Donated consumables' })
    creditContribution(valuation, 'In-kind donation')
    policyNotes.push('In-kind consumables expensed on receipt (policy: expense).')
  }

  if (fundId) {
    effects.fundMovement = {
      fundId,
      amount: valuation,
      type: 'contribution',
      direction: 'in',
      narration: `In-kind donation — ${doc?.narration || doc?.number || doc?.id}`,
    }
  }
  return { lines, effects, policyNotes }
}

/**
 * Build the journal lines for a membership receipt. When the deferral policy is
 * on, non-lifetime fees are credited to deferred membership income so revenue is
 * recognised over the membership period rather than on the receipt date.
 */
export function planMembershipPosting(
  doc: any,
  settings: any,
  opts?: { feeType?: string; isLifetime?: boolean },
): MembershipPlan {
  const docType = String(doc?.docType || 'membership-receipt')
  const policy = settings?.membershipPolicy || {}
  const amount = round2(toNum(doc?.grossTotal ?? doc?.netTotal))
  if (amount <= 0) {
    throw new Error('A membership receipt needs a positive amount.')
  }
  const feeType = String(
    opts?.feeType ||
      (doc?.membershipTransaction && typeof doc.membershipTransaction === 'object'
        ? doc.membershipTransaction.feeType
        : '') ||
      '',
  )
  const lifetime =
    opts?.isLifetime === true ||
    feeType === 'lifetime' ||
    Boolean(
      doc?.membershipTransaction && typeof doc.membershipTransaction === 'object'
        ? doc.membershipTransaction.isLifetime
        : false,
    )
  const deferPolicy = String(policy.deferralPolicy || 'recognise-immediately')
  const deferred = deferPolicy === 'defer' && !lifetime

  const settlement = settlementAccountFor(doc, settings, docType)
  const lines: PostingLine[] = [{ account: settlement, debit: amount }]
  const policyNotes: string[] = []

  if (deferred) {
    const deferredAccount = hasAcc(policy.deferredMembershipIncomeAccount)
      ? acc(policy.deferredMembershipIncomeAccount)
      : needAccount(
          settings,
          ['deferredMembershipIncomeAccount'],
          docType,
          'Deferred membership income',
        )
    lines.push({ account: deferredAccount, credit: amount, memo: 'Deferred membership income' })
    policyNotes.push(
      'Membership fee credited to deferred income — recognise over the membership period.',
    )
  } else {
    const income = hasAcc(policy.membershipFeeIncomeAccount)
      ? acc(policy.membershipFeeIncomeAccount)
      : needAccount(settings, ['membershipFeeAccount'], docType, 'Membership fees')
    lines.push({ account: income, credit: amount, memo: 'Membership fee income' })
    policyNotes.push(
      lifetime
        ? 'Lifetime membership fee recognised as income on receipt.'
        : 'Membership fee recognised as income on receipt.',
    )
  }

  return { lines, deferred, policyNotes }
}
