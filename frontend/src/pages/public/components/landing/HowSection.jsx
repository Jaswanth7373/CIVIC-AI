/**
 * Beat 2 - "How CivicAI Works": the scroll story in five chapters (storyChapters.js), told by the 3D street.
 *
 * - Pinned (from 768px, without reduced motion): the street fills the window edge to edge and one scroll value
 *   drives it - the citizen's pin drops, the AI scan sweeps, the priority columns rise, the beams reach their
 *   departments and the street is fixed, with one camera shot per chapter. A glass card per chapter cross-fades
 *   on the left, and a numbered rail on the right fills as the story advances.
 * - Not pinned (phones, reduced motion, the pre-rendered first paint): the five chapters are stacked, each with the
 *   still of its moment of the story. Nothing moves; everything reads.
 *
 * Scroll never re-renders React: the pin progress is a MotionValue read by the scene's render loop and by the
 * cards' styles; React only re-renders when the chapter changes.
 *
 * Contract: `#how-civicai-works`, the heading "How CivicAI Works", a "Learn more" link to /how-it-works and an `ol`
 * of five `li`, each labelled by `how-chapter-<key>`.
 */
import { m as motion, useMotionValueEvent, useTransform } from 'framer-motion'
import { useState } from 'react'
import { PinnedScene, usePinProgress, usePinState } from '@/components/motion'
import { StreetPoster } from '@/components/three'
import { Button } from '@/components/ui/Button'
import { cn } from '@/utils/cn'
import { Container } from '../Section'
import { LandingHeading } from './LandingSection'
import { STORY_CHAPTERS } from './storyChapters'
import { StoryScene } from './StoryScene'

const COUNT = STORY_CHAPTERS.length
/** The story's position runs a little behind the pin: a short lead-in and a held ending. */
const LEAD_IN = 0.03
const HOLD_END = 0.06
const toStory = (p) => Math.min(1, Math.max(0, (p - LEAD_IN) / (1 - LEAD_IN - HOLD_END)))
/** Cards cross-fade over this share of the story at each chapter boundary. */
const FADE = 0.025

function chapterWindow(index) {
  const start = index / COUNT
  const end = (index + 1) / COUNT
  // the outgoing card is gone before the next one comes in: two texts never overlap
  const fadeIn = index === 0 ? [-1, -0.5] : [start + 0.004, start + FADE]
  const fadeOut = index === COUNT - 1 ? [2, 2.5] : [end - FADE, end - 0.004]
  return [fadeIn[0], fadeIn[1], fadeOut[0], fadeOut[1]]
}

function ChapterText({ chapter, index, active }) {
  return (
    <>
      <div className="flex items-baseline gap-4">
        <span
          aria-hidden
          className={cn(
            'font-display text-[2.75rem] font-black leading-none tracking-tight tabular',
            active ? 'text-marking-700 dark:text-marking-500' : 'text-ink-3',
          )}
        >
          {String(index + 1).padStart(2, '0')}
        </span>
        <h3 id={`how-chapter-${chapter.key}`} className="display-sm text-ink">
          {chapter.title}
        </h3>
      </div>
      <p className="mt-4 max-w-md text-lg leading-relaxed text-ink-2">{chapter.summary}</p>
    </>
  )
}

/** One chapter card over the pinned street: fades and rises in while its chapter plays. */
function PinnedChapter({ chapter, index, story, active }) {
  const range = chapterWindow(index)
  const opacity = useTransform(story, range, [0, 1, 1, 0])
  const y = useTransform(story, range, [28, 0, 0, -28])
  return (
    <motion.li
      aria-labelledby={`how-chapter-${chapter.key}`}
      style={{ opacity, y }}
      className={cn(
        'story-card glass col-start-1 row-start-1 max-w-[26rem] self-center rounded-3xl p-7 ring-1 ring-line elev-raised lg:p-8',
        !active && 'pointer-events-none',
      )}
    >
      <p className="eyebrow mb-5">
        Step {index + 1} of {COUNT}
      </p>
      <ChapterText chapter={chapter} index={index} active={active} />
    </motion.li>
  )
}

function RailStep({ index, story, active, chapter }) {
  const fill = useTransform(story, [index / COUNT, (index + 1) / COUNT], [0, 1])
  return (
    <li className="flex items-center gap-3">
      <span
        className={cn(
          'w-6 text-right font-display text-sm font-bold tabular transition-colors duration-300',
          active ? 'text-white' : 'text-white/55',
        )}
      >
        {String(index + 1).padStart(2, '0')}
      </span>
      <span className="relative block h-10 w-[3px] overflow-clip rounded-full bg-white/25">
        <motion.span className="absolute inset-0 block origin-top rounded-full bg-marking-500" style={{ scaleY: fill }} />
      </span>
      <span className={cn('hidden text-sm font-semibold transition-opacity duration-300 xl:block', active ? 'text-white opacity-100' : 'text-white/0 opacity-0')}>
        {chapter.title}
      </span>
    </li>
  )
}

function PinnedStory() {
  const progress = usePinProgress()
  const story = useTransform(progress, toStory)
  const [active, setActive] = useState(0)
  useMotionValueEvent(story, 'change', (value) => {
    const next = Math.min(COUNT - 1, Math.max(0, Math.floor(value * COUNT)))
    if (next !== active) setActive(next)
  })

  return (
    <div className="relative h-full">
      <StoryScene
        chapter={active}
        position={story}
        hud={false}
        rail={false}
        framing="0.2 0 1.02"
        sizes="100vw"
        className="absolute inset-0 bg-sunken"
      />
      {/* legibility: a soft shade behind the cards (left) and the rail (right) */}
      <div aria-hidden className="story-shade pointer-events-none absolute inset-0" />

      <Container className="relative grid h-full items-center">
        <ol className="grid">
          {STORY_CHAPTERS.map((chapter, index) => (
            <PinnedChapter key={chapter.key} chapter={chapter} index={index} story={story} active={index === active} />
          ))}
        </ol>
      </Container>

      <ol aria-hidden className="absolute right-[clamp(1rem,3vw,3rem)] top-1/2 flex -translate-y-1/2 flex-col gap-2">
        {STORY_CHAPTERS.map((chapter, index) => (
          <RailStep key={chapter.key} index={index} story={story} active={index === active} chapter={chapter} />
        ))}
      </ol>
    </div>
  )
}

function StackedStory() {
  return (
    <Container>
      <ol className="grid gap-12 pb-20 pt-4 sm:gap-16 md:grid-cols-2 md:gap-x-10">
        {STORY_CHAPTERS.map((chapter, index) => (
          <li key={chapter.key} aria-labelledby={`how-chapter-${chapter.key}`} className="min-w-0">
            <div aria-hidden className="relative mb-6 aspect-[16/10] overflow-clip rounded-2xl border border-line-strong/50 bg-sunken elev-raised">
              <StreetPoster shot={chapter.stage} sizes="(min-width: 768px) 50vw, 100vw" className="absolute inset-0 size-full object-cover" />
            </div>
            <ChapterText chapter={chapter} index={index} active={index === 0} />
          </li>
        ))}
      </ol>
    </Container>
  )
}

function StoryBody() {
  const { pinned } = usePinState()
  return pinned ? <PinnedStory /> : <StackedStory />
}

export function HowSection() {
  return (
    <section id="how-civicai-works" aria-labelledby="how-title" className="relative scroll-mt-16 bg-bg">
      <Container className="pb-10 pt-20 sm:pt-24 lg:pb-14 lg:pt-32">
        <LandingHeading
          id="how-title"
          title="How CivicAI Works"
          lead="Five steps from your phone to a fixed street. Scroll to follow one report."
          layout="spread"
          actions={
            <Button variant="link" to="/how-it-works">
              Learn more
            </Button>
          }
        />
      </Container>
      <PinnedScene length={6} className="story-pin" stageClassName="story-stage">
        <StoryBody />
      </PinnedScene>
    </section>
  )
}

export default HowSection
