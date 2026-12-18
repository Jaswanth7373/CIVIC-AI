/** Interface language picker (English / हिन्दी / తెలుగు) for the top bar. */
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
        className="rounded-md border border-line bg-surface px-1.5 py-1 text-xs text-ink"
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
