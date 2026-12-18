/** Interface language picker (English / हिन्दी / తెలుగు) for the dashboard top bar and the public header. */
import { Languages } from 'lucide-react'
import { useI18n } from '@/hooks/useI18n'
import { cn } from '@/utils/cn'

export function LanguageSwitcher({ className }) {
  const { language, setLanguage, languages, t } = useI18n()
  if (!languages.length) return null
  return (
    <label className={cn('inline-flex items-center gap-1 text-xs text-ink-2', className)}>
      <Languages aria-hidden className="size-4" />
      <span className="sr-only">{t('Language')}</span>
      <select
        value={language}
        onChange={(event) => setLanguage(event.target.value)}
        className="h-8 rounded-full border border-line-strong bg-surface px-2.5 text-xs text-ink hover:border-field pointer-coarse:h-11"
      >
        {languages.map((item) => (
          <option key={item.code} value={item.code} lang={item.code}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export default LanguageSwitcher
