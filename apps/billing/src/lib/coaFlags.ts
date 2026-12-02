import { useEffect, useState } from 'react'

/**
 * Runtime flag for the unified Chart of Accounts module.
 *
 * Default OFF: production keeps the legacy `/accounts` page until sign-off.
 * Reviewers can opt in without a DB change:
 *   `?coa=unified`  → enable (persisted)
 *   `?coa=legacy`   → disable (persisted)
 * or `localStorage.setItem('coa-unified-ui', '1')`.
 *
 * The flag is intentionally not a BillingSettings field: adding a field would
 * change the settings schema in Phase 3, which the roadmap forbids.
 */
export const COA_UNIFIED_UI_KEY = 'coa-unified-ui'
export const COA_UNIFIED_UI_EVENT = 'coa-unified-ui-changed'

function readStored(): boolean {
  try {
    return window.localStorage.getItem(COA_UNIFIED_UI_KEY) === '1'
  } catch {
    return false
  }
}

function writeStored(enabled: boolean): void {
  try {
    window.localStorage.setItem(COA_UNIFIED_UI_KEY, enabled ? '1' : '0')
  } catch {
    /* storage unavailable (private mode) — flag stays session-local */
  }
}

/** Resolve the flag, honouring a `?coa=` review override on first load. */
export function isCoaUnifiedUiEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const override = new URLSearchParams(window.location.search).get('coa')
    if (override === 'unified' || override === '1') {
      writeStored(true)
      return true
    }
    if (override === 'legacy' || override === '0') {
      writeStored(false)
      return false
    }
  } catch {
    /* no URL access — fall through to storage */
  }
  return readStored()
}

/** Persist the flag and notify mounted consumers (used by review toggles). */
export function setCoaUnifiedUiEnabled(enabled: boolean): void {
  writeStored(enabled)
  try {
    window.dispatchEvent(new CustomEvent(COA_UNIFIED_UI_EVENT, { detail: enabled }))
  } catch {
    /* non-browser */
  }
}

/** Reactive view of the flag for components/route tables. */
export function useCoaUnifiedUi(): boolean {
  const [enabled, setEnabled] = useState<boolean>(() => isCoaUnifiedUiEnabled())

  useEffect(() => {
    const sync = () => setEnabled(isCoaUnifiedUiEnabled())
    const onStorage = (event: StorageEvent) => {
      if (event.key === COA_UNIFIED_UI_KEY) sync()
    }
    window.addEventListener(COA_UNIFIED_UI_EVENT, sync)
    window.addEventListener('storage', onStorage)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener(COA_UNIFIED_UI_EVENT, sync)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('popstate', sync)
    }
  }, [])

  return enabled
}
