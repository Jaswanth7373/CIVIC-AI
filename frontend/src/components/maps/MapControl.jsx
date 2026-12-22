/**
 * MapControl - React content in a corner of the map (legends, toolbars, panels).
 *
 * Props: position 'topleft' | 'topright' | 'bottomleft' | 'bottomright' (default 'topright'), className, children.
 * Rendered inside a map (any BaseMap child). The corners are flex columns that stack controls with a gap, keep
 * clear of the attribution line, and let clicks fall through between controls (the controls themselves catch
 * them), so a control never pans or zooms the map underneath.
 */
import { createPortal } from 'react-dom'
import { cn } from '@/utils/cn'
import { useMapContext } from './mapContext'

export function MapControl({ position = 'topright', className, children }) {
  const { corners } = useMapContext()
  const target = corners[position]
  if (!target) return null
  return createPortal(<div className={cn('pointer-events-auto', className)}>{children}</div>, target)
}

export default MapControl
