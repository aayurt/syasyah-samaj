import type { Metadata } from 'next'

import { cn } from '@/utilities/ui'
import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'

import { InitTheme } from '@/providers/Theme/InitTheme'
import { mergeOpenGraph } from '@/utilities/mergeOpenGraph'

import { getServerSideURL } from '@/utilities/getURL'
import '@/app/[locale]/(frontend)/globals.css'

import { I18nProviderClient } from '@/locales/client'
import { LanguageLoading } from '@/app/[locale]/(frontend)/components/LanguageLoading'

import { locales } from '@/locales/config'
import { setStaticParamsLocale } from '@/locales/server'

import { CompanyProvider } from '@/features/company/context/CompanyProvider'
import { AccountingLayoutContent } from '@/features/company/components/AccountingLayoutContent'

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }))
}

export default async function AccountingLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  setStaticParamsLocale(locale)

  return (
    <html
      className={cn(GeistSans.variable, GeistMono.variable)}
      lang={locale}
      suppressHydrationWarning
    >
      <head>
        <InitTheme />
        <link href="/favicon.ico" rel="icon" sizes="32x32" />
      </head>
      <body className="min-h-screen bg-stone-50 dark:bg-stone-950">
        <I18nProviderClient locale={locale} fallback={<LanguageLoading />}>
          <CompanyProvider autoInit={true}>
            <AccountingLayoutContent>{children}</AccountingLayoutContent>
          </CompanyProvider>
        </I18nProviderClient>
      </body>
    </html>
  )
}

export const metadata: Metadata = {
  metadataBase: new URL(getServerSideURL()),
  openGraph: mergeOpenGraph(),
  twitter: {
    card: 'summary_large_image',
    creator: '@payloadcms',
  },
}