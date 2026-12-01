import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Building2, MapPin, Search, X, Plus, Loader2, ArrowLeft } from 'lucide-react'
import { api } from '../lib/api'
import { useOfflineSession } from '../lib/auth'
import { TenantOption } from '../lib/tenant'
import { pushToast } from '../lib/toast'
import { useT } from '../lib/i18n'

interface TenantSelectionModalProps {
  isOpen: boolean
  onClose: () => void
  onSelect: (tenantId: string) => void
}

export default function TenantSelectionModal({ isOpen, onClose, onSelect }: TenantSelectionModalProps) {
  const t = useT()
  const { session } = useOfflineSession()
  const role = (session?.user as any)?.role as string | undefined

  const [tenants, setTenants] = useState<TenantOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [createError, setCreateError] = useState('')
  const [creating, setCreating] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const createNameRef = useRef<HTMLInputElement>(null)
  const createCodeRef = useRef<HTMLInputElement>(null)

  const isCentral = role === 'super-admin' || role === 'admin' || role === 'central-exec' || role === 'central-treasurer' || role === 'central-auditor'

  // Fetch tenants on mount
  useEffect(() => {
    if (!isOpen) return

    const fetchData = async () => {
      setLoading(true)
      setError('')
      try {
        const res = await api<{ docs: any[] }>('/tenants', { query: { limit: 100, depth: 0 } })
        const opts: TenantOption[] = res.docs.map((t) => {
          const parentId = t.parent
            ? typeof t.parent === 'object'
              ? String(t.parent.id)
              : String(t.parent)
            : null
          return {
            id: String(t.id),
            code: t.code || '',
            name: t.name || t.slug || '',
            type: (t.type || 'illaka') as 'central' | 'illaka',
            active: t.active,
            slug: t.slug,
            pan: t.pan || '',
            parent: t.parent || null,
            parentId,
            contactInfo: t.contactInfo || null,
            location: t.location || null,
          }
        })
        setTenants(opts)
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load tenants')
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [isOpen])

  // Focus search input when modal opens (list view)
  useEffect(() => {
    if (isOpen && !showCreateForm && searchInputRef.current) {
      searchInputRef.current.focus()
    }
  }, [isOpen, showCreateForm])

  // Focus name input when create form opens
  useEffect(() => {
    if (showCreateForm && createNameRef.current) {
      createNameRef.current.focus()
    }
  }, [showCreateForm])

  // Reset selection when modal closes
  useEffect(() => {
    if (!isOpen) {
      setSelectedTenantId(null)
      setSearchQuery('')
      setShowCreateForm(false)
      setCreateError('')
    }
  }, [isOpen])

  // Filter tenants by search query
  const filteredTenants = tenants.filter((tn) => {
    if (!searchQuery.trim()) return true
    const q = searchQuery.toLowerCase()
    return (
      tn.name.toLowerCase().includes(q) ||
      tn.code.toLowerCase().includes(q) ||
      tn.slug?.toLowerCase().includes(q) ||
      tn.type.toLowerCase().includes(q)
    )
  })

  const handleSelect = (tenantId: string) => {
    setSelectedTenantId(tenantId)
    setShowCreateForm(false)
  }

  const handleContinue = () => {
    if (selectedTenantId) {
      onSelect(selectedTenantId)
      onClose()
    }
  }

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreateError('')

    const name = createNameRef.current?.value?.trim()
    const code = createCodeRef.current?.value?.trim()

    if (!name) {
      setCreateError(t('tenantSelection.createNameRequired', 'Organization name is required'))
      return
    }

    setCreating(true)
    try {
      const res = await api<{ doc: any }>('/tenants', {
        method: 'POST',
        body: JSON.stringify({
          name,
          code: code || name.toLowerCase().replace(/\s+/g, '-'),
          type: 'illaka',
          active: true,
        }),
      })

      const newTenant: TenantOption = {
        id: String(res.doc.id),
        code: res.doc.code || '',
        name: res.doc.name || res.doc.slug || '',
        type: (res.doc.type || 'illaka') as 'central' | 'illaka',
        active: res.doc.active,
        slug: res.doc.slug,
        pan: res.doc.pan || '',
        parent: res.doc.parent || null,
        parentId: res.doc.parent ? String(res.doc.parent.id) : null,
        contactInfo: res.doc.contactInfo || null,
        location: res.doc.location || null,
      }

      setTenants((prev) => [newTenant, ...prev])
      setSelectedTenantId(newTenant.id)
      setShowCreateForm(false)
      pushToast('success', t('tenantSelection.created', 'Organization created successfully'))
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : t('tenantSelection.createFailed', 'Failed to create organization'))
    } finally {
      setCreating(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (showCreateForm) {
        setShowCreateForm(false)
        setCreateError('')
      } else if (selectedTenantId) {
        onClose()
      }
      // If no selection and not in create form, don't allow closing
    }
    if (e.key === 'Enter' && selectedTenantId && !showCreateForm) handleContinue()
  }

  if (!isOpen) return null

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tenant-selection-title"
      onKeyDown={handleKeyDown}
    >
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-md max-h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-700">
          {showCreateForm ? (
            <button
              onClick={() => { setShowCreateForm(false); setCreateError('') }}
              className="flex items-center gap-1.5 text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
              aria-label={t('common.back', 'Back')}
            >
              <ArrowLeft size={18} />
              <span className="text-sm font-medium">{t('common.back', 'Back')}</span>
            </button>
          ) : (
            <h2 id="tenant-selection-title" className="text-lg font-semibold text-slate-900 dark:text-white">
              {t('tenantSelection.title', 'Select Organization')}
            </h2>
          )}
          {!showCreateForm && selectedTenantId && (
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              aria-label={t('common.close', 'Close')}
            >
              <X size={20} />
            </button>
          )}
        </div>

        {/* Description */}
        <div className="px-6 py-3 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {showCreateForm
              ? t('tenantSelection.createHint', 'Enter the details for the new organization.')
              : isCentral
                ? t('tenantSelection.centralHint', 'Choose the organization you want to work with.')
                : t('tenantSelection.illakaHint', 'Your organization is pre-selected based on your role.')}
          </p>
        </div>

        {/* Create Organization Form */}
        {showCreateForm && (
          <form onSubmit={handleCreateOrg} className="px-6 py-4 border-b border-slate-200 dark:border-slate-700 space-y-4">
            {createError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                {createError}
              </div>
            )}
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                {t('tenantSelection.createNameLabel', 'Organization Name')} <span className="text-red-500">*</span>
              </label>
              <input
                ref={createNameRef}
                type="text"
                placeholder={t('tenantSelection.createNamePlaceholder', 'e.g., Syasya Samaj Illaka')}
                className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 transition-colors"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                {t('tenantSelection.createCodeLabel', 'Code (optional)')}
              </label>
              <input
                ref={createCodeRef}
                type="text"
                placeholder={t('tenantSelection.createCodePlaceholder', 'e.g., SYASYA-ILLAKA')}
                className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 transition-colors"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => { setShowCreateForm(false); setCreateError('') }}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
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
                    {t('common.creating', 'Creating…')}
                  </>
                ) : (
                  t('tenantSelection.createButton', 'Create Organization')
                )}
              </button>
            </div>
          </form>
        )}

        {/* Tenant List View */}
        {!showCreateForm && (
          <>
            {/* Search */}
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-700">
              <label className="relative">
                <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('tenantSelection.searchPlaceholder', 'Search by name, code…')}
                  className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 transition-colors"
                />
              </label>
            </div>

            {/* Error state */}
            {error && (
              <div className="mx-6 mt-4 mb-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {/* Loading state */}
            {loading && (
              <div className="flex-1 flex items-center justify-center text-slate-500">
                {t('tenantSelection.loading', 'Loading organizations…')}
              </div>
            )}

            {/* Tenant list */}
            {!loading && !error && (
              <div className="flex-1 overflow-y-auto px-6 pb-6">
                {filteredTenants.length === 0 ? (
                  <div className="text-center py-12 text-slate-500">
                    {searchQuery
                      ? t('tenantSelection.noResults', 'No organizations match your search.')
                      : t('tenantSelection.noTenants', 'No organizations found.')}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredTenants.map((tenant) => (
                      <button
                        key={tenant.id}
                        onClick={() => handleSelect(tenant.id)}
                        className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg text-left transition-colors border ${
                          selectedTenantId === tenant.id
                            ? 'bg-crimson-50 dark:bg-crimson-900/30 border-crimson-200 dark:border-crimson-800'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/50'
                        }`}
                      >
                        <div className="flex-shrink-0 w-10 h-10 rounded-lg flex items-center justify-center bg-slate-100 dark:bg-slate-800">
                          {tenant.type === 'central' ? (
                            <Building2 size={20} className="text-slate-600 dark:text-slate-400" />
                          ) : (
                            <MapPin size={20} className="text-slate-600 dark:text-slate-400" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-slate-900 dark:text-white truncate">
                              {tenant.name}
                            </span>
                            {tenant.code && (
                              <span className="px-2 py-0.5 text-xs font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 rounded">
                                {tenant.code}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="capitalize">{tenant.type}</span>
                            {tenant.parentId && (
                              <>
                                <span>•</span>
                                <span>{t('tenantSelection.parent', 'Sub-organization')}</span>
                              </>
                            )}
                          </div>
                        </div>
                        {selectedTenantId === tenant.id && (
                          <Check size={22} className="text-crimson-600 dark:text-crimson-400 shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50">
          {showCreateForm ? null : (
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                {isCentral && (
                  <button
                    onClick={() => setShowCreateForm(true)}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                  >
                    <Plus size={18} />
                    <span>{t('tenantSelection.createOrg', 'Create Organization')}</span>
                  </button>
                )}
              </div>
              <div className="flex items-center justify-end gap-3">
                {/* Cancel button only shown when an org is selected */}
                {selectedTenantId && (
                  <button
                    onClick={onClose}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                  >
                    {t('common.cancel', 'Cancel')}
                  </button>
                )}
                <button
                  onClick={handleContinue}
                  disabled={!selectedTenantId}
                  className="px-4 py-2 rounded-lg bg-crimson-600 text-sm font-medium text-white hover:bg-crimson-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {t('tenantSelection.continue', 'Continue')}
                </button>
              </div>
            </div>
          )}
          {selectedTenantId && !showCreateForm && (
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 text-center">
              {t('tenantSelection.selectedHint', 'Press Enter to continue or Escape to cancel')}
            </p>
          )}
        </div>
      </div>
    </div>
  )

  return createPortal(modalContent, document.body)
}