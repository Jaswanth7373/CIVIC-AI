/**
 * Small connection badge for the top bar: "Live" (WebSocket open), "Updating" (polling fallback every 5 s) or
 * "Offline". Hidden while signed out.
 */
import { useI18n } from '@/hooks/useI18n'
import { useRealtime } from '@/hooks/useRealtime'
import { cn } from '@/utils/cn'

const LABELS = {
  live: { text: 'Live', title: 'Updates arrive instantly', dot: 'bg-sign-500' },
  polling: { text: 'Updating', title: 'Live connection unavailable: checking for updates every 5 seconds', dot: 'bg-marking-500' },
  offline: { text: 'Offline', title: 'No connection. Updates resume when you are back online.', dot: 'bg-hazard-500' },
}

export function LiveStatus({ className }) {
  const { status } = useRealtime()
  const { t } = useI18n()
  const meta = LABELS[status]
  if (!meta) return null
  return (
    <span
      className={cn('hidden items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-ink-2 sm:inline-flex', className)}
      title={meta.title}
      role="status"
    >
      <span aria-hidden className={cn('size-2 rounded-full', meta.dot, status === 'live' && 'animate-pulse')} />
      {t(meta.text)}
    </span>
  )
}

export default LiveStatus
