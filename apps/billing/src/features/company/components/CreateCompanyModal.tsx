/**
 * CreateCompanyModal Component
 * 
 * Reusable modal for creating/editing companies (parent or child).
 * Used by CompanySelector, SetupWizard, and CompanySwitcher.
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Loader2, Building2, MapPin } from 'lucide-react'
import { api } from '../../../lib/api'
import { pushToast } from '../../../lib/toast'
import { useT } from '../../../lib/i18n'
import type { Company, CreateCompanyData, CompanyType } from '../types/company.types'

interface CreateCompanyModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: (company: Company) => void
  /** Mode: 'create' or 'edit' */
  mode?: 'create' | 'edit'
  /** Company type to create */
  companyType?: CompanyType
  /** Parent company ID (for child companies) */
  parentId?: string | null
  /** Parent company name (for display) */
  parentName?: string
  /** Company to edit (in edit mode) */
  initialData?: Company
  /** Error message */
  error?: string
  /** Title override */
  title?: string
}

export function CreateCompanyModal({
  isOpen,
  onClose,
  onSuccess,
  mode = 'create',
  companyType = 'illaka',
  parentId = null,
  parentName,
  initialData,
  error: propError,
  title,
}: CreateCompanyModalProps) {
  const t = useT()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [pan, setPan] = useState('')
  const [contact, setContact] = useState('')
  const [email, setEmail] = useState('')
  const [address, setAddress] = useState('')
  const [slug, setSlug] = useState('')
  const [active, setActive] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState(propError || '')
  const nameRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  /** True once the user types their own code — stop overwriting it from name. */
  const codeEditedRef = useRef(false)

  const isParent = companyType === 'central' || !parentId

  // Reset form when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      codeEditedRef.current = false
      setError(propError || '')
      if (initialData) {
        setName(initialData.name || '')
        setCode(initialData.code || '')
        setPan(initialData.pan || '')
        setContact(initialData.contactInfo?.phone || '')
        setEmail(initialData.contactInfo?.email || '')
        setAddress(initialData.location?.address || '')
        setSlug(initialData.slug || '')
        setActive(initialData.active ?? true)
      } else {
        setName('')
        setCode('')
        setPan('')
        setContact('')
        setEmail('')
        setAddress('')
        setSlug('')
        setActive(true)
      }
    }
  }, [isOpen, initialData, propError])

  // Focus name input on open
  useEffect(() => {
    if (isOpen && nameRef.current) {
      nameRef.current.focus()
    }
  }, [isOpen])

  // Auto-generate code from name until the user types their own
  useEffect(() => {
    if (initialData || codeEditedRef.current) return
    const generated = name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 20)
      .replace(/-+$/, '')
    setCode(generated)
  }, [name, initialData])

  // Auto-generate slug from name
  useEffect(() => {
    if (initialData) return
    const generated = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 50)
      .replace(/-+$/, '')
    setSlug(generated)
  }, [name, initialData])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    const trimmedName = name.trim()
    const trimmedCode = code.trim().toUpperCase()

    if (!trimmedName) {
      setError(t('company.nameRequired', 'Company name is required'))
      return
    }
    if (!trimmedCode) {
      setError(t('company.codeRequired', 'Company code is required'))
      return
    }

    setCreating(true)
    try {
      let result: Company

      if (mode === 'edit' && initialData) {
        // Update existing company
        const res = await api<{ doc: any }>(`/tenants/${initialData.id}`, {
          method: 'PATCH',
          immediate: true,
          body: {
            name: trimmedName,
            code: trimmedCode,
            pan: pan.trim() || undefined,
            contactInfo: {
              phone: contact.trim() || undefined,
              email: email.trim() || undefined,
            },
            location: {
              address: address.trim() || undefined,
            },
            slug: slug.trim() || undefined,
            active,
          },
        })
        result = transformTenant(res.doc)
      } else {
        // Create new company
        const finalSlug = slug.trim() || trimmedName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '')

        const res = await api<{ doc: any }>('/tenants', {
          method: 'POST',
          immediate: true,
          body: {
            name: trimmedName,
            code: trimmedCode,
            type: companyType,
            active,
            slug: finalSlug || trimmedCode.toLowerCase(),
            pan: pan.trim() || undefined,
            parent: parentId ? (Number(parentId) || parentId) : null,
            contactInfo: {
              phone: contact.trim() || undefined,
              email: email.trim() || undefined,
            },
            location: {
              address: address.trim() || undefined,
            },
          },
        })
        result = transformTenant(res.doc)
      }

      pushToast('success', t(mode === 'edit' ? 'company.updated' : 'company.created', 
        mode === 'edit' ? 'Company updated successfully' : 'Company created successfully'))
      onSuccess(result)
      onClose()
    } catch (err: any) {
      const msg = err?.message || t('company.saveFailed', 'Failed to save company')
      setError(msg)
      pushToast('error', msg)
    } finally {
      setCreating(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose()
    }
  }

  if (!isOpen) return null

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-company-title"
      onKeyDown={handleKeyDown}
    >
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 id="create-company-title" className="text-lg font-semibold text-slate-900 dark:text-white">
            {title || (mode === 'edit' 
              ? t('company.editTitle', 'Edit Company')
              : isParent
                ? t('company.createParentTitle', 'Create Parent Company')
                : t('company.createChildTitle', 'Create Sub-Company'))}
          </h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            aria-label={t('common.close', 'Close')}
          >
            <X size={20} />
          </button>
        </div>

        {/* Parent context display */}
        {parentName && (
          <div className="px-6 py-3 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50">
            <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
              <Building2 size={16} className="text-blue-600 dark:text-blue-400" />
              <span>{t('company.parentCompany', 'Parent Company:')}</span>
              <span className="font-medium text-slate-900 dark:text-white">{parentName}</span>
            </div>
          </div>
        )}

        {/* Form — the footer lives inside it so the Create button submits
            natively (and Enter in a field submits the form too). */}
        <form id="create-company-form" onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              {t('company.name', 'Company Name')} <span className="text-red-500">*</span>
            </label>
            <input
              ref={nameRef}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('company.namePlaceholder', 'e.g., Syasya Samaj Illaka')}
              className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 transition-colors"
              disabled={creating}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              {t('company.code', 'Code')} <span className="text-red-500">*</span>
            </label>
            <input
              ref={codeRef}
              type="text"
              value={code}
              onChange={(e) => {
                codeEditedRef.current = true
                setCode(e.target.value)
              }}
              placeholder={t('company.codePlaceholder', 'e.g., SYASYA-ILLAKA')}
              className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 transition-colors"
              disabled={creating}
              maxLength={20}
            />
          </div>

          {isParent && (
            <>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('company.pan', 'PAN (optional)')}
                </label>
                <input
                  type="text"
                  value={pan}
                  onChange={(e) => setPan(e.target.value)}
                  placeholder={t('company.panPlaceholder', 'e.g., 123456789')}
                  className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500"
                  disabled={creating}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('company.contact', 'Contact Phone (optional)')}
                </label>
                <input
                  type="tel"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder={t('company.contactPlaceholder', 'e.g., +977-1-XXXXXXX')}
                  className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500"
                  disabled={creating}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('company.email', 'Email (optional)')}
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('company.emailPlaceholder', 'e.g., info@example.com')}
                  className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500"
                  disabled={creating}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('company.address', 'Address (optional)')}
                </label>
                <textarea
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={t('company.addressPlaceholder', 'Physical address')}
                  rows={2}
                  className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500"
                  disabled={creating}
                />
              </div>
            </>
          )}

          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="active"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-crimson-600 focus:ring-crimson-500"
            />
            <label htmlFor="active" className="text-sm text-slate-700 dark:text-slate-300">
              {t('company.active', 'Active')}
            </label>
          </div>
          </div>

          {/* Footer */}
          <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={creating}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
          >
            {t('common.cancel', 'Cancel')}
          </button>
          <button
            type="submit"
            disabled={creating}
            className="px-4 py-2 rounded-lg bg-crimson-600 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
          >
            {creating ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                {t('common.saving', 'Saving…')}
              </>
            ) : (
              t(mode === 'edit' ? 'common.save' : 'common.create', mode === 'edit' ? 'Save' : 'Create')
            )}
          </button>
          </div>
        </form>
      </div>
    </div>
  )

  return createPortal(modalContent, document.body)
}

/** Transform tenant doc to Company type (duplicate from service for modal independence) */
function transformTenant(doc: any): Company {
  const parentId = doc.parent
    ? typeof doc.parent === 'object'
      ? String(doc.parent.id)
      : String(doc.parent)
    : doc.parentId
      ? String(doc.parentId)
      : null

  return {
    id: String(doc.id),
    code: doc.code || '',
    name: doc.name || doc.slug || '',
    type: (doc.type || 'illaka') as 'central' | 'illaka',
    active: doc.active ?? true,
    slug: doc.slug,
    pan: doc.pan || '',
    parentId,
    parent: doc.parent || null,
    contactInfo: doc.contactInfo || null,
    location: doc.location || null,
    description: doc.description || '',
    coverImage: doc.coverImage?.url || '',
    enabled: doc.enabled ?? true,
    allowPublicRead: doc.allowPublicRead ?? false,
    domain: doc.domain || '',
    gallery: doc.gallery || [],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}