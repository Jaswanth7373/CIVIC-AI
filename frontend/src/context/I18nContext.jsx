/**
 * Interface language (English / हिन्दी / తెలుగు): `t('English text', {vars})`, persisted per device, mirrored in
 * `<html lang>` so screen readers and text-to-speech pronounce it correctly. See i18n/messages.js.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { I18nContext } from '@/context/contexts'
import { LANGUAGES, translate } from '@/i18n/messages'

const STORAGE_KEY = 'civicai:language'

function initialLanguage() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (LANGUAGES.some((item) => item.code === saved)) return saved
  } catch {
    // storage unavailable
  }
  const browser = String(navigator.language || 'en').slice(0, 2)
  return LANGUAGES.some((item) => item.code === browser) ? browser : 'en'
}

export function I18nProvider({ children }) {
  const [language, setLanguageState] = useState(initialLanguage)

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  const setLanguage = useCallback((code) => {
    if (!LANGUAGES.some((item) => item.code === code)) return
    setLanguageState(code)
    try {
      window.localStorage.setItem(STORAGE_KEY, code)
    } catch {
      // storage unavailable: the choice lasts for this visit
    }
  }, [])

  const t = useCallback((text, vars) => translate(language, text, vars), [language])
  const speechLang = LANGUAGES.find((item) => item.code === language)?.speech ?? 'en-IN'
  const value = useMemo(() => ({ language, setLanguage, t, speechLang, languages: LANGUAGES }), [language, setLanguage, t, speechLang])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export default I18nProvider
