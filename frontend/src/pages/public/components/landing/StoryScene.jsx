/**
 * StoryScene - the pinned photo panel of the "How CivicAI Works" scroll story (decorative, aria-hidden: the steps
 * beside it say everything in text).
 *
 * - Each chapter has its own real street photograph (StreetPhoto: a pothole for "report", an open drain for "the
 *   AI reads it", a fallen tree for "priority", the water tanker for "the right team", a covered manhole for "the
 *   fix is checked"). A chapter change dissolves the new photo in over the old one (never an empty panel);
 *   chapters the reader scrolls straight past are never drawn.
 * - Observable state (tests and probes): `data-stage` on the panel is the chapter's stage, `data-still` on the photo.
 * - HUD: a pill names the chapter; a rail along the bottom fills as the story advances.
 *
 * Props: chapter (index into STORY_CHAPTERS), chapterProgress (MotionValue[] - one per chapter, for the rail),
 * className, hud (default true; false hides the chapter pill, for a host that names the stage itself), rail
 * (default true; false hides the progress rail), sizes (the photo's `sizes`).
 * (`progress`, `position`, `framing` and `categories` are accepted for the old call sites and not used.)
 */
import { AnimatePresence, m as motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { EASE } from '@/components/motion/tokens'
import { StreetPhoto } from '@/components/media/StreetPhoto'
import { cn } from '@/utils/cn'
import { STORY_CHAPTERS } from './storyChapters'

/** Frame with a minimum size: a page can be laid out at a sliver width for a moment (a full-page capture). */
function StillFrame({ children }) {
  return <div className="absolute inset-0 min-h-[120px] min-w-[320px]">{children}</div>
}

/** A chapter must be current this long before the still draws it (a fast scroll skips the chapters in between). */
const STILL_SETTLE_MS = 150
/** A new chapter still dissolves in over the previous one in this long (seconds). */
const STILL_DISSOLVE = 0.45

/**
 * The chapter still, as a stack of plates: a new chapter's still is laid on top and dissolves in while the one
 * underneath stays fully opaque; once it is in, the plates underneath are dropped.
 */
function StoryStill({ stage, reduced, sizes }) {
  const [plates, setPlates] = useState(() => [{ stage, id: 0 }])
  const [shown, setShown] = useState(stage)
  if (stage !== shown) {
    setShown(stage)
    setPlates((current) => {
      const plate = { stage, id: current[current.length - 1].id + 1 }
      return reduced ? [plate] : [...current.slice(-2), plate]
    })
  }
  const top = plates[plates.length - 1]
  const settle = (id) => setPlates((current) => (current[current.length - 1].id === id ? current.slice(-1) : current))

  return plates.map((plate) => (
    <motion.div
      key={plate.id}
      data-still={plate.stage}
      className="absolute inset-0"
      initial={reduced || plate.id === 0 ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reduced ? 0 : STILL_DISSOLVE, ease: EASE.inOut }}
      onAnimationComplete={plate.id === top.id ? () => settle(plate.id) : undefined}
    >
      <StillFrame>
        <StreetPhoto shot={plate.stage} sizes={sizes} />
      </StillFrame>
    </motion.div>
  ))
}

/** `value`, once it has stayed the same for `ms` (the first value at once). */
function useSettledValue(value, ms) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    if (settled === value) return undefined
    const timer = window.setTimeout(() => setSettled(value), ms)
    return () => window.clearTimeout(timer)
  }, [value, settled, ms])
  return settled
}

function RailSegment({ value }) {
  return (
    <span className="story-rail-track relative block h-[3px] flex-1 overflow-hidden rounded-full">
      <motion.span className="story-rail-fill absolute inset-0 block" style={{ scaleX: value }} />
    </span>
  )
}

export function StoryScene({
  chapter,
  chapterProgress,
  className,
  hud = true,
  rail: showRail = true,
  sizes = '(min-width: 1024px) 55vw, 100vw',
}) {
  const reduced = usePrefersReducedMotion()
  const index = Number.isInteger(chapter) && STORY_CHAPTERS[chapter] ? chapter : 0
  const current = STORY_CHAPTERS[index]
  const rail = Array.isArray(chapterProgress) ? chapterProgress : []
  const stillStage = useSettledValue(current.stage, reduced ? 0 : STILL_SETTLE_MS)
  const still = <StoryStill stage={stillStage} reduced={reduced} sizes={sizes} />

  return (
    <div aria-hidden data-stage={current.stage} className={cn('relative isolate h-full overflow-hidden bg-sunken', className)}>
      <div className="absolute inset-0">{still}</div>

      {/* HUD legibility: a soft shade at the bottom of the frame. */}
      <div hidden={!showRail && !hud} className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/35 to-transparent" />

      {hud ? (
        <div className="pointer-events-none absolute left-3 top-3 sm:left-5 sm:top-5">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={current.key}
              className="glass flex max-w-[16rem] items-center gap-2 rounded-full py-1 pl-1 pr-3.5 text-ink ring-1 ring-line sm:max-w-none sm:gap-2.5 sm:py-1.5 sm:pl-1.5 sm:pr-4"
              initial={reduced ? false : { opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6, transition: { duration: 0.15, ease: EASE.exit } }}
              transition={{ duration: 0.3, ease: EASE.enter }}
            >
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary font-display text-[13px] font-semibold leading-none text-white tabular sm:size-7 sm:text-[14px]">
                {index + 1}
              </span>
              <span className="font-display text-xs font-semibold leading-tight sm:text-sm">{current.title}</span>
            </motion.div>
          </AnimatePresence>
        </div>
      ) : null}

      {showRail ? (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-full bg-black/35 px-3 py-2.5 backdrop-blur-sm sm:inset-x-5 sm:bottom-5">
          {rail.map((value, railIndex) => (
            <RailSegment key={STORY_CHAPTERS[railIndex]?.key ?? railIndex} value={value} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export default StoryScene
