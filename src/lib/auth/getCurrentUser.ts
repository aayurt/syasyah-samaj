import { getPayload } from 'payload'
import config from '@payload-config'
import { headers } from 'next/headers'
import type { PayloadWithAuth } from '@delmaredigital/payload-better-auth'

/**
 * Currently signed-in billing user, or null when there is no valid session.
 *
 * This must resolve through the Payload-mounted Better Auth instance
 * (`payload.betterAuth`), which is the one wired up with the Payload database
 * adapter and the configured secret. Building a second bare
 * `betterAuth(betterAuthOptions)` here creates an instance with no adapter, so
 * `getSession()` can never find the session cookie — every caller saw 401
 * "Authentication required" even while the browser had a perfectly good
 * session (`/api/auth/get-session` returned 200).
 */
export const getCurrentUser = async () => {
  try {
    const payload = (await getPayload({ config })) as PayloadWithAuth
    if (!payload?.betterAuth) {
      console.error('[auth] betterAuth not initialized on payload')
      return null
    }
    const session = await payload.betterAuth.api.getSession({ headers: await headers() })
    return session?.user ?? null
  } catch (err) {
    // A malformed/expired cookie must read as "not signed in", not a 500.
    console.error('[auth] Failed to read session:', err)
    return null
  }
}
