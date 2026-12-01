import React, { Suspense } from 'react'
import { CompanySelectionPage } from '@/features/company/pages/CompanySelectionPage'
import { Metadata } from 'next'
import { setStaticParamsLocale } from '@/locales/server'

export const metadata: Metadata = {
  title: 'Select Company — Syasyah Samaj',
  description: 'Choose your company to access the accounting system',
}

export default async function SelectCompanyPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  setStaticParamsLocale(locale)

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950">
      <Suspense fallback={<div className="p-12 text-center text-xs text-stone-500 dark:text-stone-400">Loading company selection...</div>}>
        <CompanySelectionPage />
      </Suspense>
    </div>
  )
}