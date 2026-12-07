import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'

const apiMock = vi.fn()
vi.mock('../lib/api', () => ({ api: (...args: unknown[]) => apiMock(...args) }))

import { useConsolidatedStatement } from './useConsolidatedStatement'

describe('useConsolidatedStatement', () => {
  beforeEach(() => {
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: true })
  })

  it('does not call the API while disabled (e.g. balance sheet before a period is known)', async () => {
    const { result } = renderHook(() =>
      useConsolidatedStatement('/journal-entries/consolidated-balance-sheet', {
        fiscalYear: null,
        tenant: 761,
        enabled: false,
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(apiMock).not.toHaveBeenCalled()
    expect(result.current.loading).toBe(true)
    expect(result.current.error).toBe('')
  })

  it('fetches once enabled and forwards the fiscal year', async () => {
    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useConsolidatedStatement('/journal-entries/consolidated-balance-sheet', {
          fiscalYear: 1182,
          tenant: 761,
          enabled,
        }),
      { initialProps: { enabled: false } },
    )
    expect(apiMock).not.toHaveBeenCalled()

    rerender({ enabled: true })
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1))
    expect(apiMock).toHaveBeenCalledWith(
      '/journal-entries/consolidated-balance-sheet',
      expect.objectContaining({ query: expect.objectContaining({ fiscalYear: 1182, tenant: 761 }) }),
    )
  })
})
