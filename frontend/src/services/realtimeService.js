/**
 * Real-time endpoints: the WebSocket URL (`ws/events/`) and the polling fallback (GET /api/events/).
 *
 * The socket lives next to the API: `VITE_WS_URL` when set, otherwise derived from `VITE_API_URL`
 * (`http://host:8000/api` -> `ws://host:8000/ws/events/`).
 */
import api, { API_URL } from './api'

export function eventsSocketUrl(token) {
  const explicit = import.meta.env.VITE_WS_URL
  let base = explicit ? String(explicit) : API_URL.replace(/\/api\/?$/, '')
  if (base.startsWith('/')) base = `${window.location.origin}${base}`
  base = base.replace(/^http/, 'ws').replace(/\/+$/, '')
  const path = explicit ? '' : '/ws/events/'
  return `${base}${path}?token=${encodeURIComponent(token)}`
}

export const realtimeService = {
  /** `{events, last_id, reset, poll_seconds}`; without `after` only the current cursor. */
  async poll(after) {
    const { data } = await api.get('/events/', { params: after == null ? {} : { after } })
    return data
  },
}

export default realtimeService
