import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X, Loader2 } from 'lucide-react'
import { LiquidButton } from './ui/LiquidButton'
import { useT } from '../lib/i18n'
import { api } from '../lib/api'
import { pushToast } from '../lib/toast'
import type { AccountType, AccountGroup, Account } from '../lib/types'

export type ModalLevel = 'category' | 'group' | 'subgroup'
export type ModalMode = 'create' | 'edit'

export interface AccountGroupModalProps {
  isOpen: boolean
  onClose: () => void
  mode: ModalMode
  level: ModalLevel
  // For create mode
  parentId?: number | null
  parentName?: string
  accountType?: AccountType
  // For edit mode
  initialData?: AccountGroup | Account
  // Callback on successful create/edit
  onSuccess?: (data: AccountGroup | Account) => void
  // Current tenant
  tenantId?: string | number
}

const LEVEL_LABELS: Record<ModalLevel, { singular: string; plural: string }> = {
  category: { singular: 'Category', plural: 'Categories' },
  group: { singular: 'Group', plural: 'Groups' },
  subgroup: { singular: 'Subgroup', plural: 'Subgroups' },
}

const LEVEL_PLACEHOLDERS: Record<ModalLevel, string> = {
  category: 'e.g. Investments',
  group: 'e.g. Bank Accounts',
  subgroup: 'e.g. Current Account',
}

const LEVEL_HELP: Record<ModalLevel, string> = {
  category: 'Top-level category under the account class (e.g., "Current Assets" under Assets)',
  group: 'Account group under the selected category (e.g., "Bank Account" under Current Assets)',
  subgroup: 'Sub-group under the selected group (e.g., "Current Account" under Bank Account)',
}

export default function AccountGroupModal({
  isOpen,
  onClose,
  mode,
  level,
  parentId,
  parentName,
  accountType,
  initialData,
  onSuccess,
  tenantId,
}: AccountGroupModalProps) {
  const t = useT()
  const modalRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [name, setName] = React.useState('')
  const [code, setCode] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const { singular, plural } = LEVEL_LABELS[level]
  const localizedSingular = t(`accounts.level.${level}`, singular)

  // Initialize form on open or when initialData changes
  useEffect(() => {
    if (isOpen) {
      if (mode === 'edit' && initialData) {
        setName(initialData.name || '')
        setCode(initialData.code || '')
        setDescription(initialData.description || '')
      } else {
        setName('')
        setCode('')
        setDescription('')
      }
      setError(null)
      // Focus input after render
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [isOpen, mode, initialData])

  // Handle Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  // Click outside to close (on backdrop)
  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    if (mode === 'create' && !parentId && level !== 'category') return

    setSaving(true)
    setError(null)

    try {
      // A heading always belongs to a company. Without an active company the
      // server would reject the create (tenant is required), so fail fast in
      // the UI with an actionable message instead of sending a broken write.
      const resolvedTenant =
        tenantId != null && String(tenantId).trim() !== '' ? tenantId : undefined
      if (mode === 'create' && resolvedTenant == null) {
        setError('Select a company before creating an account heading.')
        setSaving(false)
        return
      }

      const payload = {
        name: name.trim(),
        code: code.trim() || undefined,
        description: description.trim() || undefined,
        // Tenant is immutable after creation: updates never send it.
        ...(mode === 'create' && resolvedTenant != null ? { tenant: resolvedTenant } : {}),
      }

      let result: AccountGroup | Account

      if (mode === 'create') {
        if (level === 'category') {
          // Category: create account-group under class root
          result = await api('/account-groups', {
            method: 'POST',
            body: {
              ...payload,
              type: accountType,
              parent: parentId ?? null,
              level: 1,
            },
          }) as AccountGroup
        } else if (level === 'group') {
          // Group: create account-group under category
          result = await api('/account-groups', {
            method: 'POST',
            body: {
              ...payload,
              type: accountType,
              parent: parentId,
              level: 2,
            },
          }) as AccountGroup
        } else {
          // Subgroup: create account-group under group
          result = await api('/account-groups', {
            method: 'POST',
            body: {
              ...payload,
              type: accountType,
              parent: parentId,
              level: 3,
            },
          }) as AccountGroup
        }
      } else {
        // Edit mode
        const id = (initialData as AccountGroup | Account).id
        const endpoint = level === 'category' ? '/account-groups' : '/gl-accounts'
        result = await api(`${endpoint}/${id}`, {
          method: 'PATCH',
          body: payload,
        }) as AccountGroup | Account
      }

      pushToast(
        'success',
        `${localizedSingular} ${mode === 'create' ? t('accounts.groupCreated', 'Created') : t('accounts.groupUpdated', 'Updated')}`,
        `"${name}" ${mode === 'create' ? t('accounts.hasBeenCreated', 'has been created.') : t('accounts.hasBeenUpdated', 'has been updated.')}`,
      )
      onSuccess?.(result)
      onClose()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      pushToast('error', `${t('accounts.failedTo', 'Failed to')} ${localizedSingular.toLowerCase()}`, message)
    } finally {
      setSaving(false)
    }
  }

  if (!isOpen) return null

  const title = `${mode === 'create' ? t('accounts.addAccountShort', 'Add') : t('common.edit', 'Edit')} ${localizedSingular}`

  const modalContent = (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={handleBackdropClick}>
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />

      {/* Modal */}
      <div
        ref={modalRef}
        className="relative w-full max-w-md rounded-xl bg-white shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 id="modal-title" className="text-lg font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors disabled:opacity-50"
            aria-label={t('common.close', 'Close')}
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <form id="account-group-form" onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Parent context */}
          {parentName && (
            <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
              <p className="text-xs font-medium text-slate-500">{t('accounts.parent', 'Parent')}</p>
              <p className="text-sm font-medium text-slate-900">{parentName}</p>
              <p className="text-xs text-slate-500 mt-0.5">{t(`accounts.levelHelp.${level}`, LEVEL_HELP[level])}</p>
            </div>
          )}

          {/* Name */}
          <div>
            <label htmlFor="name" className="block text-xs font-medium text-slate-700 mb-1">
              {t('common.name', 'Name')} <span className="text-crimson-600">*</span>
            </label>
            <input
              ref={inputRef}
              id="name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t(`accounts.levelPlaceholder.${level}`, LEVEL_PLACEHOLDERS[level])}
              required
              disabled={saving}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 disabled:bg-slate-50"
              autoComplete="off"
            />
          </div>

          {/* Code */}
          <div>
            <label htmlFor="code" className="block text-xs font-medium text-slate-700 mb-1">
              {t('accounts.codeOptional', 'Code (optional)')}
            </label>
            <input
              id="code"
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={t('accounts.codePlaceholder', 'e.g. 1500')}
              disabled={saving}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 disabled:bg-slate-50"
              autoComplete="off"
            />
          </div>

          {/* Description */}
          <div>
            <label htmlFor="description" className="block text-xs font-medium text-slate-700 mb-1">
              {t('accounts.descriptionOptional', 'Description (optional)')}
            </label>
            <textarea
              id="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('accounts.briefDescription', 'Brief description...')}
              rows={3}
              disabled={saving}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 disabled:bg-slate-50 resize-none"
            />
          </div>

          {/* Error */}
          {error && (
            <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">
              {error}
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
          <LiquidButton
            type="button"
            onClick={onClose}
            disabled={saving}
            variant="outline"
            size="sm"
          >
            {t('common.cancel', 'Cancel')}
          </LiquidButton>
          <LiquidButton
            type="submit"
            form="account-group-form"
            disabled={saving}
            size="sm"
            className="bg-slate-900 hover:bg-slate-800"
          >
            {mode === 'create'
              ? `${t('accounts.createAction', 'Create')} ${localizedSingular}`
              : `${t('common.save', 'Save')} ${localizedSingular}`}
          </LiquidButton>
        </div>
      </div>
    </div>
  )

  return createPortal(modalContent, document.body)
}