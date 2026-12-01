import React, { Suspense } from 'react'
import { AccountingLayout } from '@/features/company/components/AccountingLayout'
import { Metadata } from 'next'
import { setStaticParamsLocale } from '@/locales/server'

export const metadata: Metadata = {
  title: 'Syasyah Dhuku — Accounting & Cashier',
  description: 'Daily receipts, payments, journal vouchers & offline cashier counter',
}

export default async function AccountingPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  setStaticParamsLocale(locale)

  return (
    <AccountingLayout>
      <div className="min-h-screen" />
    </AccountingLayout>
  )
}