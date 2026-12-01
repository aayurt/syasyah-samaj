'use client'

import React, { useEffect, useRef, useState } from 'react'
import { cn } from '@/utilities/ui'
import { Loader2 } from 'lucide-react'

/**
 * Billing App Wrapper
 * 
 * This component lazy-loads the billing SPA from apps/billing/dist
 * by injecting the built index.html into an iframe or by mounting the React app.
 * 
 * For now, we use an iframe approach to load the separate SPA build.
 * In the future, this could be replaced with a proper micro-frontend integration.
 */

export function BillingAppWrapper() {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const iframe = iframeRef.current
    if (!iframe) return

    const handleLoad = () => {
      setIsLoading(false)
    }

    const handleError = () => {
      setError('Failed to load billing application')
      setIsLoading(false)
    }

    iframe.addEventListener('load', handleLoad)
    iframe.addEventListener('error', handleError)

    // Load the billing SPA
    iframe.src = '/app/'

    return () => {
      iframe.removeEventListener('load', handleLoad)
      iframe.removeEventListener('error', handleError)
    }
  }, [])

  if (error) {
    return (
      <div className="min-h-screen bg-stone-50 dark:bg-stone-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="text-center p-8 sm:p-12 bg-white dark:bg-stone-950 rounded-2xl border border-stone-200 dark:border-stone-800 shadow-sm">
            <div className="w-16 h-16 mx-auto mb-6 rounded-2xl bg-red-100 dark:bg-red-950/30 flex items-center justify-center">
              <svg className="w-8 h-8 text-red-600 dark:text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <h1 className="text-2xl font-bold text-stone-900 dark:text-white mb-2">Failed to Load</h1>
            <p className="text-stone-600 dark:text-stone-400 mb-8">
              {error}. Please ensure the billing app is built.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 bg-stone-900 hover:bg-black text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-900 font-medium rounded-xl transition-colors min-h-[48px]"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="relative w-full h-screen overflow-hidden">
      <iframe
        ref={iframeRef}
        className={cn(
          'absolute inset-0 w-full h-full border-0 bg-white dark:bg-stone-950',
          isLoading ? 'opacity-0' : 'opacity-100'
        )}
        title="Syasyah Dhuku Accounting Application"
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-top-navigation-by-user-activation"
        style={{ transition: 'opacity 0.3s ease' }}
      />
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-white dark:bg-stone-950 z-10 transition-opacity duration-300">
          <div className="flex flex-col items-center gap-3 p-6 bg-white dark:bg-stone-950 rounded-xl border border-stone-200 dark:border-stone-800 shadow-lg">
            <Loader2 className="w-8 h-8 animate-spin text-stone-900 dark:text-stone-100" />
            <p className="text-stone-700 dark:text-stone-300">Loading accounting application...</p>
          </div>
        </div>
      )}
    </div>
  )
}