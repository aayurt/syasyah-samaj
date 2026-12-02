#!/usr/bin/env node
/**
 * Consolidated Trial Balance — Authenticated HTTP Check
 *
 * Signs in via Better Auth, then exercises:
 *   GET /api/journal-entries/consolidated-trial-balance
 *
 * Prerequisites: a seeded tenant/accounting entity for the admin user.
 * Set TENANT_ID env var if the admin user has no default tenant.
 *
 * Usage:
 *   API_BASE=https://sysyah.local ADMIN_EMAIL=... ADMIN_PASSWORD=... node scripts/test/apis/consolidated-tb-http-check.mjs
 */
import { createRequest } from '../helpers/api-client.mjs'

const BASE = process.env.API_BASE || 'https://sysyah.local'
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'aayurtshrestha@gmail.com'
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'SyashaAdmin2026!'

async function main() {
  // 1. Sign in via Better Auth.
  const signIn = await createRequest(BASE, '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Origin': BASE },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  })
  if (!signIn.ok) {
    console.error('Sign-in failed:', signIn.status, await signIn.text())
    process.exit(2)
  }
  const signInBody = await signIn.json()
  const token = signInBody.token
  const cookieHeader = signIn.headers.get('set-cookie') || ''
  console.log('Signed in as', signInBody.user?.email, 'role=', signInBody.user?.role)

  const headers = {
    Cookie: cookieHeader,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  // 2. Unauthenticated check.
  const unauth = await createRequest(BASE, '/api/journal-entries/consolidated-trial-balance')
  console.log('Unauthenticated:', unauth.status, '(expected 401)')

  // 3. Authenticated request.
  const res = await createRequest(BASE, '/api/journal-entries/consolidated-trial-balance', { headers })
  console.log('Authenticated:', res.status)
  const body = await res.text()
  console.log(body.slice(0, 500))

  // 4. Invalid date.
  const bad = await createRequest(BASE, '/api/journal-entries/consolidated-trial-balance?from=not-a-date', { headers })
  console.log('Invalid date:', bad.status)

  process.exit(res.ok ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(2) })
