import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '@/context/I18nContext'
import { useI18n } from '@/hooks/useI18n'
import { LanguageSwitcher } from './LanguageSwitcher'

function Label() {
  const { t } = useI18n()
  return <p>{t('My complaints')}</p>
}

function renderSwitcher() {
  return render(
    <I18nProvider>
      <LanguageSwitcher />
      <Label />
    </I18nProvider>,
  )
}

describe('LanguageSwitcher', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(cleanup)

  it('offers English, Hindi and Telugu in their own scripts', () => {
    renderSwitcher()
    const options = screen.getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['English', 'हिन्दी', 'తెలుగు'])
  })

  it('switches the interface language, <html lang> and the saved choice', () => {
    renderSwitcher()
    expect(screen.getByText('My complaints')).toBeTruthy()
    act(() => {
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'hi' } })
    })
    expect(screen.getByText('मेरी शिकायतें')).toBeTruthy()
    expect(document.documentElement.lang).toBe('hi')
    expect(window.localStorage.getItem('civicai:language')).toBe('hi')

    act(() => {
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'te' } })
    })
    expect(document.documentElement.lang).toBe('te')
    expect(screen.queryByText('मेरी शिकायतें')).toBeNull()
  })

  it('keeps the saved language on the next visit', () => {
    window.localStorage.setItem('civicai:language', 'te')
    renderSwitcher()
    expect(screen.getByRole('combobox').value).toBe('te')
  })
})
