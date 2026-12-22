/**
 * Small connection badge for the top bar: "Live" (WebSocket open), "Updating" (polling fallback every 5 s) or
 * "Offline". Hidden while signed out.
 *
 * A quiet chip as tall as the language picker beside it. The dot sends out one ring each time the status changes
 * (keyed by status, `ops-signal` in styles/admin.css) instead of pulsing forever; still with reduced motion.
 */
import { useI18n } from '@/hooks/useI18n'
import { useRealtime } from '@/hooks/useRealtime'
import { cn } from '@/utils/cn'
import '@/styles/admin.css'

const LABELS = {
  live: { text: 'Live', title: 'Updates arrive instantly', dot: 'text-sign-500' },
  polling: { text: 'Updating', title: 'Live connection unavailable: checking for updates every 5 seconds', dot: 'text-marking-500' },
  offline: { text: 'Offline', title: 'No connection. Updates resume when you are back online.', dot: 'text-hazard-500' },
}

export function LiveStatus({ className }) {
  const { status } = useRealtime()
  const { t } = useI18n()
  const meta = LABELS[status]
  if (!meta) return null
  return (
    <span
      className={cn('hidden h-8 items-center gap-2 rounded-full px-2.5 text-xs font-medium text-ink-2 sm:inline-flex', className)}
      title={meta.title}
      role="status"
    >
      <span key={status} aria-hidden className={cn('ops-signal', meta.dot)} />
      {t(meta.text)}
    </span>
  )
}

export default LiveStatus
