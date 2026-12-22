/**
 * useViewportComplaints - complaint pins for the part of the city on screen, kept live.
 *
 *   const { points, categories, status, truncated, fresh, acceptFresh, reload } =
 *     useViewportComplaints(map, { filters, enabled, live })
 *
 * - `filters` are the explorer's URL filters (urlState decodeFilters); they are sent as the API's parameters.
 * - Loads GET /complaints/geo/ (compact rows, up to 20 000) for the visible bounding box, padded by half a screen,
 *   and only again when the view leaves the box already loaded or the filters change - panning around a loaded
 *   area costs nothing. Requests are debounced (350 ms after the map stops) and cancelled when superseded.
 * - The backend scopes the rows to the user (citizen: own complaints, officer: assigned, admin: all).
 * - Live: every complaint event the user may see (WebSocket, polling fallback - hooks/useRealtime) adds its id to
 *   a batch; at most every 2 s the batch is fetched with `?ids=` and merged. Changes to complaints already on the
 *   map apply at once; complaints that are new to this view are held in `fresh` so the map can offer
 *   "3 new in this area" instead of moving pins under the user's finger. `acceptFresh()` shows them.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRealtimeEvents } from '@/hooks/useRealtime'
import { mapService } from '@/services/mapService'
import { isCancelError } from '@/utils/errors'
import { filtersToApi } from '../urlState'

const DEBOUNCE_MS = 350
const LIVE_BATCH_MS = 2000

function paddedBox(map) {
  const bounds = map.getBounds()
  const west = bounds.getWest()
  const east = bounds.getEast()
  const south = bounds.getSouth()
  const north = bounds.getNorth()
  const padX = (east - west) / 2
  const padY = (north - south) / 2
  return [Math.max(-180, west - padX), Math.max(-85, south - padY), Math.min(180, east + padX), Math.min(85, north + padY)]
}

function contains(outer, inner) {
  return outer && inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3]
}

function viewBox(map) {
  const bounds = map.getBounds()
  return [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]
}

export function inBox(point, box) {
  const lat = Number(point.lat ?? point.latitude)
  const lng = Number(point.lng ?? point.longitude)
  return box && lng >= box[0] && lat >= box[1] && lng <= box[2] && lat <= box[3]
}

export function useViewportComplaints(map, { filters = {}, enabled = true, live = true } = {}) {
  const [state, setState] = useState({ points: [], categories: {}, truncated: false, status: 'idle', error: null })
  const [fresh, setFresh] = useState([])
  const loadedBox = useRef(null)
  const controller = useRef(null)
  const filterKey = JSON.stringify(filters ?? {})
  const filtersRef = useRef(filters)
  useEffect(() => {
    filtersRef.current = filters
  })

  const load = useCallback(
    (force = false) => {
      if (!map || !enabled) return
      const view = viewBox(map)
      if (!force && contains(loadedBox.current, view)) return
      const box = paddedBox(map)
      controller.current?.abort()
      const request = new AbortController()
      controller.current = request
      setState((current) => ({ ...current, status: 'loading' }))
      mapService
        .geo({ ...filtersToApi(filtersRef.current), bbox: box.map((value) => value.toFixed(5)).join(',') }, { signal: request.signal })
        .then((result) => {
          loadedBox.current = box
          setFresh([])
          setState({ points: result.points, categories: result.categories, truncated: result.truncated, status: 'done', error: null })
        })
        .catch((error) => {
          if (isCancelError(error)) return
          setState((current) => ({ ...current, status: 'error', error }))
        })
    },
    [map, enabled],
  )

  // Filters changed: everything reloads.
  useEffect(() => {
    loadedBox.current = null
    load(true)
  }, [load, filterKey])

  // The view moved out of the loaded box: load the new area after the map settles.
  useEffect(() => {
    if (!map || !enabled) return undefined
    let timer = 0
    const moved = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => load(false), DEBOUNCE_MS)
    }
    map.on('moveend', moved)
    return () => {
      window.clearTimeout(timer)
      map.off('moveend', moved)
    }
  }, [map, enabled, load])

  useEffect(() => () => controller.current?.abort(), [])

  // Live updates, batched.
  const pendingIds = useRef(new Set())
  const knownIds = useRef(new Set())
  const freshRef = useRef(fresh)
  useEffect(() => {
    knownIds.current = new Set(state.points.map((point) => point.id))
    freshRef.current = fresh
  })
  useRealtimeEvents(
    (event) => {
      if (!live || event.complaint == null) return false
      pendingIds.current.add(event.complaint)
      return true
    },
    (event) => {
      if (event?.topic === 'reset') {
        load(true)
        return
      }
      const ids = [...pendingIds.current].slice(0, 500)
      pendingIds.current.clear()
      if (!ids.length) return
      mapService
        .geo({ ...filtersToApi(filtersRef.current), ids: ids.join(',') })
        .then((result) => {
          const byId = new Map(result.points.map((point) => [point.id, point]))
          const gone = ids.filter((id) => !byId.has(id)) // no longer matches the filters (or the user's scope)
          const added = result.points.filter((point) => !knownIds.current.has(point.id))
          setState((current) => {
            const merged = current.points.filter((point) => !gone.includes(point.id)).map((point) => byId.get(point.id) ?? point)
            return { ...current, points: merged, categories: { ...current.categories, ...result.categories } }
          })
          if (added.length) {
            setFresh((current) => {
              const seen = new Set(current.map((point) => point.id))
              return [...current, ...added.filter((point) => !seen.has(point.id))]
            })
          }
        })
        .catch(() => {})
    },
    { throttleMs: LIVE_BATCH_MS },
  )

  const acceptFresh = useCallback(() => {
    const incoming = freshRef.current
    setFresh([])
    if (!incoming.length) return
    setState((previous) => {
      const ids = new Set(previous.points.map((point) => point.id))
      return { ...previous, points: [...previous.points, ...incoming.filter((point) => !ids.has(point.id))] }
    })
  }, [])

  const reload = useCallback(() => load(true), [load])
  return { ...state, fresh, acceptFresh, reload }
}

export default useViewportComplaints
