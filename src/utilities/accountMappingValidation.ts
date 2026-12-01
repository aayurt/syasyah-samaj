import { extractID } from '@/utilities/extractID'

/**
 * Phase 5.1.2 — recompute the validation group for a single account mapping.
 * Returns the validation object; does not persist. Callers persist.
 */
export async function computeMappingValidation(payload: any, mapping: any): Promise<Record<string, any>> {
  const sourceAccountId = extractID(mapping?.sourceAccount)
  const templateId = extractID(mapping?.parentTemplateAccount)
  const sourceAcct = sourceAccountId
    ? await payload.findByID({ collection: 'gl-accounts', id: sourceAccountId, depth: 0, overrideAccess: true }).catch(() => null)
    : null
  const tmplRaw = templateId
    ? await payload.findByID({ collection: 'coa-template-accounts', id: templateId, depth: 0, overrideAccess: true }).catch(() => null)
    : null
  const tmpl = tmplRaw && (tmplRaw as any).docs ? (tmplRaw as any).docs[0] : tmplRaw
  const s: any = sourceAcct && (sourceAcct as any).docs ? (sourceAcct as any).docs[0] : sourceAcct
  const t: any = tmpl
  const typeOk = !t?.type || !s?.type || s.type === t.type
  const fsOk = !t?.financialStatement || !s?.financialStatement || s.financialStatement === t.financialStatement
  const currOk = !t?.currencyCode || !s?.currencyCode || s.currencyCode === (t.currencyCode || 'NPR')
  const tmplActive = t?.active !== false && t?.status !== 'inactive'
  const nbOk = !t?.normalBalance || !s?.normalBalance || s.normalBalance === t.normalBalance
  const postingOk = s?.postingAllowed !== false
  return {
    typeCompatible: typeOk,
    financialStatementCompatible: fsOk,
    normalBalanceCompatible: nbOk,
    currencyCompatible: currOk,
    postingEligible: postingOk,
    templateActive: tmplActive,
    lastValidatedAt: new Date().toISOString(),
  }
}

/**
 * Revalidate all mappings referencing a given GL account or template account.
 * Called from collection hooks to prevent stale validation.
 */
export async function revalidateMappingsForAccount(payload: any, sourceAccountId: any) {
  try {
    const res = await payload.find({ collection: 'account-mappings', where: { sourceAccount: { equals: sourceAccountId } }, limit: 500, depth: 0, overrideAccess: true })
    for (const m of (res.docs as any[]) || []) {
      const v = await computeMappingValidation(payload, m)
      await payload.update({ collection: 'account-mappings', id: m.id, data: { validation: v }, overrideAccess: true }).catch(() => {})
    }
  } catch { /* best effort */ }
}

export async function ensureMappingValid(payload: any, mapping: any): Promise<any> {
  // Recompute if stale: account or template updated after last validation.
  try {
    const v = await computeMappingValidation(payload, mapping)
    if (JSON.stringify(v) !== JSON.stringify(mapping?.validation || {})) {
      await payload.update({ collection: 'account-mappings', id: mapping.id, data: { validation: v }, overrideAccess: true }).catch(() => {})
      mapping.validation = v
    }
  } catch { /* best effort */ }
  return mapping
}

export async function revalidateMappingsForTemplate(payload: any, templateId: any) {
  try {
    const res = await payload.find({ collection: 'account-mappings', where: { parentTemplateAccount: { equals: templateId } }, limit: 500, depth: 0, overrideAccess: true })
    for (const m of (res.docs as any[]) || []) {
      const v = await computeMappingValidation(payload, m)
      await payload.update({ collection: 'account-mappings', id: m.id, data: { validation: v }, overrideAccess: true }).catch(() => {})
    }
  } catch { /* best effort */ }
}