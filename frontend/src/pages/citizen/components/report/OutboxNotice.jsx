/**
 * Reports saved on this device while offline, waiting to be sent (utils/outbox.js). Shown on the report page.
 */
import { CloudOff, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { useOutbox } from '@/hooks/useOutbox'
import { formatDateTime } from '@/utils/format'

export function OutboxNotice({ className }) {
  const { items, flush, remove } = useOutbox({ autoFlush: false })
  const [sending, setSending] = useState(false)
  if (!items.length) return null
  const send = async () => {
    setSending(true)
    try {
      await flush()
    } finally {
      setSending(false)
    }
  }
  return (
    <Alert
      tone="warning"
      icon={CloudOff}
      title={items.length === 1 ? '1 report is waiting to be sent' : `${items.length} reports are waiting to be sent`}
      className={className}
      action={
        <Button size="sm" leftIcon={RefreshCw} loading={sending} onClick={send}>
          Send now
        </Button>
      }
    >
      <p>They were saved on this device while you were offline and are sent automatically when you are back online.</p>
      <ul className="mt-2 space-y-1">
        {items.map((item) => (
          <li key={item.id} className="flex items-center justify-between gap-2 text-xs">
            <span className="min-w-0 truncate">
              {item.label || 'Report'} · saved {formatDateTime(new Date(item.createdAt))}
              {item.needsAttention ? ` · needs your attention: ${item.lastError}` : ''}
            </span>
            {item.needsAttention ? (
              <Button size="sm" variant="ghost" leftIcon={Trash2} onClick={() => remove(item.id)}>
                Discard
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Alert>
  )
}

export default OutboxNotice
