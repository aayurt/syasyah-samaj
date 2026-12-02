import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  COA_UNIFIED_UI_EVENT,
  COA_UNIFIED_UI_KEY,
  isCoaUnifiedUiEnabled,
  setCoaUnifiedUiEnabled,
} from './coaFlags'

const originalUrl = window.location.href

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
})

afterEach(() => {
  window.history.replaceState({}, '', originalUrl)
  window.localStorage.clear()
})

describe('COA unified UI flag', () => {
  it('defaults to off', () => {
    expect(isCoaUnifiedUiEnabled()).toBe(false)
  })

  it('enables and persists via ?coa=unified', () => {
    window.history.replaceState({}, '', '/accounts?coa=unified')
    expect(isCoaUnifiedUiEnabled()).toBe(true)
    expect(window.localStorage.getItem(COA_UNIFIED_UI_KEY)).toBe('1')
  })

  it('keeps the enabled state on later loads without the query param', () => {
    window.history.replaceState({}, '', '/accounts?coa=1')
    expect(isCoaUnifiedUiEnabled()).toBe(true)
    window.history.replaceState({}, '', '/accounts')
    expect(isCoaUnifiedUiEnabled()).toBe(true)
  })

  it('lets ?coa=legacy force the legacy page', () => {
    setCoaUnifiedUiEnabled(true)
    window.history.replaceState({}, '', '/accounts?coa=legacy')
    expect(isCoaUnifiedUiEnabled()).toBe(false)
    expect(window.localStorage.getItem(COA_UNIFIED_UI_KEY)).toBe('0')
  })

  it('notifies listeners when toggled at runtime', () => {
    const listener = vi.fn()
    window.addEventListener(COA_UNIFIED_UI_EVENT, listener)
    setCoaUnifiedUiEnabled(true)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(isCoaUnifiedUiEnabled()).toBe(true)
    window.removeEventListener(COA_UNIFIED_UI_EVENT, listener)
  })
})
