/**
 * Company Switcher Component
 *
 * Compact dropdown/popover for switching companies from the application header.
 * Uses the same company data and selection logic as the full-page selector.
 */

'use client'

import React, { useState, useRef, useEffect, useCallback } from 'react'
import { Building2, Building, ChevronDown, Plus, Loader2, LogOut } from 'lucide-react'
import { cn } from '@/utilities/ui'
import { useCompanyStore, useActiveCompanyId, useActiveCompanyType, useActiveCompany, useParentCompanyId, useAvailableCompanies, useAvailableChildCompanies, useSwitchCompany, useRefreshCompanies } from '../store/companyStore'
import type { Company, ParentCompany, ChildCompany } from '../types/company.types'
import { CompactCompanyHierarchy } from './CompanyHierarchy'

interface CompanySwitcherProps {
  /** Trigger button label when no company selected */
  placeholder?: string
  /** Show user avatar/name alongside company */
  showUser?: boolean
  /** Custom className for the trigger button */
  triggerClassName?: string
  /** Custom className for the dropdown content */
  contentClassName?: string
  /** Callback when company is switched */
  onCompanySwitch?: (companyId: string, type: 'parent' | 'child') => void
  /** Whether to show the "Sign out" option */
  showSignOut?: boolean
  /** Sign out handler */
  onSignOut?: () => void
}

export function CompanySwitcher({
  placeholder = 'Select Company',
  showUser = false,
  triggerClassName,
  contentClassName,
  onCompanySwitch,
  showSignOut = false,
  onSignOut,
}: CompanySwitcherProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const activeCompanyId = useActiveCompanyId()
  const activeCompanyType = useActiveCompanyType()
  const activeCompany = useActiveCompany()
  const parentCompanyId = useParentCompanyId()
  const availableCompanies = useAvailableCompanies()
  const availableChildCompanies = useAvailableChildCompanies()
  const switchCompany = useSwitchCompany()
  const refreshCompanies = useRefreshCompanies()

  // Get display name for active company
  const getCompanyDisplayName = useCallback((company: Company | null): string => {
    if (!company) return placeholder
    const name = typeof company.name === 'string' ? company.name : company.name?.en || company.name?.ne || 'Unnamed'
    return name
  }, [placeholder])

  // Get display name for trigger
  const triggerLabel = activeCompany
    ? getCompanyDisplayName(activeCompany)
    : placeholder

  // Handle company selection
  const handleSelect = async (company: Company, type: 'parent' | 'child') => {
    setIsLoading(true)
    try {
      await switchCompany(company.id, type)
      onCompanySwitch?.(company.id, type)
      setIsOpen(false)
    } catch (error) {
      console.error('Failed to switch company:', error)
    } finally {
      setIsLoading(false)
    }
  }

  // Handle click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node) &&
          triggerRef.current && !triggerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])

  // Handle keyboard navigation
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false)
      }
    }

    if (isOpen) {
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen])

  // Refresh companies when dropdown opens
  useEffect(() => {
    if (isOpen) {
      refreshCompanies()
    }
  }, [isOpen, refreshCompanies])

  return (
    <div className="relative inline-block" ref={dropdownRef}>
      {/* Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        disabled={isLoading}
        className={cn(
          'inline-flex items-center gap-2 px-3 py-2',
          'bg-white dark:bg-stone-950',
          'border border-stone-200 dark:border-stone-800',
          'rounded-lg',
          'text-sm font-medium text-stone-900 dark:text-white',
          'hover:bg-stone-50 dark:hover:bg-stone-900/80',
          'hover:border-stone-300 dark:hover:border-stone-700',
          'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
          'transition-colors',
          'min-h-[40px] min-w-[200px] max-w-[320px]',
          activeCompany ? '' : 'text-stone-500 dark:text-stone-400',
          isLoading && 'opacity-50 cursor-wait',
          triggerClassName
        )}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label="Switch company"
      >
        <div className={cn(
          'w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0',
          activeCompanyType === 'child'
            ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
            : 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100'
        )}>
          {activeCompanyType === 'child' ? (
            <Building className="w-4 h-4" />
          ) : (
            <Building2 className="w-4 h-4" />
          )}
        </div>
        <span className="truncate flex-1 text-left">{triggerLabel}</span>
        <ChevronDown className={cn(
          'w-4 h-4 flex-shrink-0 transition-transform',
          isOpen && 'rotate-180',
          activeCompany ? 'text-stone-500 dark:text-stone-400' : 'text-stone-400 dark:text-stone-500'
        )} />
      </button>

      {/* Dropdown Content */}
      {isOpen && (
        <div
          className={cn(
            'absolute right-0 top-full z-50 mt-2 w-72 sm:w-80',
            'bg-white dark:bg-stone-950',
            'border border-stone-200 dark:border-stone-800',
            'rounded-xl shadow-lg',
            'overflow-hidden',
            'animate-in fade-in-0 zoom-in-95 duration-150',
            contentClassName
          )}
          role="listbox"
          aria-label="Available companies"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
            <h3 className="font-semibold text-sm text-stone-900 dark:text-white">Switch Company</h3>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1 rounded-lg text-stone-400 dark:text-stone-500 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
              aria-label="Close company switcher"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Current Company Info */}
          {activeCompany && (
            <div className="px-4 py-3 border-b border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/50">
              <div className="flex items-center gap-2">
                <div className={cn(
                  'w-6 h-6 rounded flex items-center justify-center',
                  activeCompanyType === 'child'
                    ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                    : 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100'
                )}>
                  {activeCompanyType === 'child' ? <Building className="w-3.5 h-3.5" /> : <Building2 className="w-3.5 h-3.5" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm truncate text-stone-900 dark:text-white">
                    {getCompanyDisplayName(activeCompany)}
                  </p>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    {activeCompanyType === 'parent' ? 'Parent Company' : 'Child Company'}
                    {parentCompanyId && activeCompanyType === 'child' && (
                      <>
                        {' • '}
                        <span className="font-mono">{availableCompanies.find(p => p.id === parentCompanyId)?.code || ''}</span>
                      </>
                    )}
                  </p>
                </div>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 font-medium">
                  Active
                </span>
              </div>
            </div>
          )}

          {/* Company Hierarchy */}
          <div className="p-2 max-h-80 overflow-y-auto">
            <CompactCompanyHierarchy
              parentCompanies={availableCompanies}
              childCompanies={availableChildCompanies}
              selectedId={activeCompanyId}
              selectedType={activeCompanyType}
              onSelect={handleSelect}
              onCreate={() => {
                // Navigate to create company page
                window.location.href = '/select-company/create'
              }}
            />
          </div>

          {/* Footer Actions */}
          <div className="px-3 py-2 border-t border-stone-200 dark:border-stone-800 space-y-1">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false)
                window.location.href = '/select-company'
              }}
              className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Manage Companies</span>
            </button>

            {showSignOut && onSignOut && (
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false)
                  onSignOut()
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/20 rounded-lg transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Simplified company switcher for mobile/header compact spaces
 */
export function CompactCompanySwitcher({
  onCompanySwitch,
}: { onCompanySwitch?: (companyId: string, type: 'parent' | 'child') => void }) {
  const activeCompany = useActiveCompany()
  const activeCompanyType = useActiveCompanyType()
  const activeCompanyId = useActiveCompanyId()
  const availableCompanies = useAvailableCompanies()
  const availableChildCompanies = useAvailableChildCompanies()
  const switchCompany = useSwitchCompany()
  const [isOpen, setIsOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const getCompanyDisplayName = useCallback((company: Company | null): string => {
    if (!company) return 'No Company'
    return typeof company.name === 'string' ? company.name : company.name?.en || company.name?.ne || 'Unnamed'
  }, [])

  const handleSelect = async (company: Company, type: 'parent' | 'child') => {
    try {
      await switchCompany(company.id, type)
      onCompanySwitch?.(company.id, type)
      setIsOpen(false)
    } catch (error) {
      console.error('Failed to switch company:', error)
    }
  }

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node) &&
          triggerRef.current && !triggerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          'p-2 rounded-lg transition-colors',
          'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white',
          'hover:bg-stone-100 dark:hover:bg-stone-800',
          'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100'
        )}
        aria-label="Switch company"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
      >
        <div className={cn(
          'w-8 h-8 rounded-lg flex items-center justify-center',
          activeCompanyType === 'child'
            ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
            : 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100'
        )}>
          {activeCompanyType === 'child' ? <Building className="w-4.5 h-4.5" /> : <Building2 className="w-4.5 h-4.5" />}
        </div>
      </button>

      {isOpen && (
        <div
          className="absolute right-0 top-full z-50 mt-1.5 w-56"
          role="listbox"
        >
          <div className="bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 rounded-xl shadow-lg overflow-hidden animate-in fade-in-0 zoom-in-95 duration-150">
            {activeCompany && (
              <div className="px-3 py-2 border-b border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/50">
                <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400 uppercase tracking-wide">Current</p>
                <div className="flex items-center gap-2 mt-1">
                  <div className={cn(
                    'w-6 h-6 rounded flex items-center justify-center',
                    activeCompanyType === 'child'
                      ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                      : 'bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100'
                  )}>
                    {activeCompanyType === 'child' ? <Building className="w-3.5 h-3.5" /> : <Building2 className="w-3.5 h-3.5" />}
                  </div>
                  <span className="font-medium text-sm truncate text-stone-900 dark:text-white">
                    {getCompanyDisplayName(activeCompany)}
                  </span>
                </div>
              </div>
            )}

            <div className="p-1 max-h-64 overflow-y-auto">
              <CompactCompanyHierarchy
                parentCompanies={availableCompanies}
                childCompanies={availableChildCompanies}
                selectedId={activeCompanyId}
                selectedType={activeCompanyType}
                onSelect={handleSelect}
              />
            </div>

            <div className="px-2 py-1.5 border-t border-stone-200 dark:border-stone-800">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false)
                  window.location.href = '/select-company'
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 text-left text-[12px] text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Manage Companies</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}