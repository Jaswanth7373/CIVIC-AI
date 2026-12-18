/**
 * Live updates for the signed-in user: complaint timeline / analysis events and new notifications.
 *
 * Technique: one WebSocket (`ws/events/?token=<access JWT>`, Django Channels) per tab.
 * - On open the server says `hello`; the client asks to `resume` after the last event id it has seen, so
 *   nothing is lost across reconnects (the server replays up to 200 events, or says `reset`).
 * - Heartbeats: the server pings every 25 s and the client answers; no message for 70 s = dead socket, which is
 *   closed and re-opened. Reconnects back off exponentially (1 s ... 30 s, with jitter).
 * - Close code 4401 (expired token): one authenticated poll lets the API layer refresh the token, then the
 *   socket reconnects.
 * - Fallback: whenever the socket is not open (server without ASGI, proxy that blocks WebSockets, offline),
 *   GET /api/events/?after=<id> is polled every 5 s with the same cursor and scoping.
 * - Events are de-duplicated by key (an event can reach a user through several audiences).
 *
 * Consumers: `useRealtimeEvents(filter, handler)` (hooks/useRealtime.js). `status` is `live` | `polling` |
 * `offline` | `idle`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RealtimeContext } from '@/context/contexts'
import { useAuth } from '@/hooks/useAuth'
import { useNotifications } from '@/hooks/useNotifications'
import { getAccessToken } from '@/services/api'
import { eventsSocketUrl, realtimeService } from '@/services/realtimeService'

const POLL_MS = 5_000
const SILENCE_MS = 70_000
const MAX_BACKOFF_MS = 30_000
const SEEN_LIMIT = 500

export function RealtimeProvider({ children }) {
  const { user, isAuthenticated } = useAuth()
  const { refresh: refreshNotifications } = useNotifications()
  const userId = isAuthenticated ? (user?.id ?? null) : null
  const [status, setStatus] = useState('idle')
  const [lastEventAt, setLastEventAt] = useState(null)

  const listenersRef = useRef(new Set())
  const cursorRef = useRef(null)
  const seenRef = useRef([])
  const refreshRef = useRef(refreshNotifications)

  useEffect(() => {
    refreshRef.current = refreshNotifications
  }, [refreshNotifications])

  const deliver = useCallback((message) => {
    if (message.type === 'reset') {
      listenersRef.current.forEach((listener) => listener({ topic: 'reset' }))
      return
    }
    if (message.id != null && (cursorRef.current == null || message.id > cursorRef.current)) cursorRef.current = message.id
    if (message.key) {
      if (seenRef.current.includes(message.key)) return
      seenRef.current.push(message.key)
      if (seenRef.current.length > SEEN_LIMIT) seenRef.current.splice(0, seenRef.current.length - SEEN_LIMIT)
    }
    setLastEventAt(Date.now())
    if (message.topic === 'notification') refreshRef.current?.()
    listenersRef.current.forEach((listener) => {
      try {
        listener(message)
      } catch (error) {
        console.error('CivicAI realtime listener failed', error)
      }
    })
  }, [])

  useEffect(() => {
    if (userId == null) {
      setStatus('idle')
      return undefined
    }
    let socket = null
    let stopped = false
    let attempt = 0
    let reconnectTimer = null
    let pollTimer = null
    let silenceTimer = null
    cursorRef.current = null
    seenRef.current = []

    const armSilence = () => {
      window.clearTimeout(silenceTimer)
      silenceTimer = window.setTimeout(() => socket?.close(4000, 'silent'), SILENCE_MS)
    }

    const poll = async () => {
      if (stopped || (socket && socket.readyState === WebSocket.OPEN)) return
      try {
        const data = await realtimeService.poll(cursorRef.current)
        if (stopped) return
        if (cursorRef.current == null || data.reset) {
          if (data.reset) deliver({ type: 'reset' })
          cursorRef.current = data.last_id
        } else {
          ;(data.events ?? []).forEach(deliver)
          cursorRef.current = Math.max(cursorRef.current ?? 0, data.last_id ?? 0)
        }
        setStatus(navigator.onLine === false ? 'offline' : 'polling')
      } catch {
        setStatus('offline')
      }
    }

    const startPolling = () => {
      if (pollTimer) return
      poll()
      pollTimer = window.setInterval(poll, POLL_MS)
    }
    const stopPolling = () => {
      window.clearInterval(pollTimer)
      pollTimer = null
    }

    const scheduleReconnect = () => {
      if (stopped) return
      startPolling()
      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt) * (0.75 + Math.random() * 0.5)
      attempt += 1
      reconnectTimer = window.setTimeout(connect, delay)
    }

    function connect() {
      if (stopped) return
      const token = getAccessToken()
      if (!token || typeof WebSocket === 'undefined') {
        startPolling()
        return
      }
      try {
        socket = new WebSocket(eventsSocketUrl(token))
      } catch {
        scheduleReconnect()
        return
      }
      socket.onmessage = (event) => {
        armSilence()
        let message
        try {
          message = JSON.parse(event.data)
        } catch {
          return
        }
        if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong' }))
        else if (message.type === 'hello') {
          attempt = 0
          stopPolling()
          setStatus('live')
          if (cursorRef.current == null) cursorRef.current = message.last_id
          else socket.send(JSON.stringify({ type: 'resume', after: cursorRef.current }))
        } else if (message.type === 'event' || message.type === 'reset') {
          if (message.type === 'reset') cursorRef.current = message.last_id
          deliver(message)
        }
      }
      socket.onclose = async (event) => {
        window.clearTimeout(silenceTimer)
        socket = null
        if (stopped) return
        setStatus(navigator.onLine === false ? 'offline' : 'polling')
        if (event.code === 4401) {
          // Expired access token: an authenticated request lets the API layer refresh it first.
          await poll()
        }
        scheduleReconnect()
      }
      socket.onerror = () => {}
    }

    const onOnline = () => {
      attempt = 0
      window.clearTimeout(reconnectTimer)
      if (!socket) connect()
    }
    window.addEventListener('online', onOnline)
    connect()

    return () => {
      stopped = true
      window.removeEventListener('online', onOnline)
      window.clearTimeout(reconnectTimer)
      window.clearTimeout(silenceTimer)
      stopPolling()
      if (socket) socket.close(1000, 'bye')
    }
  }, [userId, deliver])

  const subscribe = useCallback((listener) => {
    listenersRef.current.add(listener)
    return () => listenersRef.current.delete(listener)
  }, [])

  const value = useMemo(() => ({ status, lastEventAt, subscribe }), [status, lastEventAt, subscribe])
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
}

export default RealtimeProvider
