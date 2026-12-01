import { useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import TenantSelectionModal from '../components/TenantSelectionModal'
import { useTenantSelection } from '../hooks/useTenantSelection'
import { useT } from '../lib/i18n'

export default function TenantSelection() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const { isModalOpen, closeModal, selectedTenantId, isLoading, handleSelect, clearSelection } = useTenantSelection()

  // After selection, redirect to intended route or dashboard
  useEffect(() => {
    if (selectedTenantId && !isLoading) {
      const from = (location.state as any)?.from?.pathname || '/'
      navigate(from, { replace: true })
    }
  }, [selectedTenantId, isLoading, navigate, location])

  // Clear selection on logout-like scenarios
  useEffect(() => {
    if (!isModalOpen && !selectedTenantId && !isLoading) {
      // Modal closed without selection - could redirect to login or stay
    }
  }, [isModalOpen, selectedTenantId, isLoading])

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50 dark:bg-slate-900">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-4 border-crimson-600 border-t-transparent mx-auto mb-4" />
          <p className="text-slate-600 dark:text-slate-400">{t('tenantSelection.loading', 'Loading…')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen bg-slate-50 dark:bg-slate-900">
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-700 p-8">
            <div className="text-center mb-8">
              <div className="w-16 h-16 rounded-2xl bg-crimson-100 dark:bg-crimson-900/30 flex items-center justify-center mx-auto mb-4">
                <svg className="w-8 h-8 text-crimson-600 dark:text-crimson-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-3 0h3m-3 0h3" />
                </svg>
              </div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white mb-2">
                {t('tenantSelection.welcome', 'Welcome to Billing')}
              </h1>
              <p className="text-slate-600 dark:text-slate-400">
                {t('tenantSelection.selectOrgPrompt', 'Please select an organization to continue')}
              </p>
            </div>

            <TenantSelectionModal
              isOpen={true}
              onClose={closeModal}
              onSelect={handleSelect}
            />
          </div>
        </div>
      </div>
    </div>
  )
}