/**
 * The cinematic side of the login and registration screens: the Indian street diorama in its "calm" state (every
 * issue fixed, an auto-rickshaw driving through, a slow orbit) seen through a window, with a small frosted caption
 * (logo and one line of copy) at its foot.
 *
 * - Large screens: a tall window beside the form, sticky while the form scrolls. The camera frames the city low,
 *   so the sign and the line of copy sit on the calm sky above it (a scrim keeps them readable in both themes).
 * - Phones and tablets: a short band under the site header, the sign only; the form sheet overlaps its edge.
 *   Landscape phones (short windows): a slim strip with a compact sign, so the form starts on the first screen.
 *   The window's sizes live in styles/public.css (section 3), where the short-window mode can override them.
 * - The 3D scene comes from components/three: its pre-rendered still is painted first and stays on devices
 *   without hardware WebGL, on the low tier, in low-power mode and with reduced motion; three.js loads lazily, so
 *   the form is usable before any of it arrives. Night in the dark theme, day in the light theme.
 * - Decorative, so the whole panel is hidden from assistive technology: the canvas is an illustration, the sign
 *   repeats the logo and the line of copy is a tagline - screen readers go straight to the page heading and form.
 *
 * Props: tagline (one line of copy, large screens), className.
 */
import { useRef, useState } from 'react'
import { SceneCanvas, ScenePlayButton, StreetPoster, StreetScene, usePlay3D } from '@/components/three'
import { useTheme } from '@/hooks/useTheme'
import { cn } from '@/utils/cn'
import { Logo } from '@/components/ui/Logo'
import { useReleaseScenes } from './landing/useReleaseScenes'

export function AuthScene({ tagline, className }) {
  const { resolvedTheme } = useTheme()
  const frameRef = useRef(null)
  // Leaving the page: the 3D layer is cut out of the removed page, so a lingering renderer cannot hold it.
  useReleaseScenes(frameRef)
  // Phones: the still, with a "Play 3D" button (usePlay3D).
  const play3D = usePlay3D()
  const [sceneState, setSceneState] = useState('still')

  return (
    <div className={cn('pub-auth-window', className)}>
      <div ref={frameRef} className="grain relative isolate h-full overflow-hidden bg-sunken">
        <SceneCanvas
          className="absolute inset-0"
          stillOnReducedMotion
          hold={play3D.hold}
          onStateChange={setSceneState}
          fallback={<StreetPoster shot="calm" theme={resolvedTheme} sizes="(min-width: 1024px) 50vw, 100vw" priority />}
        >
          <StreetScene stage="calm" theme={resolvedTheme} framing="auto" interactive />
        </SceneCanvas>
        <div aria-hidden className="pub-auth-scrim" />
        <div aria-hidden className="pub-auth-edge" />
        {play3D.offer && (play3D.hold || sceneState === 'loading') ? (
          <ScenePlayButton state={play3D.hold ? 'idle' : 'loading'} onPlay={play3D.play} className="absolute right-3 top-3 z-10" />
        ) : null}
        <div aria-hidden className="absolute inset-x-3 bottom-9 sm:inset-x-5 sm:bottom-12 lg:inset-x-12 lg:bottom-12 [@media(max-height:32rem)]:bottom-6">
          <div className="glass inline-flex max-w-[32rem] flex-col gap-3 rounded-2xl px-5 py-4 ring-1 ring-white/30 lg:px-7 lg:py-6 dark:ring-white/10">
            <Logo size="sm" />
            {tagline ? (
              <p className="hidden font-display text-[clamp(1.375rem,0.9rem+1vw,2rem)] font-bold leading-[1.1] tracking-[-0.02em] text-ink lg:block">
                {tagline}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

export default AuthScene
