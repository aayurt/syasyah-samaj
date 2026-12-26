import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pencil, Plus, Search, ShieldCheck, Trash2, X } from 'lucide-react'
import { api } from '../lib/api'
import { useTenant } from '../lib/tenant'
import { useT } from '../lib/i18n'
import { pushToast } from '../lib/toast'
import {
  COMPANY_ROLES,
  COMPANY_ROLE_PRESETS,
  GLOBAL_ROLES,
  ROLE_LABELS,
} from '@shared/permissions'

/**
 * User management for the global super admin.
 *
 * Lists every login across all companies, with global role and company
 * access. Add, edit (roles, company access, password reset) and delete are
 * handled by `/api/company-users`; the server re-checks the super-admin role
 * on every call. Non-super-admins get a restricted message, never the table.
 */

interface UserCompanyAccess {
  tenantId: string | null
  tenantName: string | null
  tenantCode: string | null
  roles: string[]
}

interface UserRow {
  id: number
  name: string | null
  email: string
  phoneNumber: string | null
  role: string
  banned: boolean
  createdAt: string | null
  tenants: UserCompanyAccess[]
}

interface CompanyOption {
  id: string
  name: string
  code: string | null
}

interface AccessDraft {
  tenant: string
  roles: string[]
}

type Translate = (key: string, fallback?: string) => string

const inputCls =
  'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500'

function companyLabel(companies: CompanyOption[], id: string): string {
  const found = companies.find((company) => company.id === String(id))
  if (!found) return `#${id}`
  return found.code ? `${found.code} — ${found.name}` : found.name
}

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role.replace(/-/g, ' ')
}

function AccessEditor({
  access,
  companies,
  onChange,
  t,
}: {
  access: AccessDraft[]
  companies: CompanyOption[]
  onChange: (next: AccessDraft[]) => void
  t: Translate
}) {
  const used = new Set(access.map((row) => row.tenant))
  const nextCompany = companies.find((company) => !used.has(company.id))

  const addRow = () => {
    if (!nextCompany) return
    const defaultRole = 'data-entry'
    onChange([...access, { tenant: nextCompany.id, roles: [defaultRole] }])
  }

  const removeRow = (index: number) => {
    onChange(access.filter((_, i) => i !== index))
  }

  const setTenant = (index: number, tenant: string) => {
    onChange(access.map((row, i) => (i === index ? { ...row, tenant } : row)))
  }

  const toggleRole = (index: number, role: string) => {
    onChange(
      access.map((row, i) => {
        if (i !== index) return row
        return {
          ...row,
          roles: row.roles.includes(role)
            ? row.roles.filter((value) => value !== role)
            : [...row.roles, role],
        }
      }),
    )
  }

  return (
    <div className="space-y-2">
      {access.length === 0 && (
        <p className="text-xs text-slate-400">
          {t('users.noCompanyAccess', 'No company access')}
        </p>
      )}
      {access.map((row, index) => {
        const otherSelected = new Set(
          access.filter((_, i) => i !== index).map((item) => item.tenant),
        )
        return (
          <div key={index} className="space-y-2 rounded-lg border border-slate-200 p-3">
            <div className="flex items-center gap-2">
              <select
                aria-label={`${t('users.company', 'Company')} ${index + 1}`}
                value={row.tenant}
                onChange={(event) => setTenant(index, event.target.value)}
                className="h-9 min-w-0 flex-1 rounded border border-slate-300 px-2 text-sm"
              >
                <option value="">{t('users.selectCompany', 'Select company')}</option>
                {companies.map((company) => (
                  <option
                    key={company.id}
                    value={company.id}
                    disabled={row.tenant !== company.id && otherSelected.has(company.id)}
                  >
                    {company.code ? `${company.code} — ${company.name}` : company.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => removeRow(index)}
                aria-label={`${t('users.remove', 'Remove')} ${index + 1}`}
                className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
              >
                <Trash2 size={14} />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COMPANY_ROLES.map((role) => {
                const active = row.roles.includes(role)
                const preset = COMPANY_ROLE_PRESETS[role]
                return (
                  <button
                    key={role}
                    type="button"
                    aria-pressed={active}
                    title={preset?.description ?? role}
                    onClick={() => toggleRole(index, role)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                      active
                        ? 'border-crimson-600 bg-crimson-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {roleLabel(role)}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
      <button
        type="button"
        onClick={addRow}
        disabled={!nextCompany}
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Plus size={13} />
        {t('users.addCompany', 'Add company')}
      </button>
    </div>
  )
}

function UserDialog({
  mode,
  user,
  companies,
  t,
  onClose,
  onSaved,
}: {
  mode: 'add' | 'edit'
  user?: UserRow
  companies: CompanyOption[]
  t: Translate
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(user?.name ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber ?? '')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState(user?.role ?? 'user')
  const [access, setAccess] = useState<AccessDraft[]>(
    (user?.tenants ?? []).map((row) => ({
      tenant: row.tenantId ? String(row.tenantId) : '',
      roles: row.roles,
    })),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [saving, onClose])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    setError('')

    if (name.trim().length < 2) {
      setError(t('users.errorName', 'Enter the user’s full name.'))
      return
    }
    if (mode === 'add' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(t('users.errorEmail', 'Enter a valid email address.'))
      return
    }
    if ((mode === 'add' || password) && password.length < 8) {
      setError(t('users.errorPassword', 'Use a password of at least 8 characters.'))
      return
    }
    if (access.some((row) => !row.tenant || row.roles.length === 0)) {
      setError(
        t('users.errorAccess', 'Choose a company and at least one role for each company row.'),
      )
      return
    }

    const tenantsPayload = access.map((row) => ({
      tenant: Number(row.tenant),
      roles: row.roles,
    }))

    setSaving(true)
    try {
      if (mode === 'add') {
        await api('/company-users', {
          method: 'POST',
          immediate: true,
          skipToast: true,
          body: {
            name: name.trim(),
            email: email.trim(),
            phoneNumber: phoneNumber.trim(),
            password,
            globalRole: role,
            tenants: tenantsPayload,
          },
        })
      } else if (user) {
        await api(`/company-users/${user.id}`, {
          method: 'PATCH',
          immediate: true,
          skipToast: true,
          body: {
            name: name.trim(),
            phoneNumber: phoneNumber.trim(),
            role,
            tenants: tenantsPayload,
            ...(password ? { password } : {}),
          },
        })
      }
      window.dispatchEvent(new CustomEvent('billing-users-changed'))
      pushToast(
        'success',
        mode === 'add' ? t('users.created', 'User created.') : t('users.updated', 'User saved.'),
      )
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('users.saveFailed', 'Could not save user.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-dialog-title"
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 id="user-dialog-title" className="text-lg font-semibold text-slate-900">
              {mode === 'add'
                ? t('users.dialogAddTitle', 'Add user')
                : t('users.dialogEditTitle', 'Edit user')}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {t('users.dialogSubtitle', 'Set the login, global role and company access.')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={t('users.close', 'Close')}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4 px-5 py-4">
          {error && (
            <p
              role="alert"
              className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              {error}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs font-medium text-slate-600">
              {t('users.fullName', 'Full name')}
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                autoComplete="name"
                className={inputCls}
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              {t('users.email', 'Email')}
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                disabled={mode === 'edit'}
                autoComplete="email"
                className={`${inputCls} disabled:bg-slate-50 disabled:text-slate-500`}
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              {t('users.phoneOptional', 'Phone (optional)')}
              <input
                type="tel"
                value={phoneNumber}
                onChange={(event) => setPhoneNumber(event.target.value)}
                autoComplete="tel"
                className={inputCls}
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              {mode === 'add'
                ? t('users.temporaryPassword', 'Temporary password')
                : t('users.newPassword', 'New password (optional)')}
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required={mode === 'add'}
                minLength={mode === 'add' ? 8 : undefined}
                autoComplete="new-password"
                className={inputCls}
              />
              <span className="mt-1 block text-[11px] font-normal text-slate-400">
                {mode === 'add'
                  ? t('users.passwordHint', 'At least 8 characters. Share it securely.')
                  : t('users.passwordKeepHint', 'Leave blank to keep the current password.')}
              </span>
            </label>
          </div>

          <label className="block text-xs font-medium text-slate-600">
            {t('users.globalRole', 'Global role')}
            <select
              value={role}
              onChange={(event) => setRole(event.target.value)}
              className={`${inputCls} h-[38px]`}
            >
              {GLOBAL_ROLES.map((globalRole) => (
                <option key={globalRole} value={globalRole}>
                  {roleLabel(globalRole)}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-[11px] font-normal text-slate-400">
              {t('users.globalRoleHint', 'Decides which app area and reports this person can open.')}
            </span>
          </label>

          <fieldset>
            <legend className="text-xs font-medium text-slate-600">
              {t('users.companyAccess', 'Company access')}
            </legend>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {t('users.companyAccessHint', 'Pick each company and the roles this person holds there.')}
            </p>
            <div className="mt-2">
              <AccessEditor access={access} companies={companies} onChange={setAccess} t={t} />
            </div>
          </fieldset>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded px-4 py-1.5 text-sm text-slate-500 hover:bg-slate-100 disabled:opacity-40"
            >
              {t('users.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded bg-crimson-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving
                ? mode === 'add'
                  ? t('users.creating', 'Creating…')
                  : t('users.saving', 'Saving…')
                : mode === 'add'
                  ? t('users.create', 'Create user')
                  : t('users.save', 'Save changes')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function UsersPage() {
  const { isSuperAdmin } = useTenant()
  const t = useT()
  // Keep the translator in a ref so loadUsers stays stable across renders
  // (a new function identity each render would re-run the fetch loop).
  const tRef = useRef(t)
  tRef.current = t
  const [users, setUsers] = useState<UserRow[]>([])
  const [companies, setCompanies] = useState<CompanyOption[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<{ mode: 'add' } | { mode: 'edit'; user: UserRow } | null>(
    null,
  )

  const loadUsers = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await api<{ users: UserRow[]; companies: CompanyOption[] }>('/company-users', {
        immediate: true,
      })
      setUsers(res?.users ?? [])
      setCompanies(res?.companies ?? [])
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : tRef.current('users.loadFailed', 'Could not load users.'),
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (isSuperAdmin) void loadUsers()
  }, [isSuperAdmin, loadUsers])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return users
    return users.filter((user) => {
      const haystack = [
        user.name ?? '',
        user.email,
        user.phoneNumber ?? '',
        user.role,
        roleLabel(user.role),
        ...user.tenants.flatMap((row) => [
          row.tenantName ?? '',
          row.tenantCode ?? '',
          ...row.roles,
          ...row.roles.map(roleLabel),
        ]),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(needle)
    })
  }, [users, query])

  const removeUser = async (user: UserRow) => {
    const message = t(
      'users.deleteConfirm',
      'Delete {email}? This removes the login and its company access.',
    ).replace('{email}', user.email)
    if (!window.confirm(message)) return
    try {
      await api(`/company-users/${user.id}`, {
        method: 'DELETE',
        immediate: true,
        skipToast: true,
      })
      setUsers((current) => current.filter((row) => row.id !== user.id))
      window.dispatchEvent(new CustomEvent('billing-users-changed'))
      pushToast('success', t('users.deleted', 'User deleted.'))
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : t('users.deleteFailed', 'Could not delete user.'),
      )
    }
  }

  if (!isSuperAdmin) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-slate-400" />
          <h1 className="mt-3 text-lg font-semibold text-slate-900">
            {t('users.deniedTitle', 'Access restricted')}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {t('users.deniedBody', 'Only a super admin can manage users.')}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="w-full space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{t('users.title', 'Users')}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {t('users.subtitle', 'Manage logins, global roles and company access.')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDialog({ mode: 'add' })}
          className="inline-flex items-center gap-1.5 rounded-md bg-crimson-600 px-3 py-2 text-sm font-medium text-white hover:bg-crimson-700"
        >
          <Plus size={16} />
          {t('users.addUser', 'Add user')}
        </button>
      </div>

      <div className="relative max-w-md">
        <Search
          size={15}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
        />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('users.searchPlaceholder', 'Search by name, email, role or company')}
          className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-slate-400"
        />
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadUsers()}
            className="rounded border border-red-300 px-2 py-0.5 text-xs font-medium hover:bg-red-100"
          >
            {t('users.retry', 'Retry')}
          </button>
        </div>
      )}

      {loading && users.length === 0 ? (
        <p className="text-sm text-slate-500">{t('users.loading', 'Loading users…')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-100 text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">{t('users.name', 'Name')}</th>
                <th className="px-4 py-3">{t('users.email', 'Email')}</th>
                <th className="px-4 py-3">{t('users.globalRole', 'Global role')}</th>
                <th className="px-4 py-3">{t('users.companyAccess', 'Company access')}</th>
                <th className="px-4 py-3 text-right">{t('users.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((user) => (
                <tr key={user.id}>
                  <td className="px-4 py-3 font-medium text-slate-800">{user.name || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{user.email}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {roleLabel(user.role)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {user.tenants.length === 0 ? (
                      <span className="text-xs text-slate-400">
                        {t('users.noCompanyAccess', 'No company access')}
                      </span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {user.tenants.map((row) => (
                          <span
                            key={row.tenantId ?? row.tenantName ?? 'company'}
                            className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600"
                          >
                            {row.tenantName || row.tenantCode || `#${row.tenantId}`}:{' '}
                            {row.roles.map(roleLabel).join(', ')}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setDialog({ mode: 'edit', user })}
                        aria-label={`${t('users.edit', 'Edit')} ${user.email}`}
                        className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeUser(user)}
                        aria-label={`${t('users.delete', 'Delete')} ${user.email}`}
                        className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && !loading && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-sm text-slate-400">
                    {t('users.noUsers', 'No users found.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {dialog && (
        <UserDialog
          key={dialog.mode === 'edit' ? dialog.user.id : 'add'}
          mode={dialog.mode}
          user={dialog.mode === 'edit' ? dialog.user : undefined}
          companies={companies}
          t={t}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null)
            void loadUsers()
          }}
        />
      )}
    </div>
  )
}
