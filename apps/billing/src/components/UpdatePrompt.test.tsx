/**
 * UpdatePrompt component tests.
 * Version polling: DEV short-circuit, matching build, new build banner reload.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import UpdatePrompt from './UpdatePrompt'

const env = import.meta.env as unknown as { DEV: boolean }

const originalDev = env.DEV
let fetchMock: ReturnType<typeof vi.fn>

function jsonResponse(body: unknown, ok = true): any {
  return Promise.resolve({ ok, json: () => Promise.resolve(body) })
}

beforeEach(() => {
  env.DEV = false
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  env.DEV = originalDev
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('UpdatePrompt', () => {
  it('does nothing in development mode', () => {
    env.DEV = true
    const { container } = render(<UpdatePrompt />)
    expect(container.innerHTML).toBe('')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('hides when the deployed version matches the bundled one', async () => {
    fetchMock.mockReturnValue(jsonResponse({ version: 'test' }))
    const { container, unmount } = render(<UpdatePrompt />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(container.innerHTML).toBe('')
    unmount()
  })

  it('ignores a non-ok version check', async () => {
    fetchMock.mockReturnValue(jsonResponse({}, false))
    const { container, unmount } = render(<UpdatePrompt />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    unmount()
    expect(container.innerHTML).toBe('')
  })

  it('ignores a rejected version check (offline)', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('offline')))
    const { container, unmount } = render(<UpdatePrompt />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    unmount()
    expect(container.innerHTML).toBe('')
  })

  it('shows the banner when a newer build is deployed', async () => {
    fetchMock.mockReturnValue(jsonResponse({ version: 'newer-build' }))
    render(<UpdatePrompt />)
    expect(await screen.findByText('Update available')).toBeInTheDocument()
  })

  it('asks a waiting service worker to activate and reloads on click', async () => {
    fetchMock.mockReturnValue(jsonResponse({ version: 'newer-build' }))
    const postMessage = vi.fn()
    const getRegistration = vi.fn().mockResolvedValue({ waiting: { postMessage } })
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration },
    })
    const reload = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload },
    })

    render(<UpdatePrompt />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
  })

  it('still reloads when no service worker registration is available', async () => {
    fetchMock.mockReturnValue(jsonResponse({ version: 'newer-build' }))
    const getRegistration = vi.fn().mockRejectedValue(new Error('no sw'))
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration },
    })
    const reload = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload },
    })

    render(<UpdatePrompt />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
  })
})
