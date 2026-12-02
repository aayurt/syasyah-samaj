import type { TenantOption } from '../../../../lib/tenant'

interface Props {
  tenant?: TenantOption | null
  tenants?: TenantOption[]
  className?: string
}

function parentCode(tenant: TenantOption, tenants: TenantOption[]): string | null {
  const parent = tenant.parent
  if (!parent) return null
  if (typeof parent === 'object')
    return parent.code ?? (parent.id != null ? String(parent.id) : null)
  return tenants.find((t) => String(t.id) === String(parent))?.code ?? String(parent)
}

/**
 * Read-only company scope chip shown next to the module title.
 * Parent companies own templates; branches own accounts and mappings.
 */
export default function AccountScopeBadge({ tenant, tenants = [], className = '' }: Props) {
  if (!tenant) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-500 ${className}`}
      >
        No company selected
      </span>
    )
  }

  if (tenant.type === 'central') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700 ${className}`}
        title="Parent company — account templates and consolidated mappings live here."
      >
        <span aria-hidden>●</span> Parent · {tenant.code}
      </span>
    )
  }

  const parent = parentCode(tenant, tenants)
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border border-purple-200 bg-purple-50 px-2 py-1 text-xs font-medium text-purple-700 ${className}`}
      title={parent ? `Branch of ${parent}` : 'Branch company'}
    >
      <span aria-hidden>◐</span> Branch · {tenant.code}
      {parent ? ` of ${parent}` : ''}
    </span>
  )
}
