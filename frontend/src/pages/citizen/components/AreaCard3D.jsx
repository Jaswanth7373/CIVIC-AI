/**
 * AreaCard3D - the citizen dashboard's small live 3D card: the street diorama seen from above, with the citizen's
 * open recent complaints as glowing pins coloured by priority (LEVEL_META). The pins rise in a short stagger when
 * the card comes in; a fine pointer (or device tilt where the phone allows it without a prompt) moves the camera a
 * little. Decorative and illustrative - the street is not a map of the citizen's area - so it is aria-hidden, and
 * the caption under it says in text what the pins stand for.
 *
 * On low-tier devices, without hardware WebGL, in low-power mode and with reduced motion it is the pre-rendered
 * still. Never in the way: nothing in it is interactive beyond the parallax.
 *
 * Props: complaints (the dashboard's recent_complaints), className.
 */
import { useMemo } from 'react'
import { SceneCanvas, StreetPoster, StreetScene } from '@/components/three'
import { LEVEL_META } from '@/utils/constants'
import { cn } from '@/utils/cn'

const CLOSED = new Set(['resolved', 'verified', 'closed', 'rejected'])

export function AreaCard3D({ complaints, className }) {
  const open = useMemo(() => (Array.isArray(complaints) ? complaints.filter((c) => c && !CLOSED.has(c.status)) : []), [complaints])
  // A stable pin list while the same complaints are open (a new array every render would rebuild the pins).
  const key = open
    .slice(0, 8)
    .map((c) => `${c.id}~${LEVEL_META[c.priority_level]?.color ?? '#E8892B'}`)
    .join('|')
  const pins = useMemo(
    () =>
      key
        ? key.split('|').map((part) => {
            const [id, color] = part.split('~')
            return { id, color }
          })
        : [],
    [key],
  )
  const caption = open.length
    ? `${open.length === 1 ? '1 open complaint' : `${open.length} open complaints`} on the street, coloured by priority.`
    : 'No open complaints. Your street is clear.'

  return (
    <figure className={cn('overflow-hidden rounded-xl border border-line bg-surface', className)}>
      <div aria-hidden className="relative aspect-[16/10]">
        <SceneCanvas className="absolute inset-0" maxTier="medium" stillOnReducedMotion fallback={<StreetPoster shot="card" sizes="22rem" />}>
          <StreetScene stage="card" pins={pins} interactive framing="center" />
        </SceneCanvas>
      </div>
      <figcaption className="border-t border-line px-4 py-2.5 text-xs text-ink-2">{caption}</figcaption>
    </figure>
  )
}

export default AreaCard3D
