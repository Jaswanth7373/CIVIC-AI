/**
 * Real-time hooks (see context/RealtimeContext.jsx).
 *
 *   const { status } = useRealtime()                       // 'live' | 'polling' | 'offline' | 'idle'
 *   useRealtimeEvents((event) => event.complaint === id, () => refetch())
 *
 * `useRealtimeEvents` calls `handler(event)` for every event the filter accepts and for `{topic: 'reset'}`
 * (missed too many events: reload). Bursts are coalesced: the handler runs at most once per `throttleMs`.
 */
import { useContext, useEffect, useRef } from 'react'
import { RealtimeContext } from '@/context/contexts'

const FALLBACK = { status: 'idle', lastEventAt: null, subscribe: () => () => {} }

export function useRealtime() {
  return useContext(RealtimeContext) ?? FALLBACK
}

export function useRealtimeEvents(filter, handler, { throttleMs = 1000 } = {}) {
  const { subscribe } = useRealtime()
  const filterRef = useRef(filter)
  const handlerRef = useRef(handler)
  useEffect(() => {
    filterRef.current = filter
    handlerRef.current = handler
  })
  useEffect(() => {
    let timer = null
    let pending = null
    let last = 0
    const fire = () => {
      timer = null
      last = Date.now()
      const event = pending
      pending = null
      handlerRef.current?.(event)
    }
    const unsubscribe = subscribe((event) => {
      if (event.topic !== 'reset' && filterRef.current && !filterRef.current(event)) return
      pending = event
      if (timer) return
      const wait = Math.max(0, throttleMs - (Date.now() - last))
      timer = window.setTimeout(fire, wait)
    })
    return () => {
      unsubscribe()
      window.clearTimeout(timer)
    }
  }, [subscribe, throttleMs])
}

export default useRealtime
