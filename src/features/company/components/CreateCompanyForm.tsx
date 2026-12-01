/**
 * Create Company Form Component
 *
 * Form for creating parent and child companies.
 * Uses the existing Payload CMS Tenants collection structure.
 */

'use client'

import React, { useState, useCallback } from 'react'
import { Building2, Building, Loader2, AlertCircle, CheckCircle } from 'lucide-react'
import { cn } from '@/utilities/ui'
import { createCompany } from '../services/companyService'
import type { CompanyType, CreateCompanyRequest } from '../types/company.types'

export interface CreateCompanyFormProps {
  /** Type of company to create */
  type: CompanyType
  /** Parent company ID (required for child companies) */
  parentId?: string
  /** Callback when company is created successfully */
  onSuccess?: (company: any) => void
  /** Callback when form is cancelled */
  onCancel?: () => void
  /** Initial form values */
  initialValues?: Partial<CreateCompanyRequest>
  /** Whether the form is in a modal/dialog */
  isModal?: boolean
}

export function CreateCompanyForm({
  type,
  parentId,
  onSuccess,
  onCancel,
  initialValues = {},
  isModal = false,
}: CreateCompanyFormProps) {
  const isParent = type === 'central'
  const [formData, setFormData] = useState<CreateCompanyRequest>({
    name: '',
    code: '',
    type,
    parent: parentId,
    slug: '',
    contactInfo: {},
    location: {},
    pan: '',
    description: '',
    ...initialValues,
  })
  const [errors, setErrors] = useState<Partial<CreateCompanyRequest>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [touched, setTouched] = useState<Partial<Record<keyof CreateCompanyRequest, boolean>>>({})

  // Generate slug from name
  const generateSlug = useCallback((name: string): string => {
    return name
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
  }, [])

  // Validate form
  const validate = useCallback((): boolean => {
    const newErrors: Partial<CreateCompanyRequest> = {}

    if (!formData.name.trim()) {
      newErrors.name = 'Company name is required'
    }

    if (!formData.slug.trim()) {
      newErrors.slug = 'Slug is required'
    } else if (!/^[a-z0-9-]+$/.test(formData.slug)) {
      newErrors.slug = 'Slug can only contain lowercase letters, numbers, and hyphens'
    }

    if (!isParent && !parentId) {
      newErrors.parent = 'Parent company is required for child companies'
    }

    if (formData.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(formData.pan.toUpperCase())) {
      newErrors.pan = 'Invalid PAN format (e.g., ABCDE1234F)'
    }

    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }, [formData, isParent, parentId])

  // Handle input change
  const handleChange = useCallback((field: keyof CreateCompanyRequest, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }))
    // Clear error when user types
    if (errors[field]) {
      setErrors(prev => ({ ...prev, [field]: undefined }))
    }
    // Auto-generate slug from name
    if (field === 'name' && !touched.slug) {
      setFormData(prev => ({ ...prev, slug: generateSlug(value) }))
    }
  }, [errors, generateSlug, touched.slug])

  // Handle blur (mark as touched)
  const handleBlur = useCallback((field: keyof CreateCompanyRequest) => {
    setTouched(prev => ({ ...prev, [field]: true }))
  }, [])

  // Handle submit
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!validate()) return

    setIsSubmitting(true)
    setSubmitError(null)

    try {
      const company = await createCompany(formData)
      onSuccess?.(company)
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Failed to create company')
    } finally {
      setIsSubmitting(false)
    }
  }

  // Handle cancel
  const handleCancel = () => {
    onCancel?.()
  }

  const containerClass = cn(
    'space-y-5',
    isModal ? 'p-6' : 'p-6 sm:p-8',
    'bg-white dark:bg-stone-950 rounded-xl border border-stone-200 dark:border-stone-800'
  )

  return (
    <form onSubmit={handleSubmit} className={containerClass} noValidate>
      {/* Header */}
      {(isModal || !onCancel) && (
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl font-semibold text-stone-900 dark:text-white">
              {isParent ? 'Create Parent Company' : 'Create Child Company'}
            </h2>
            <p className="text-sm text-stone-500 dark:text-stone-400 mt-1">
              {isParent
                ? 'Set up a new parent organization with its own accounting records.'
                : 'Add a new branch/illaka under the selected parent company.'}
            </p>
          </div>
          {onCancel && !isModal && (
            <button
              type="button"
              onClick={handleCancel}
              className="p-2 rounded-lg text-stone-400 dark:text-stone-500 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
              aria-label="Close form"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      )}

      {/* Error Message */}
      {submitError && (
        <div className="flex items-center gap-2 p-3 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 rounded-lg" role="alert">
          <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 flex-shrink-0" />
          <p className="text-sm text-red-700 dark:text-red-300">{submitError}</p>
        </div>
      )}

      {/* Company Type Badge */}
      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium">
        {isParent ? (
          <>
            <Building2 className="w-3.5 h-3.5" />
            <span className="bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300 px-2 py-0.5 rounded">Parent Company</span>
          </>
        ) : (
          <>
            <Building className="w-3.5 h-3.5" />
            <span className="bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 px-2 py-0.5 rounded">Child Company (Illaka)</span>
          </>
        )}
      </div>

      {/* Basic Information */}
      <fieldset className="space-y-4">
        <legend className="font-medium text-sm text-stone-900 dark:text-white">Basic Information</legend>

        {/* Name */}
        <div>
          <label htmlFor="name" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
            Company Name <span className="text-red-500">*</span>
          </label>
          <input
            id="name"
            type="text"
            value={formData.name}
            onChange={e => handleChange('name', e.target.value)}
            onBlur={() => handleBlur('name')}
            placeholder="Enter company name"
            className={cn(
              'w-full px-3 py-2.5',
              'bg-white dark:bg-stone-950',
              'border rounded-lg',
              'text-sm text-stone-900 dark:text-white',
              'placeholder:text-stone-400 dark:placeholder:text-stone-500',
              'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
              'transition-colors min-h-[44px]',
              errors.name && touched.name
                ? 'border-red-500 focus:border-red-500 focus:ring-red-500'
                : 'border-stone-200 dark:border-stone-800 focus:border-stone-900 dark:focus:border-stone-100'
            )}
            aria-invalid={errors.name && touched.name ? 'true' : 'false'}
            aria-describedby={errors.name && touched.name ? 'name-error' : undefined}
            disabled={isSubmitting}
            autoComplete="organization"
            autoFocus
          />
          {errors.name && touched.name && (
            <p id="name-error" className="mt-1.5 text-sm text-red-600 dark:text-red-400 flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5" />
              {errors.name}
            </p>
          )}
        </div>

        {/* Code */}
        <div>
          <label htmlFor="code" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
            Company Code
          </label>
          <input
            id="code"
            type="text"
            value={formData.code}
            onChange={e => handleChange('code', e.target.value.toUpperCase())}
            onBlur={() => handleBlur('code')}
            placeholder="e.g., SYS, ILK01"
            maxLength={10}
            className={cn(
              'w-full px-3 py-2.5',
              'bg-white dark:bg-stone-950',
              'border rounded-lg',
              'text-sm font-mono text-stone-900 dark:text-white uppercase',
              'placeholder:text-stone-400 dark:placeholder:text-stone-500',
              'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
              'transition-colors min-h-[44px]',
              'border-stone-200 dark:border-stone-800 focus:border-stone-900 dark:focus:border-stone-100'
            )}
            disabled={isSubmitting}
          />
          <p className="mt-1.5 text-[11px] text-stone-500 dark:text-stone-400">
            Optional short code for quick identification (max 10 characters)
          </p>
        </div>

        {/* Slug */}
        <div>
          <label htmlFor="slug" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
            Slug <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 dark:text-stone-500 text-sm font-mono">
              /{parentId ? 'company/' : ''}
            </span>
            <input
              id="slug"
              type="text"
              value={formData.slug}
              onChange={e => handleChange('slug', e.target.value.toLowerCase())}
              onBlur={() => handleBlur('slug')}
              placeholder="auto-generated-from-name"
              className={cn(
                'w-full pl-10 pr-3 py-2.5',
                'bg-white dark:bg-stone-950',
                'border rounded-lg',
                'text-sm font-mono text-stone-900 dark:text-white lowercase',
                'placeholder:text-stone-400 dark:placeholder:text-stone-500',
                'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
                'transition-colors min-h-[44px]',
                errors.slug && touched.slug
                  ? 'border-red-500 focus:border-red-500 focus:ring-red-500'
                  : 'border-stone-200 dark:border-stone-800 focus:border-stone-900 dark:focus:border-stone-100'
              )}
              aria-invalid={errors.slug && touched.slug ? 'true' : 'false'}
              aria-describedby={errors.slug && touched.slug ? 'slug-error' : undefined}
              disabled={isSubmitting}
            />
          </div>
          {errors.slug && touched.slug && (
            <p id="slug-error" className="mt-1.5 text-sm text-red-600 dark:text-red-400 flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5" />
              {errors.slug}
            </p>
          )}
          <p className="mt-1.5 text-[11px] text-stone-500 dark:text-stone-400">
            URL-friendly identifier. Auto-generated from name.
          </p>
        </div>

        {/* PAN */}
        <div>
          <label htmlFor="pan" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
            PAN Number
          </label>
          <input
            id="pan"
            type="text"
            value={formData.pan}
            onChange={e => handleChange('pan', e.target.value.toUpperCase())}
            onBlur={() => handleBlur('pan')}
            placeholder="ABCDE1234F"
            maxLength={10}
            className={cn(
              'w-full px-3 py-2.5',
              'bg-white dark:bg-stone-950',
              'border rounded-lg',
              'text-sm font-mono text-stone-900 dark:text-white uppercase',
              'placeholder:text-stone-400 dark:placeholder:text-stone-500',
              'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
              'transition-colors min-h-[44px]',
              errors.pan && touched.pan
                ? 'border-red-500 focus:border-red-500 focus:ring-red-500'
                : 'border-stone-200 dark:border-stone-800 focus:border-stone-900 dark:focus:border-stone-100'
            )}
            disabled={isSubmitting}
          />
          {errors.pan && touched.pan && (
            <p className="mt-1.5 text-sm text-red-600 dark:text-red-400 flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5" />
              {errors.pan}
            </p>
          )}
          <p className="mt-1.5 text-[11px] text-stone-500 dark:text-stone-400">
            Optional. Nepal PAN format (e.g., ABCDE1234F)
          </p>
        </div>

        {/* Description */}
        <div>
          <label htmlFor="description" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
            Description
          </label>
          <textarea
            id="description"
            value={formData.description}
            onChange={e => handleChange('description', e.target.value)}
            onBlur={() => handleBlur('description')}
            placeholder="Brief description of the company"
            rows={3}
            className={cn(
              'w-full px-3 py-2.5',
              'bg-white dark:bg-stone-950',
              'border border-stone-200 dark:border-stone-800 rounded-lg',
              'text-sm text-stone-900 dark:text-white',
              'placeholder:text-stone-400 dark:placeholder:text-stone-500',
              'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
              'transition-colors min-h-[44px] resize-y'
            )}
            disabled={isSubmitting}
          />
        </div>
      </fieldset>

      {/* Contact Information */}
      <fieldset className="space-y-4">
        <legend className="font-medium text-sm text-stone-900 dark:text-white">Contact Information</legend>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="contactPhone" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
              Phone
            </label>
            <input
              id="contactPhone"
              type="tel"
              value={formData.contactInfo?.phone || ''}
              onChange={e => handleChange('contactInfo', { ...formData.contactInfo, phone: e.target.value })}
              placeholder="+977-1-XXXXXXX"
              className={cn(
                'w-full px-3 py-2.5',
                'bg-white dark:bg-stone-950',
                'border border-stone-200 dark:border-stone-800 rounded-lg',
                'text-sm text-stone-900 dark:text-white',
                'placeholder:text-stone-400 dark:placeholder:text-stone-500',
                'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
                'transition-colors min-h-[44px]'
              )}
              disabled={isSubmitting}
            />
          </div>

          <div>
            <label htmlFor="contactEmail" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
              Email
            </label>
            <input
              id="contactEmail"
              type="email"
              value={formData.contactInfo?.email || ''}
              onChange={e => handleChange('contactInfo', { ...formData.contactInfo, email: e.target.value })}
              placeholder="company@example.com"
              className={cn(
                'w-full px-3 py-2.5',
                'bg-white dark:bg-stone-950',
                'border border-stone-200 dark:border-stone-800 rounded-lg',
                'text-sm text-stone-900 dark:text-white',
                'placeholder:text-stone-400 dark:placeholder:text-stone-500',
                'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
                'transition-colors min-h-[44px]'
              )}
              disabled={isSubmitting}
            />
          </div>
        </div>
      </fieldset>

      {/* Location */}
      <fieldset className="space-y-4">
        <legend className="font-medium text-sm text-stone-900 dark:text-white">Location</legend>

        <div>
          <label htmlFor="address" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
            Address
          </label>
          <textarea
            id="address"
            value={formData.location?.address || ''}
            onChange={e => handleChange('location', { ...formData.location, address: e.target.value })}
            placeholder="Full address"
            rows={2}
            className={cn(
              'w-full px-3 py-2.5',
              'bg-white dark:bg-stone-950',
              'border border-stone-200 dark:border-stone-800 rounded-lg',
              'text-sm text-stone-900 dark:text-white',
              'placeholder:text-stone-400 dark:placeholder:text-stone-500',
              'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
              'transition-colors min-h-[44px] resize-y'
            )}
            disabled={isSubmitting}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="latitude" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
              Latitude
            </label>
            <input
              id="latitude"
              type="number"
              step="any"
              value={formData.location?.latitude || ''}
              onChange={e => handleChange('location', { ...formData.location, latitude: parseFloat(e.target.value) || undefined })}
              placeholder="27.7172"
              className={cn(
                'w-full px-3 py-2.5',
                'bg-white dark:bg-stone-950',
                'border border-stone-200 dark:border-stone-800 rounded-lg',
                'text-sm text-stone-900 dark:text-white',
                'placeholder:text-stone-400 dark:placeholder:text-stone-500',
                'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
                'transition-colors min-h-[44px]'
              )}
              disabled={isSubmitting}
            />
          </div>

          <div>
            <label htmlFor="longitude" className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1.5">
              Longitude
            </label>
            <input
              id="longitude"
              type="number"
              step="any"
              value={formData.location?.longitude || ''}
              onChange={e => handleChange('location', { ...formData.location, longitude: parseFloat(e.target.value) || undefined })}
              placeholder="85.3240"
              className={cn(
                'w-full px-3 py-2.5',
                'bg-white dark:bg-stone-950',
                'border border-stone-200 dark:border-stone-800 rounded-lg',
                'text-sm text-stone-900 dark:text-white',
                'placeholder:text-stone-400 dark:placeholder:text-stone-500',
                'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
                'transition-colors min-h-[44px]'
              )}
              disabled={isSubmitting}
            />
          </div>
        </div>

        <p className="text-[11px] text-stone-500 dark:text-stone-400">
          Optional. Used for map integration and location-based features.
        </p>
      </fieldset>

      {/* Parent Company Info (for child companies) */}
      {!isParent && parentId && (
        <div className="p-3 bg-stone-50 dark:bg-stone-900/50 border border-stone-200 dark:border-stone-800 rounded-lg">
          <p className="text-sm font-medium text-stone-700 dark:text-stone-300">Parent Company</p>
          <p className="text-sm text-stone-900 dark:text-white font-mono">{parentId}</p>
        </div>
      )}

      {/* Actions */}
      <div className="flex items-center justify-end gap-3 pt-4 border-t border-stone-200 dark:border-stone-800">
        {onCancel && (
          <button
            type="button"
            onClick={handleCancel}
            disabled={isSubmitting}
            className={cn(
              'px-4 py-2.5',
              'border border-stone-200 dark:border-stone-700',
              'rounded-lg',
              'text-sm font-medium text-stone-700 dark:text-stone-300',
              'hover:bg-stone-50 dark:hover:bg-stone-900/50',
              'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
              'transition-colors min-h-[44px]',
              isSubmitting && 'opacity-50 cursor-not-allowed'
            )}
          >
            Cancel
          </button>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className={cn(
            'px-6 py-2.5',
            'bg-stone-900 hover:bg-black text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-900',
            'rounded-lg',
            'text-sm font-medium',
            'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
            'transition-colors min-h-[44px]',
            isSubmitting && 'opacity-50 cursor-wait'
          )}
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin mr-2" />
              Creating...
            </>
          ) : (
            <>
              <CheckCircle className="w-4 h-4 mr-2" />
              {isParent ? 'Create Parent Company' : 'Create Child Company'}
            </>
          )}
        </button>
      </div>
    </form>
  )
}

/**
 * Modal wrapper for CreateCompanyForm
 */
export function CreateCompanyModal({
  isOpen,
  onClose,
  type,
  parentId,
  onSuccess,
}: {
  isOpen: boolean
  onClose: () => void
  type: CompanyType
  parentId?: string
  onSuccess?: (company: any) => void
}) {
  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 animate-in fade-in-0 duration-200" role="dialog" aria-modal="true" aria-labelledby="create-company-title">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-stone-950 rounded-xl shadow-xl animate-in zoom-in-95 slide-in-from-bottom-2 duration-200">
        <CreateCompanyForm
          type={type}
          parentId={parentId}
          isModal={true}
          onSuccess={(company) => {
            onSuccess?.(company)
            onClose()
          }}
          onCancel={onClose}
        />
      </div>
    </div>
  )
}