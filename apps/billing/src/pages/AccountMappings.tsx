import { useCallback, useEffect, useState } from 'react'
import { api, list, useSyncState } from '../lib/api'
import { pushToast } from '../lib/toast'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useT } from '../lib/i18n'

interface Mapping {
  id: number
  parentTenant: { id: number } | number
  sourceTenant: { id: number } | number
  sourceAccount: { id: number; code?: string; name?: string } | number
  parentTemplateAccount: { id: number; name?: string; code?: string } | number
  scope: 'parent' | 'branch'
  status: 'active' | 'unmapped' | 'pending-review' | 'rejected' | 'inactive'
  validation?: {
    typeCompatible?: boolean
    financialStatementCompatible?: boolean
    normalBalanceCompatible?: boolean
    currencyCompatible?: boolean
    postingEligible?: boolean
    templateActive?: boolean
  }
}

interface Account { id: number; code?: string; name: string; type?: string; tenant?: number }
interface Template { id: number; name: string; code?: string; type?: string; active?: boolean }

export default function AccountMappings() {
  const t = useT()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const { cacheVersion } = useSyncState()
  const [mappings, setMappings] = useState<Mapping[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [unmapped, setUnmapped] = useState<Account[]>([])
  const [loading, setLoading] = useState(false)
  const [sourceAccount, setSourceAccount] = useState('')
  const [templateAccount, setTemplateAccount] = useState('')
  const [scope, setScope] = useState<'parent' | 'branch'>('branch')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [mRes, aRes, tRes, uRes] = await Promise.all([
        list<Mapping>('account-mappings', tenantQuery),
        list<Account>('gl-accounts', tenantQuery),
        list<Template>('coa-template-accounts', {}),
        api<{ docs: Account[] }>(`/account-mappings/unmapped`, { query: tenantQuery }),
      ])
      setMappings(mRes.docs || [])
      setAccounts(aRes.docs || [])
      setTemplates(tRes.docs || [])
      setUnmapped(uRes.docs || [])
    } catch (e: any) {
      pushToast('error', 'Failed to load mappings', e?.message)
    } finally {
      setLoading(false)
    }
  }, [tenantQuery, cacheVersion])

  useEffect(() => { load() }, [load])

  const create = async () => {
    if (!sourceAccount || !templateAccount) return
    setSaving(true)
    try {
      await api('/account-mappings', {
        method: 'POST',
        body: {
          sourceAccount: Number(sourceAccount),
          parentTemplateAccount: Number(templateAccount),
          scope,
          status: 'active',
          tenant: tenantId,
          parentTenant: tenantId,
          sourceTenant: tenantId,
        },
      })
      pushToast('success', 'Mapping created')
      setSourceAccount('')
      setTemplateAccount('')
      await load()
    } catch (e: any) {
      pushToast('error', 'Create failed', e?.message)
    } finally {
      setSaving(false)
    }
  }

  const toggleStatus = async (m: Mapping) => {
    const next = m.status === 'active' ? 'inactive' : 'active'
    try {
      await api(`/account-mappings/${m.id}`, { method: 'PATCH', body: { status: next } })
      pushToast('success', `Mapping ${next}`)
      await load()
    } catch (e: any) {
      pushToast('error', 'Update failed', e?.message)
    }
  }

  const idOf = (v: any) => (typeof v === 'object' && v !== null ? v.id : v)
  const nameOfAccount = (v: any) => {
    const id = idOf(v)
    const a = accounts.find((x) => x.id === id)
    return a ? `${a.code || ''} ${a.name}`.trim() : String(id)
  }
  const nameOfTemplate = (v: any) => {
    const id = idOf(v)
    const t = templates.find((x) => x.id === id)
    return t ? `${t.code || ''} ${t.name}`.trim() : String(id)
  }

  const warnings = (m: Mapping) => {
    const v = m.validation || {}
    const w: string[] = []
    if (v.typeCompatible === false) w.push('Type mismatch')
    if (v.financialStatementCompatible === false) w.push('FS mismatch')
    if (v.currencyCompatible === false) w.push('Currency mismatch')
    if (v.templateActive === false) w.push('Template inactive')
    if (v.normalBalanceCompatible === false) w.push('Normal balance differs (review)')
    if (v.postingEligible === false) w.push('Non-posting (review)')
    return w
  }

  return (
    <div className="p-6 space-y-6">
      <h1 className="text-2xl font-semibold">Account Mappings</h1>

      <div className="border rounded p-4 space-y-3">
        <h2 className="font-medium">Create mapping</h2>
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-sm">Source GL account</label>
            <select value={sourceAccount} onChange={(e) => setSourceAccount(e.target.value)} className="border rounded px-2 py-1">
              <option value="">-- select --</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.code} {a.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm">Parent template account</label>
            <select value={templateAccount} onChange={(e) => setTemplateAccount(e.target.value)} className="border rounded px-2 py-1">
              <option value="">-- select --</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.code} {t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm">Scope</label>
            <select value={scope} onChange={(e) => setScope(e.target.value as any)} className="border rounded px-2 py-1">
              <option value="parent">Parent</option>
              <option value="branch">Branch</option>
            </select>
          </div>
          <button onClick={create} disabled={saving} className="px-4 py-1 rounded bg-blue-600 text-white disabled:opacity-50">
            {saving ? 'Saving…' : 'Create & Activate'}
          </button>
        </div>
      </div>

      <div>
        <h2 className="font-medium mb-2">Mappings ({mappings.length})</h2>
        {loading ? <p>Loading…</p> : (
          <table className="w-full text-sm border">
            <thead>
              <tr className="bg-gray-100">
                <th className="p-2 text-left">Source account</th>
                <th className="p-2 text-left">Template account</th>
                <th className="p-2 text-left">Scope</th>
                <th className="p-2 text-left">Status</th>
                <th className="p-2 text-left">Warnings</th>
                <th className="p-2 text-left">Actions</th>
              </tr>
            </thead>
            <tbody>
              {mappings.map((m) => (
                <tr key={m.id} className="border-t">
                  <td className="p-2">{nameOfAccount(m.sourceAccount)}</td>
                  <td className="p-2">{nameOfTemplate(m.parentTemplateAccount)}</td>
                  <td className="p-2">{m.scope}</td>
                  <td className="p-2">{m.status}</td>
                  <td className="p-2 text-amber-700">{warnings(m).join(', ') || '—'}</td>
                  <td className="p-2">
                    <button onClick={() => toggleStatus(m)} className="text-blue-600 underline">
                      {m.status === 'active' ? 'Deactivate' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))}
              {mappings.length === 0 && (
                <tr><td colSpan={6} className="p-4 text-center text-gray-500">No mappings</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <h2 className="font-medium mb-2">Unmapped accounts ({unmapped.length})</h2>
        <ul className="list-disc pl-6 text-sm">
          {unmapped.map((a) => (
            <li key={a.id}>{a.code} {a.name} ({a.type})</li>
          ))}
          {unmapped.length === 0 && <li className="text-gray-500">None</li>}
        </ul>
      </div>
    </div>
  )
}