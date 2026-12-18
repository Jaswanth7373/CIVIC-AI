/**
 * The signed-in citizen's offline outbox (utils/outbox.js): stored reports, and automatic sending when the
 * browser comes back online, when the app starts and when the service worker's Background Sync fires.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { complaintService } from '@/services/complaintService'
import { OUTBOX_EVENT, flushOutbox, listOutbox, removeFromOutbox } from '@/utils/outbox'

export function useOutbox({ autoFlush = true, onSent } = {}) {
  const { user, isAuthenticated } = useAuth()
  const userId = isAuthenticated ? (user?.id ?? null) : null
  const [items, setItems] = useState([])
  const onSentRef = useRef(onSent)
  useEffect(() => {
    onSentRef.current = onSent
  })

  const reload = useCallback(async () => {
    if (userId == null) return setItems([])
    try {
      setItems(await listOutbox(userId))
    } catch {
      setItems([])
    }
  }, [userId])

  const flush = useCallback(async () => {
    if (userId == null || navigator.onLine === false) return null
    try {
      const result = await flushOutbox(userId, (formData, id) =>
        complaintService.create(formData, { headers: { 'Idempotency-Key': id } }),
      )
      if (result.sent) onSentRef.current?.(result)
      return result
    } catch {
      return null
    }
  }, [userId])

  useEffect(() => {
    reload()
    const handler = () => reload()
    window.addEventListener(OUTBOX_EVENT, handler)
    return () => window.removeEventListener(OUTBOX_EVENT, handler)
  }, [reload])

  useEffect(() => {
    if (!autoFlush || userId == null) return undefined
    flush()
    const onOnline = () => flush()
    const onMessage = (event) => {
      if (event?.data?.type === 'civicai-sync') flush()
    }
    window.addEventListener('online', onOnline)
    navigator.serviceWorker?.addEventListener?.('message', onMessage)
    return () => {
      window.removeEventListener('online', onOnline)
      navigator.serviceWorker?.removeEventListener?.('message', onMessage)
    }
  }, [autoFlush, userId, flush])

  return { items, flush, remove: removeFromOutbox, reload }
}

export default useOutbox
