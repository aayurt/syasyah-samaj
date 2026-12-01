import { createI18nMiddleware } from 'next-international/middleware'
import { NextRequest, NextResponse } from 'next/server'
import { locales, defaultLocale } from './locales/config'

const I18nMiddleware = createI18nMiddleware({
  locales,
  defaultLocale,
})

const SUBDOMAIN_REGEX =
  /^(?<subdomain>[a-zA-Z0-9-]+)\.(?<domain>afnoevents\.com|localhost:\d+|syasyahsamaj\.com)$/
const MAIN_DOMAINS = ['afnoevents.com', 'syasyahsamaj.com', 'staging.syasyahsamaj.com', 'localhost:3000']

// API routes that are company-scoped. Only /api/sync is enforced today; the
// rest are listed for the follow-up rollout and still rely on Payload access
// control for tenant scoping.
const COMPANY_PROTECTED_API_ROUTES = [
  '/api/sync',
  '/api/tenants',
  '/api/journal-entries',
  '/api/parties',
  '/api/items',
  '/api/gl-accounts',
  '/api/account-groups',
  '/api/stock-movements',
  '/api/fiscal-years',
  '/api/documents',
  '/api/tax-types',
  '/api/members',
  '/api/membership-types',
  '/api/recurring-schedules',
  '/api/expense-claims',
  '/api/opening-balances',
  '/api/doc-sequences',
  '/api/audit-logs',
]

function extractSubdomain(host: string): string | null {
  if (MAIN_DOMAINS.includes(host)) {
    return null
  }

  const match = host.match(SUBDOMAIN_REGEX)
  return match?.groups?.subdomain || null
}

function isCompanyProtectedRoute(pathname: string): boolean {
  return COMPANY_PROTECTED_API_ROUTES.some(route => pathname.startsWith(route))
}

function extractCompanyContextFromHeaders(request: NextRequest): {
  activeCompanyId: string | null
  parentCompanyId: string | null
  activeCompanyType: string | null
} {
  return {
    activeCompanyId: request.headers.get('x-active-company-id'),
    parentCompanyId: request.headers.get('x-parent-company-id'),
    activeCompanyType: request.headers.get('x-active-company-type'),
  }
}

export async function middleware(request: NextRequest) {
  // CORS headers for cross-origin API requests from billing SPA (port 5174)
  if (request.nextUrl.pathname.startsWith('/api/')) {
    const response = NextResponse.next()
    const origin = request.headers.get('origin') || 'http://localhost:5174'
    response.headers.set('Access-Control-Allow-Origin', origin)
    response.headers.set('Access-Control-Allow-Credentials', 'true')
    response.headers.set(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, DELETE, OPTIONS, PATCH'
    )
    response.headers.set(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Cookie, Accept, Origin, Referer, User-Agent, x-active-company-id, x-parent-company-id, x-active-company-type'
    )
    // Handle preflight
    if (request.method === 'OPTIONS') {
      return new NextResponse(null, { status: 204, headers: response.headers })
    }

    // Validate company context for protected routes
    if (isCompanyProtectedRoute(request.nextUrl.pathname)) {
      const { activeCompanyId, parentCompanyId, activeCompanyType } = extractCompanyContextFromHeaders(request)
      
      // For sync endpoint, we need at least activeCompanyId
      if (request.nextUrl.pathname.startsWith('/api/sync')) {
        if (!activeCompanyId) {
          return NextResponse.json(
            { error: 'Active company context required. Please select a company first.' },
            { status: 403, headers: response.headers },
          )
        }
        
        // Attach company context to request headers for downstream handlers
        const requestHeaders = new Headers(request.headers)
        requestHeaders.set('x-verified-active-company-id', activeCompanyId)
        if (parentCompanyId) {
          requestHeaders.set('x-verified-parent-company-id', parentCompanyId)
        }
        if (activeCompanyType) {
          requestHeaders.set('x-verified-active-company-type', activeCompanyType)
        }

        // Keep the CORS headers — this branch returns a new response.
        const syncResponse = NextResponse.next({
          request: { headers: requestHeaders },
        })
        response.headers.forEach((value, key) => syncResponse.headers.set(key, value))
        return syncResponse
      }
    }
    
    return response
  }

  const host = request.headers.get('host') || ''
  const subdomain = extractSubdomain(host)

  if (subdomain) {
    const requestHeaders = new Headers(request.headers)
    requestHeaders.set('x-current-tenant', subdomain)

    const response = NextResponse.next({
      request: { headers: requestHeaders },
    })

    response.cookies.set('current-tenant', subdomain, {
      path: '/',
      maxAge: 60 * 60 * 24,
      httpOnly: false,
    })

    return response
  }

  return I18nMiddleware(request)
}

export const config = {
  // `app` (the billing SPA) is excluded: its routes are client-side and must
  // not be locale-redirected. `/api` routes are included so CORS headers are
  // applied for cross-origin billing SPA → API requests.
  // `/setup` and `/select-company` are included for i18n handling.
  matcher: ['/((?!api|static|auth|.*\\..*|_next|admin|app).*)', '/api/:path*', '/setup/:path*', '/select-company/:path*'],
}