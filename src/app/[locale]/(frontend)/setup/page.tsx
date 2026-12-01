import React, { Suspense } from 'react'
import { SetupWizardPage } from '@/features/company/pages/SetupWizardPage'
import { Metadata } from 'next'
import { setStaticParamsLocale } from '@/locales/server'

export const metadata: Metadata = {
  title: 'Setup Wizard — Syasyah Samaj',
  description: 'Configure your company and accounting settings',
}

export default async function SetupPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  setStaticParamsLocale(locale)

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950">
      <Suspense fallback={<div className="p-12 text-center text-xs text-stone-500 dark:text-stone-400">Loading setup wizard...</div>}>
        <SetupWizardPage />
      </Suspense>
    </div>
  )
}