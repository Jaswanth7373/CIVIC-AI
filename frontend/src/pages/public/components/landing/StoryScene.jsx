/**
 * StoryScene - the pinned 3D panel of the "How CivicAI Works" scroll story (decorative, aria-hidden: the steps
 * beside it say everything in text).
 *
 * - One `StreetScene` in its `story` stage follows the reader: the chapter being read and the progress through
 *   it make one story position (0..1) - report -> analyse -> prioritise -> route -> verify. As the reader scrolls,
 *   the citizen's pin drops on the pothole, the survey scan sweeps the street, the issues take their priority
 *   colours and columns, beams rise to their departments, and the street is fixed. The camera flies along its
 *   path; scene and camera are eased, so a fast scroll never jerks the view. The story position is a MotionValue,
 *   read inside the render loop: scrolling never re-renders React.
 * - The pre-rendered still of the chapter being read (`StreetPoster`) shows while the 3D is on its way, and for
 *   good on low-tier devices, without hardware WebGL, in low-power mode and with reduced motion. A chapter change
 *   dissolves the new still in over the old one (never an empty panel); chapters the reader scrolls straight past
 *   are never drawn.
 * - The 3D mounts only once the panel is near the window and the reader has paused scrolling (creating a WebGL
 *   context mid-scroll would cost a frame). Every shader is compiled before the first frame (StreetScene), so no
 *   chapter change stalls.
 * - Observable state (tests and probes): `data-stage` on the panel is the chapter's stage, `data-still` on the still.
 * - HUD: a pill names the chapter; a rail along the bottom fills as the story advances.
 *
 * Props: chapter (index into STORY_CHAPTERS), progress (MotionValue 0..1 within the chapter), chapterProgress
 * (MotionValue[] - one per chapter, for the rail), className, hud (default true; false hides the chapter pill,
 * for a host that names the stage itself), rail (default true; false hides the progress rail), position (optional
 * MotionValue 0..1 of the whole story: overrides chapter + progress for the camera, for a host that drives the story
 * from one scroll value), framing (StreetScene framing, default 'center'), sizes (the still's `sizes`).
 * (`categories` is accepted for the old call sites and not used.)
 */
import { AnimatePresence, m as motion, useMotionValue } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { EASE } from '@/components/motion/tokens'
import { SceneCanvas, StreetPoster, StreetScene } from '@/components/three'
import { cn } from '@/utils/cn'
import { StillFrame } from './HeroScene'
import { STORY_CHAPTERS } from './storyChapters'
import { useReleaseScenes } from './useReleaseScenes'

/** How long the page must be still before the 3D is built, and how close (px) the panel must be. */
const IDLE_MS = 320
const NEAR_MARGIN = '160px 0px'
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
        <StreetPoster shot={plate.stage} sizes={sizes} />
      </StillFrame>
    </motion.div>
  ))
}

/**
 * True (and then for good) once `ref`'s element is within NEAR_MARGIN of the window and no scroll event has
 * arrived for IDLE_MS. One passive scroll listener and one IntersectionObserver, removed as soon as it fires.
 */
function useNearAndIdle(ref) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (ready || !node) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setReady(true)
      return undefined
    }
    let near = false
    let timer = 0
    const arm = () => {
      window.clearTimeout(timer)
      if (near) timer = window.setTimeout(() => setReady(true), IDLE_MS)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        near = entries.some((entry) => entry.isIntersecting)
        arm()
      },
      { rootMargin: NEAR_MARGIN },
    )
    observer.observe(node)
    window.addEventListener('scroll', arm, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', arm)
      window.clearTimeout(timer)
    }
  }, [ref, ready])
  return ready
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

/** The whole story's position (0..1) from the chapter index and the progress within it, as a MotionValue. */
function useStoryPosition(index, progress) {
  const position = useMotionValue(index / STORY_CHAPTERS.length)
  useEffect(() => {
    const read = () => (progress && typeof progress.get === 'function' ? Number(progress.get()) || 0 : 0)
    const update = () => position.set((index + Math.min(1, Math.max(0, read()))) / STORY_CHAPTERS.length)
    update()
    if (!progress || typeof progress.on !== 'function') return undefined
    return progress.on('change', update)
  }, [index, progress, position])
  return position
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
  progress,
  chapterProgress,
  className,
  hud = true,
  rail: showRail = true,
  position: storyPosition = null,
  framing = 'center',
  sizes = '(min-width: 1024px) 55vw, 100vw',
}) {
  const reduced = usePrefersReducedMotion()
  const index = Number.isInteger(chapter) && STORY_CHAPTERS[chapter] ? chapter : 0
  const current = STORY_CHAPTERS[index]
  const rail = Array.isArray(chapterProgress) ? chapterProgress : []
  const frameRef = useRef(null)
  const mount3D = useNearAndIdle(frameRef)
  // Leaving the page: the 3D layer is cut out of the removed page, so a lingering renderer cannot hold it.
  useReleaseScenes(frameRef)
  const chapterPosition = useStoryPosition(index, progress)
  const position = storyPosition ?? chapterPosition
  const stillStage = useSettledValue(current.stage, reduced ? 0 : STILL_SETTLE_MS)
  const still = <StoryStill stage={stillStage} reduced={reduced} sizes={sizes} />

  return (
    <div ref={frameRef} aria-hidden data-stage={current.stage} className={cn('relative isolate h-full overflow-hidden bg-sunken', className)}>
      {mount3D ? (
        <SceneCanvas className="absolute inset-0" stillOnReducedMotion fallback={still}>
          <StreetScene stage="story" progress={position} framing={framing} />
        </SceneCanvas>
      ) : (
        <div className="absolute inset-0">{still}</div>
      )}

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
