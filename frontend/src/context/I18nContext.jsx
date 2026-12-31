/**
 * Interface text: `t('English text', {vars})` (i18n/messages.js). The interface is English only; the provider
 * keeps the `t` / `speechLang` contract for the screens that use it, and forgets a language chosen with the
 * old picker so nobody is left on a removed translation.
 */
import { useEffect, useMemo } from 'react'
import { I18nContext } from '@/context/contexts'
import { translate } from '@/i18n/messages'

const OLD_STORAGE_KEY = 'civicai:language'

export function I18nProvider({ children }) {
  useEffect(() => {
    document.documentElement.lang = 'en'
    try {
      window.localStorage.removeItem(OLD_STORAGE_KEY)
    } catch {
      // storage unavailable
    }
  }, [])

  const value = useMemo(() => ({ language: 'en', t: translate, speechLang: 'en-IN' }), [])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export default I18nProvider
