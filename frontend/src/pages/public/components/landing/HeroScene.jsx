/**
 * HeroScene - the full-bleed 3D street behind the landing hero (decorative: the scene and scrims are aria-hidden).
 *
 * - `StreetScene stage="hero"` inside `SceneCanvas`: the Indian street diorama by day (light theme) or night (dark
 *   theme), with its four issues detected and prioritised and a survey scan sweeping now and then. `progress` (the
 *   hero's scroll progress, a MotionValue) lifts the camera as the page scrolls past; it is read inside the render
 *   loop, so scrolling never re-renders React.
 * - The pre-rendered still of the same shot (`StreetPoster`, loaded eagerly: it is the hero's largest image) shows
 *   first and stays on low-tier devices, without hardware WebGL, in low-power mode and with reduced motion; the
 *   live scene cross-fades in over it once its first finished frame is ready.
 * - Phones (usePlay3D): the still stays, with a "Play 3D" button at the top right of the band; the live scene
 *   starts when it is tapped (or by itself once the visitor has played a scene this session).
 * - The entrance (copy, card) is cued at once (`onCue`): it never waits for the 3D.
 * - Scrims keep the glass header calm over the scene and fade it into the next band. Phones and tablets: the band
 *   fades into the page under the copy.
 *
 * Props: progress (MotionValue 0..1), framing ('auto' | 'left' | 'top' | 'center', or the "x y zoom" composition
 * HeroSection measures on large screens), onCue (called once, when the entrance should start), className.
 * (`categories` and `opening` are accepted for the old call sites and not used.)
 */
import { useEffect, useRef, useState } from 'react'
import { SceneCanvas, ScenePlayButton, StreetPoster, StreetScene, usePlay3D } from '@/components/three'
import { cn } from '@/utils/cn'

/**
 * Frame for a still with a minimum size. Browsers can lay a page out at a sliver width for a moment (a full-page
 * capture resizes the window, for example); real layouts are never this small, and SceneCanvas clips the overflow.
 */
export function StillFrame({ children }) {
  return <div className="absolute inset-0 min-h-[120px] min-w-[320px]">{children}</div>
}

export function HeroScene({ progress, framing = 'auto', onCue, className }) {
  const onCueRef = useRef(onCue)
  useEffect(() => {
    onCueRef.current = onCue
  })
  useEffect(() => {
    onCueRef.current?.()
  }, [])
  const play3D = usePlay3D()
  const [sceneState, setSceneState] = useState('still')

  return (
    <div className={cn('pointer-events-none overflow-hidden', className)}>
      <SceneCanvas
        className="absolute inset-0"
        stillOnReducedMotion
        hold={play3D.hold}
        onStateChange={setSceneState}
        fallback={
          <StillFrame>
            <StreetPoster shot="hero" priority />
          </StillFrame>
        }
      >
        <StreetScene stage="hero" progress={progress} interactive framing={framing} />
      </SceneCanvas>

      {/* Desktop: a quiet strip under the glass header and a fade into the next band. The copy has its own scrim,
          shaped to the text block (HeroSection). */}
      <div aria-hidden className="hero-scrim-top absolute inset-x-0 top-0 hidden h-24 lg:block" />
      <div aria-hidden className="hero-scrim-bottom absolute inset-x-0 bottom-0 hidden h-32 lg:block" />
      {/* Phones and tablets: the band fades into the page under the copy. */}
      <div aria-hidden className="hero-scrim-band absolute inset-0 lg:hidden" />

      {play3D.offer && (play3D.hold || sceneState === 'loading') ? (
        <ScenePlayButton
          state={play3D.hold ? 'idle' : 'loading'}
          onPlay={play3D.play}
          className="absolute right-3 top-[calc(var(--public-header-h,4rem)+0.75rem)] z-10"
        />
      ) : null}
    </div>
  )
}

export default HeroScene
