import { useContext } from 'react'
import { I18nContext } from '@/context/contexts'
import { translate } from '@/i18n/messages'

const FALLBACK = {
  language: 'en',
  setLanguage: () => {},
  t: (text, vars) => translate('en', text, vars),
  speechLang: 'en-IN',
  languages: [],
}

export function useI18n() {
  return useContext(I18nContext) ?? FALLBACK
}

export default useI18n
