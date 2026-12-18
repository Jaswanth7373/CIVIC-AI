/**
 * Citizens only: keeps the offline report outbox flowing on every page (sends stored reports when the
 * connection returns) and tells the citizen when queued reports have been delivered.
 */
import { useToast } from '@/hooks/useToast'
import { useOutbox } from '@/hooks/useOutbox'

export function OutboxSync() {
  const toast = useToast()
  useOutbox({
    onSent: ({ sent, pending }) =>
      toast.success(
        sent === 1 ? 'Offline report sent' : `${sent} offline reports sent`,
        pending ? `${pending} still waiting.` : 'Everything you reported offline has reached the city.',
      ),
  })
  return null
}

export default OutboxSync
