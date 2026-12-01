/**
 * Company Search Component
 * 
 * Search input with debounced filtering for company lists.
 */

'use client'

import React, { useState, useCallback, useEffect, useRef } from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '@/utilities/ui'

interface CompanySearchProps {
  value: string
  onChange: (value: string) => void
  onClear?: () => void
  placeholder?: string
  debounceMs?: number
  className?: string
  isLoading?: boolean
}

export function CompanySearch({
  value,
  onChange,
  onClear,
  placeholder = 'Search companies...',
  debounceMs = 300,
  className,
  isLoading,
}: CompanySearchProps) {
  const [localValue, setLocalValue] = useState(value)
  const debounceRef = useRef<NodeJS.Timeout | null>(null)
  const isMountedRef = useRef(true)

  // Sync local value with prop
  useEffect(() => {
    setLocalValue(value)
  }, [value])

  // Cleanup on unmount
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      if (debounceRef.current) {
        clearTimeout(debounceRef.current)
      }
    }
  }, [])

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value
    setLocalValue(newValue)

    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }

    debounceRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        onChange(newValue)
      }
    }, debounceMs)
  }, [onChange, debounceMs])

  const handleClear = useCallback(() => {
    setLocalValue('')
    onChange('')
    onClear?.()
  }, [onChange, onClear])

  return (
    <div className={cn('relative', className)}>
      <div className="relative">
        <Search className={cn(
          'absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 transition-colors',
          isLoading ? 'text-stone-400 dark:text-stone-500 animate-pulse' : 'text-stone-400 dark:text-stone-500'
        )} />
        <input
          type="search"
          value={localValue}
          onChange={handleChange}
          placeholder={placeholder}
          className={cn(
            'w-full pl-10 pr-10 py-2.5 sm:py-3',
            'bg-white dark:bg-stone-950',
            'border border-stone-200 dark:border-stone-800',
            'rounded-lg',
            'text-sm sm:text-base text-stone-900 dark:text-white',
            'placeholder:text-stone-400 dark:placeholder:text-stone-500',
            'focus:outline-none focus:border-stone-900 dark:focus:border-stone-100',
            'focus:ring-1 focus:ring-stone-900 dark:focus:ring-stone-100',
            'transition-colors min-h-[44px]'
          )}
          autoComplete="off"
          aria-label="Search companies"
        />
        {(localValue || isLoading) && (
          <button
            type="button"
            onClick={isLoading ? undefined : handleClear}
            disabled={isLoading}
            className={cn(
              'absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-lg transition-colors',
              'text-stone-400 dark:text-stone-500 hover:text-stone-900 dark:hover:text-white',
              'hover:bg-stone-100 dark:hover:bg-stone-800',
              'focus:outline-none focus:ring-2 focus:ring-stone-900 dark:focus:ring-stone-100',
              isLoading && 'opacity-50 cursor-wait'
            )}
            aria-label={isLoading ? 'Loading...' : 'Clear search'}
          >
            {isLoading ? (
              <svg className="w-4 h-4 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
            ) : (
              <X className="w-4 h-4" />
            )}
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * Server-side search hook for API-based searching
 */
export function useCompanySearch(
  searchFn: (query: string) => Promise<any[]>,
  options: { debounceMs?: number; minQueryLength?: number } = {}
) {
  const { debounceMs = 300, minQueryLength = 1 } = options
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const debounceRef = useRef<NodeJS.Timeout | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  const search = useCallback(async (searchQuery: string) => {
    if (searchQuery.length < minQueryLength) {
      setResults([])
      return
    }

    // Cancel previous request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }
    abortControllerRef.current = new AbortController()

    setIsLoading(true)
    setError(null)

    try {
      const data = await searchFn(searchQuery)
      if (!abortControllerRef.current.signal.aborted) {
        setResults(data)
      }
    } catch (err) {
      if (!abortControllerRef.current.signal.aborted) {
        if (err instanceof Error && err.name !== 'AbortError') {
          setError(err.message)
          setResults([])
        }
      }
    } finally {
      if (!abortControllerRef.current.signal.aborted) {
        setIsLoading(false)
      }
    }
  }, [searchFn, minQueryLength])

  const handleQueryChange = useCallback((newQuery: string) => {
    setQuery(newQuery)

    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }

    debounceRef.current = setTimeout(() => {
      search(newQuery)
    }, debounceMs)
  }, [search, debounceMs])

  const clear = useCallback(() => {
    setQuery('')
    setResults([])
    setError(null)
    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }
  }, [])

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current)
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
      }
    }
  }, [])

  return {
    query,
    results,
    isLoading,
    error,
    onChange: handleQueryChange,
    clear,
  }
}