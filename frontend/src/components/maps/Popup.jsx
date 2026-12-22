/**
 * Popup - a MapLibre popup with React content (render inside a map).
 *
 * Props: position `[lat, lng]`, onClose() (closed with its × button, Escape or a click on the map), offset (px,
 * number or `[x, y]`), maxWidth (CSS, default 280px), closeButton (default true), className, children.
 * Mount it to open, unmount to close. Focus is not moved into it (the map keeps the keyboard), but its links and
 * buttons are reachable with Tab, and Escape closes it.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isValidLatLng, maplibregl } from './engine'
import { useMapContext } from './mapContext'

export function Popup({ position, onClose, offset = 14, maxWidth = '280px', closeButton = true, closeOnClick = true, className, children }) {
  const { map } = useMapContext()
  const [element] = useState(() => document.createElement('div'))
  const popupRef = useRef(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  const lat = Number(position?.[0])
  const lng = Number(position?.[1])

  useEffect(() => {
    if (!map) return undefined
    const popup = new maplibregl.Popup({ offset, maxWidth, closeButton, closeOnClick, className: ['civic-map-popup', className].filter(Boolean).join(' '), focusAfterOpen: false })
    popup.setDOMContent(element)
    let removedByUs = false
    popup.on('close', () => {
      if (!removedByUs) closeRef.current?.()
    })
    popupRef.current = popup
    const escape = (event) => {
      if (event.key === 'Escape' && popup.isOpen()) {
        event.stopPropagation()
        popup.remove()
      }
    }
    map.getContainer().addEventListener('keydown', escape)
    element.addEventListener('keydown', escape)
    return () => {
      removedByUs = true
      map.getContainer().removeEventListener('keydown', escape)
      element.removeEventListener('keydown', escape)
      popup.remove()
      popupRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, element, closeButton, closeOnClick, className])

  useEffect(() => {
    const popup = popupRef.current
    if (!popup || !isValidLatLng(lat, lng)) return
    popup.setLngLat([lng, lat])
    if (!popup.isOpen()) popup.addTo(map)
  }, [map, lat, lng])

  return createPortal(children, element)
}

export default Popup
