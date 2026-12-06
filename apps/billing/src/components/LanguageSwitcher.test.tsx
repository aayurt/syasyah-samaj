/**
 * LanguageSwitcher component tests.
 * English ⇄ नेपाली toggle, aria state and persistence hook wiring.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import LanguageSwitcher from './LanguageSwitcher'
import { LangContext } from '../lib/i18n'

function renderWith(lang: 'en' | 'ne', setLang = vi.fn()) {
  return {
    setLang,
    ...render(
      <LangContext.Provider value={{ lang, setLang }}>
        <LanguageSwitcher />
      </LangContext.Provider>,
    ),
  }
}

describe('LanguageSwitcher', () => {
  it('renders both language options with the active one pressed', () => {
    renderWith('en')
    const english = screen.getByRole('button', { name: 'English' })
    const nepali = screen.getByRole('button', { name: 'नेपाली' })
    expect(english).toHaveAttribute('aria-pressed', 'true')
    expect(nepali).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('group')).toHaveAttribute('aria-label', 'Language')
  })

  it('marks नेपाली as pressed when the interface is Nepali', () => {
    renderWith('ne')
    expect(screen.getByRole('button', { name: 'नेपाली' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('requests a language change when a button is clicked', () => {
    const { setLang } = renderWith('en')
    fireEvent.click(screen.getByRole('button', { name: 'नेपाली' }))
    expect(setLang).toHaveBeenCalledWith('ne')
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(setLang).toHaveBeenCalledWith('en')
    expect(setLang).toHaveBeenCalledTimes(2)
  })
})
