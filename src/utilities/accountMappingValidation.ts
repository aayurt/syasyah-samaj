import { extractID } from '@/utilities/extractID'
import { isContraSection, isStatementSection } from '@/utilities/statementSections'

/**
 * Phase 5.1.2 / 5.3.1 — recompute the validation group for a single account
 * mapping. Returns the validation object; does not persist. Callers persist.
 *
 * Phase 5.3.1 additions:
 *   - sectionCompatible: explicit source/template sections must agree.
 *   - contraCompatible: a contra section never matches an ordinary section.
 *   - legacyTypeTolerated: matching sections tolerate a legacy `type` mismatch
 *     (type/financialStatement are immutable once an account has activity).
 *   - classificationUnresolved: neither side has a section — surfaced so the
 *     fallback is visible instead of silently assumed.
 */
export async function computeMappingValidation(
  payload: any,
  mapping: any,
): Promise<Record<string, any>> {
  const sourceAccountId = extractID(mapping?.sourceAccount)
  const templateId = extractID(mapping?.parentTemplateAccount)
  const sourceAcct = sourceAccountId
    ? await payload
        .findByID({
          collection: 'gl-accounts',
          id: sourceAccountId,
          depth: 0,
          overrideAccess: true,
        })
        .catch(() => null)
    : null
  const tmplRaw = templateId
    ? await payload
        .findByID({
          collection: 'coa-template-accounts',
          id: templateId,
          depth: 0,
          overrideAccess: true,
        })
        .catch(() => null)
    : null
  const tmpl = tmplRaw && (tmplRaw as any).docs ? (tmplRaw as any).docs[0] : tmplRaw
  const s: any = sourceAcct && (sourceAcct as any).docs ? (sourceAcct as any).docs[0] : sourceAcct
  const t: any = tmpl

  // Ownership bridge: a mapping may only point at a template owned by the
  // mapping's parent accounting entity. Legacy shared templates (tenant = null)
  // are tolerated until their ownership is decided; an explicit different
  // tenant is never valid (COA-012).
  const parentTenantId = extractID(mapping?.parentTenant)
  const sourceTenantId = extractID(mapping?.sourceTenant)
  const tmplTenantId = extractID((t as any)?.tenant)
  const templateTenantCompatible =
    tmplTenantId == null ||
    parentTenantId == null ||
    String(tmplTenantId) === String(parentTenantId)
  const sourceTenantCompatible =
    s?.tenant == null ||
    sourceTenantId == null ||
    String(extractID(s.tenant)) === String(sourceTenantId)
  const typeOk = !t?.type || !s?.type || s.type === t.type
  const fsOk =
    !t?.financialStatement ||
    !s?.financialStatement ||
    s.financialStatement === t.financialStatement
  const currOk =
    !t?.currencyCode || !s?.currencyCode || s.currencyCode === (t.currencyCode || 'NPR')
  const tmplActive = t?.active !== false && t?.status !== 'inactive'
  const nbOk = !t?.normalBalance || !s?.normalBalance || s.normalBalance === t.normalBalance
  const postingOk = s?.postingAllowed !== false

  const sourceSection = isStatementSection(s?.statementSection) ? s.statementSection : null
  const templateSection = isStatementSection(t?.statementSection) ? t.statementSection : null
  // Missing source classification may fall back to a valid template
  // classification; only two explicit, contradictory sections are a conflict.
  const sectionOk =
    sourceSection == null || templateSection == null || sourceSection === templateSection
  const contraOk =
    sourceSection == null ||
    templateSection == null ||
    isContraSection(sourceSection) === isContraSection(templateSection)
  const legacyTypeTolerated =
    !typeOk && sourceSection != null && templateSection != null && sourceSection === templateSection
  const classificationUnresolved = sourceSection == null && templateSection == null

  return {
    typeCompatible: typeOk,
    financialStatementCompatible: fsOk,
    normalBalanceCompatible: nbOk,
    currencyCompatible: currOk,
    postingEligible: postingOk,
    templateActive: tmplActive,
    sectionCompatible: sectionOk,
    contraCompatible: contraOk,
    legacyTypeTolerated,
    classificationUnresolved,
    templateTenantCompatible,
    sourceTenantCompatible,
    lastValidatedAt: new Date().toISOString(),
  }
}

/**
 * Single activation policy used by the AccountMappings collection hook.
 * Existing checks are preserved; section/contra agreement is added and a
 * legacy type mismatch is tolerated only when the sections match.
 */
export function isMappingActivatable(validation: Record<string, any> | null | undefined): boolean {
  const v = validation || {}
  return Boolean(
    (v.typeCompatible || v.legacyTypeTolerated) &&
    v.financialStatementCompatible &&
    v.currencyCompatible &&
    v.templateActive &&
    (v.sectionCompatible ?? true) &&
    (v.contraCompatible ?? true) &&
    v.templateTenantCompatible !== false &&
    v.sourceTenantCompatible !== false,
  )
}

/** Human-readable reason a mapping cannot be activated (empty when it can). */
export function mappingActivationError(validation: Record<string, any> | null | undefined): string {
  if (isMappingActivatable(validation)) return ''
  const v = validation || {}
  const reasons: string[] = []
  if (!v.typeCompatible && !v.legacyTypeTolerated) reasons.push('account type is incompatible')
  if (!v.financialStatementCompatible) reasons.push('financial statement is incompatible')
  if (!v.currencyCompatible) reasons.push('currency is incompatible')
  if (!v.templateActive) reasons.push('template is inactive')
  if (v.sectionCompatible === false) reasons.push('statement sections conflict')
  if (v.contraCompatible === false) reasons.push('contra classification conflicts')
  if (v.templateTenantCompatible === false)
    reasons.push('template belongs to a different parent entity')
  if (v.sourceTenantCompatible === false)
    reasons.push('source account belongs to a different company')
  return reasons.join('; ')
}

/**
 * Revalidate all mappings referencing a given GL account or template account.
 * Called from collection hooks to prevent stale validation.
 */
export async function revalidateMappingsForAccount(payload: any, sourceAccountId: any) {
  try {
    const res = await payload.find({
      collection: 'account-mappings',
      where: { sourceAccount: { equals: sourceAccountId } },
      limit: 500,
      depth: 0,
      overrideAccess: true,
    })
    for (const m of (res.docs as any[]) || []) {
      const v = await computeMappingValidation(payload, m)
      await payload
        .update({
          collection: 'account-mappings',
          id: m.id,
          data: { validation: v },
          overrideAccess: true,
        })
        .catch(() => {})
    }
  } catch {
    /* best effort */
  }
}

export async function ensureMappingValid(payload: any, mapping: any): Promise<any> {
  // Recompute if stale: account or template updated after last validation.
  try {
    const v = await computeMappingValidation(payload, mapping)
    if (JSON.stringify(v) !== JSON.stringify(mapping?.validation || {})) {
      await payload
        .update({
          collection: 'account-mappings',
          id: mapping.id,
          data: { validation: v },
          overrideAccess: true,
        })
        .catch(() => {})
      mapping.validation = v
    }
  } catch {
    /* best effort */
  }
  return mapping
}

export async function revalidateMappingsForTemplate(payload: any, templateId: any) {
  try {
    const res = await payload.find({
      collection: 'account-mappings',
      where: { parentTemplateAccount: { equals: templateId } },
      limit: 500,
      depth: 0,
      overrideAccess: true,
    })
    for (const m of (res.docs as any[]) || []) {
      const v = await computeMappingValidation(payload, m)
      await payload
        .update({
          collection: 'account-mappings',
          id: m.id,
          data: { validation: v },
          overrideAccess: true,
        })
        .catch(() => {})
    }
  } catch {
    /* best effort */
  }
}
