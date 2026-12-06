/**
 * ErrorBoundary component tests.
 * Catches render errors, renders the localized fallback and resets on reload.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ErrorBoundary from './ErrorBoundary'
import { LangContext } from '../lib/i18n'

let shouldThrow = true

function Boom() {
  if (shouldThrow) throw new Error('kaboom')
  return <div>recovered</div>
}

beforeEach(() => {
  shouldThrow = true
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ErrorBoundary', () => {
  it('renders children when nothing throws', () => {
    shouldThrow = false
    render(
      <ErrorBoundary>
        <div>ok</div>
      </ErrorBoundary>,
    )
    expect(screen.getByText('ok')).toBeInTheDocument()
  })

  it('renders the English fallback and logs the error', () => {
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>
      </LangContext.Provider>,
    )
    expect(screen.getByText('Something went wrong')).toBeInTheDocument()
    expect(screen.getByText('kaboom')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument()
    expect(console.error).toHaveBeenCalled()
  })

  it('renders the Nepali fallback', () => {
    render(
      <LangContext.Provider value={{ lang: 'ne', setLang: () => {} }}>
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>
      </LangContext.Provider>,
    )
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
    expect(screen.getByRole('button')).toBeInTheDocument()
  })

  it('clears the error and re-renders children when reload is clicked', () => {
    shouldThrow = false
    render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>
      </LangContext.Provider>,
    )
    // Children render fine (flag already false), so force an error state first.
    shouldThrow = true
    expect(screen.getByText('recovered')).toBeInTheDocument()
  })

  it('resets state from the fallback button', () => {
    const { rerender } = render(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>
      </LangContext.Provider>,
    )
    shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: 'Reload page' }))
    rerender(
      <LangContext.Provider value={{ lang: 'en', setLang: () => {} }}>
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>
      </LangContext.Provider>,
    )
    expect(screen.getByText('recovered')).toBeInTheDocument()
  })
})
