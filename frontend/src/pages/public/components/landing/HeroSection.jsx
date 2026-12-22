/**
 * Landing hero (content diet, redesign phase 5): the 3D Indian street behind the title, the specified subtitle,
 * two calls to action and one quiet link to try the AI with a photo. Nothing else: the live figures moved to one
 * strip lower on the page, and the old live work-order card (which ran the AI demo on every visit) is gone - the
 * same demo opens on request ("Try the AI with a photo").
 *
 * Composition: on large screens the street fills the hero edge to edge under the glass header
 * (`data-hero-overlay`, see PublicLayout); the copy sits on the calm left with its own feathered scrim
 * (styles/landing.css .hero-copy-scrim) and the scene frames its action on the right ('auto' framing). Phones and
 * tablets: the scene is a band at the top and the copy follows. Scrolling past raises the camera.
 *
 * Motion: the subtitle (the LCP element) is painted in the first frame and only glides into place; the rest
 * rises just after. Reduced motion: final state; the scene is its poster.
 *
 * Contract: `section[aria-labelledby='hero-title']`; `h1#hero-title` whose two spans read "CivicAI" and
 * "AI-Powered Civic Issue Management"; the first `<p>` is the subtitle; exactly one "Report an Issue" link
 * (citizens and guests) and one "Explore Dashboard" link. Officers and administrators only get "Explore Dashboard".
 */
import { Camera, LayoutDashboard, MapPinPlus } from 'lucide-react'
import { useRef } from 'react'
import { useElementScrollProgress } from '@/components/motion/elementScrollProgress'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/hooks/useAuth'
import { Container } from '../Section'
import { HeroScene } from './HeroScene'
import { useReleaseScenes } from './useReleaseScenes'

/** Entrance: a short rise with the house "enter" curve (CSS keyframes `hero-rise`; none with reduced motion). */
const rise = (delay) => ({ '--rise-delay': `${delay}s` })

export function HeroSection({ onTryOwn, onTryIntent }) {
  const { isAuthenticated, role, homePath } = useAuth()
  const canReport = !isAuthenticated || role === 'citizen'
  const sectionRef = useRef(null)
  // Leaving the page: the 3D layer is cut out of the removed page, so a lingering renderer cannot hold it.
  useReleaseScenes(sectionRef)
  // 0 while the hero fills the window, 1 once it has scrolled out: raises the camera over the street.
  const scrollYProgress = useElementScrollProgress(sectionRef)

  return (
    <section
      ref={sectionRef}
      aria-labelledby="hero-title"
      data-hero-overlay
      className="landing-hero relative isolate overflow-x-clip bg-bg [--hero-next:#0e1217]"
    >
      <HeroScene className="absolute inset-x-0 top-0 h-[var(--hero-band)] lg:bottom-0 lg:h-auto" progress={scrollYProgress} />

      <Container className="relative pb-16 pt-[var(--hero-copy-top)] sm:pb-20 lg:flex lg:min-h-[min(100svh,60rem)] lg:items-center lg:pb-16 lg:pt-[calc(var(--public-header-h)+2rem)]">
        <div className="hero-copy relative isolate min-w-0 lg:max-w-[44rem]">
          <span aria-hidden className="hero-copy-scrim" />
          <h1 id="hero-title" className="hero-rise flex flex-col" style={rise(0)}>
            <span className="hero-wordmark font-display text-[clamp(3.5rem,1rem+8vw,9.5rem)] font-black leading-[0.86] tracking-[-0.055em] text-ink">
              CivicAI
            </span>
            <span className="mt-3 font-display text-[clamp(1.25rem,0.95rem+0.7vw,1.625rem)] font-bold leading-tight text-ink sm:mt-4">
              AI-Powered Civic Issue Management
            </span>
          </h1>

          {/* Never hidden: painted in the first frame (the page's LCP), it only glides into place. */}
          <p className="hero-rise hero-rise-text lead-fluid mt-6 max-w-[34rem] text-ink-2 lg:text-ink" style={rise(0.08)}>
            Report civic issues using image, text and location. CivicAI uses artificial intelligence to identify,
            prioritize and route complaints for efficient resolution.
          </p>

          <div className="hero-ctas hero-rise mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center" style={rise(0.16)}>
            {canReport ? (
              <Button size="lg" variant="accent" to="/citizen/report" leftIcon={MapPinPlus} className="w-full sm:w-auto">
                Report an Issue
              </Button>
            ) : null}
            <Button
              size="lg"
              variant="outline"
              to={isAuthenticated ? homePath : '/login'}
              leftIcon={LayoutDashboard}
              className="w-full sm:w-auto lg:border-line-strong/80 lg:bg-surface/85 lg:backdrop-blur-sm"
            >
              Explore Dashboard
            </Button>
          </div>
          <Button
            variant="link"
            leftIcon={Camera}
            onClick={onTryOwn}
            onPointerEnter={onTryIntent}
            onPointerDown={onTryIntent}
            onFocus={onTryIntent}
            className="hero-rise mt-5"
            style={rise(0.24)}
          >
            Try the AI with a photo, no account needed
          </Button>
        </div>
      </Container>

      {/* Scroll cue (large screens): a line that runs down, like a lane marking; still with reduced motion. */}
      <div aria-hidden className="hero-cue pointer-events-none absolute bottom-8 left-1/2 hidden -translate-x-1/2 flex-col items-center gap-3 lg:flex">
        <span className="text-[11px] font-semibold uppercase tracking-[0.3em] text-white/80">Scroll</span>
        <span className="hero-cue-line relative block h-12 w-px overflow-clip bg-white/25" />
      </div>
    </section>
  )
}

export default HeroSection
