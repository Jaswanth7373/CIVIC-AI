/** Interface language picker (English / हिन्दी / తెలుగు) for the dashboard top bar and the public header. */
import { Languages } from 'lucide-react'
import { useI18n } from '@/hooks/useI18n'
import { cn } from '@/utils/cn'

export function LanguageSwitcher({ className }) {
  const { language, setLanguage, languages, t } = useI18n()
  if (!languages.length) return null
  return (
    <label className={cn('inline-flex items-center gap-1.5 text-sm text-ink-2', className)}>
      <Languages aria-hidden className="size-4" />
      <span className="sr-only">{t('Language')}</span>
      <select
        value={language}
        onChange={(event) => setLanguage(event.target.value)}
        className="h-10 rounded-full border border-line-strong bg-surface px-3 text-sm text-ink [font-family:system-ui,sans-serif] hover:border-field pointer-coarse:h-11"
      >
        {/* System font on the select: Chrome sizes it by measuring every option in the select's font, and in the
            app's Noto stack the own-script names (हिन्दी, తెలుగు) made every page download the Devanagari and
            Telugu web fonts (~224 KB) just for this control. Every supported OS ships both scripts; the interface
            itself still uses Noto once Hindi or Telugu is chosen. */}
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
