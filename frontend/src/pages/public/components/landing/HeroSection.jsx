/**
 * Landing hero: a clean split. The copy sits on the page colour on the left (no scrims, no haze); on the right, a
 * real photograph of an Indian city in a large rounded frame, with a floating sample report card that shows what
 * CivicAI does with a complaint (category, priority, department, progress). Phones: copy first, photo under it.
 *
 * Motion: the copy rises in once (CSS `hero-rise`); the photo pushes in slowly and drifts as the page scrolls past;
 * the sample card floats in. Reduced motion: everything in its final place.
 *
 * Contract: `section[aria-labelledby='hero-title']`; `h1#hero-title` whose two spans read "CivicAI" and
 * "AI-Powered Civic Issue Management"; the first `<p>` is the subtitle; exactly one "Report an Issue" link
 * (citizens and guests) and one "Explore Dashboard" link. Officers and administrators only get "Explore Dashboard".
 */
import { m as motion, useTransform } from 'framer-motion'
import { Camera, LayoutDashboard, MapPin, MapPinPlus, Sparkles } from 'lucide-react'
import { useRef } from 'react'
import { StreetPhoto } from '@/components/media/StreetPhoto'
import { useElementScrollProgress } from '@/components/motion/elementScrollProgress'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { CategoryObject } from '@/components/media/CategoryObject'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/hooks/useAuth'
import { Container } from '../Section'

/** Entrance: a short rise with the house "enter" curve (CSS keyframes `hero-rise`; none with reduced motion). */
const rise = (delay) => ({ '--rise-delay': `${delay}s` })

/** The route a report takes. */
const ROUTE = ['Photo', 'AI reads', 'Right desk', 'Fixed']

function SampleReport() {
  return (
    <div
      aria-hidden
      className="hero-rise w-full rounded-2xl sm:w-[19rem] border border-line bg-surface/95 p-4 shadow-[0_24px_60px_-20px_rgb(15_20_30/0.45)] backdrop-blur-md"
      style={rise(0.35)}
    >
      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-3">
        <span>Sample report</span>
        <span className="inline-flex items-center gap-1 text-primary">
          <Sparkles className="size-3.5" />
          AI read
        </span>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <CategoryObject kind="pothole" size={48} />
        <div className="min-w-0">
          <p className="truncate font-display text-[15px] font-bold text-ink">Deep pothole on the main road</p>
          <p className="mt-0.5 text-xs text-ink-2">Pothole · Roads department</p>
        </div>
      </div>
      <div className="mt-4 flex items-center gap-2 text-xs">
        <span className="rounded-full bg-accent-soft px-2.5 py-1 font-semibold text-accent-ink">High priority</span>
        <span className="rounded-full bg-sunken px-2.5 py-1 font-medium text-ink-2">Routed</span>
      </div>
      <div className="mt-4 grid grid-cols-4 gap-1.5">
        {ROUTE.map((step, index) => (
          <span key={step} className="min-w-0">
            <span className={`block h-1 rounded-full ${index < 3 ? 'bg-primary' : 'bg-line-strong'}`} />
            <span className="mt-1.5 block truncate text-[10px] font-medium text-ink-3">{step}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

export function HeroSection({ onTryOwn, onTryIntent }) {
  const { isAuthenticated, role, homePath } = useAuth()
  const canReport = !isAuthenticated || role === 'citizen'
  const sectionRef = useRef(null)
  const reduced = usePrefersReducedMotion()
  // 0 while the hero fills the window, 1 once it has scrolled out: drifts the photo inside its frame.
  const scrollYProgress = useElementScrollProgress(sectionRef)
  const y = useTransform(scrollYProgress, [0, 1], ['0%', '10%'])

  return (
    <section ref={sectionRef} aria-labelledby="hero-title" className="landing-hero relative isolate overflow-x-clip bg-bg">
      <div aria-hidden className="hero-glow" />
      <Container className="grid items-center gap-10 pb-12 pt-8 sm:pb-20 sm:pt-12 lg:min-h-[calc(100svh-var(--public-header-h,4rem))] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-14 lg:py-12 xl:gap-20">
        <div className="min-w-0">
          <div className="hero-rise inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink-2" style={rise(0)}>
            <span aria-hidden className="hero-live-dot relative block size-2 rounded-full bg-primary" />
            Built for Indian cities
          </div>
          <h1 id="hero-title" className="hero-rise mt-6 flex flex-col" style={rise(0.04)}>
            <span className="font-display text-[clamp(3.25rem,1.4rem+5.2vw,6rem)] font-extrabold leading-[0.95] tracking-[-0.045em] text-ink">
              CivicAI
            </span>
            <span className="mt-3 font-display text-[clamp(1.375rem,0.95rem+1.1vw,2.125rem)] font-semibold leading-[1.15] tracking-[-0.02em] text-ink-2">
              AI-Powered Civic Issue Management
            </span>
          </h1>

          {/* Never hidden: painted in the first frame (the page's LCP), it only glides into place. */}
          <p className="hero-rise hero-rise-text mt-6 max-w-[34rem] text-[17px] leading-relaxed text-ink-2 sm:text-lg" style={rise(0.08)}>
            Report civic issues using image, text and location. CivicAI uses artificial intelligence to identify,
            prioritize and route complaints for efficient resolution.
          </p>

          <div className="hero-ctas hero-rise mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center" style={rise(0.16)}>
            {canReport ? (
              <Button size="lg" variant="accent" to="/citizen/report" leftIcon={MapPinPlus} className="w-full sm:w-auto">
                Report an Issue
              </Button>
            ) : null}
            <Button size="lg" variant="outline" to={isAuthenticated ? homePath : '/login'} leftIcon={LayoutDashboard} className="w-full sm:w-auto">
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

          <ol aria-label="How a report travels" className="hero-rise mt-10 hidden flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-6 text-sm text-ink-2 sm:flex" style={rise(0.3)}>
            {ROUTE.map((step, index) => (
              <li key={step} className="flex items-center gap-3">
                {index > 0 ? <span aria-hidden className="block h-px w-5 bg-line-strong" /> : null}
                <span className="flex items-center gap-2">
                  <span aria-hidden className="grid size-6 place-items-center rounded-full bg-sunken text-[11px] font-semibold tabular-nums text-ink">
                    {index + 1}
                  </span>
                  {step}
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="relative min-w-0">
          <div className="relative aspect-[4/3] overflow-hidden rounded-[28px] ring-1 ring-line sm:aspect-[16/11] lg:aspect-auto lg:h-[min(74svh,42rem)]">
            <motion.div className="absolute inset-x-0 -inset-y-[6%]" style={reduced ? undefined : { y }}>
              <StreetPhoto shot="hero" theme="light" priority sizes="(min-width: 1024px) 52vw, 100vw" />
            </motion.div>
            <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
            <p aria-hidden className="absolute left-4 top-4 flex items-center gap-1.5 rounded-full bg-black/35 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm">
              <MapPin className="size-3.5" />
              Hyderabad, Telangana
            </p>
          </div>
          <div className="relative z-10 -mt-14 px-4 sm:absolute sm:-bottom-10 sm:left-6 sm:mt-0 sm:px-0 lg:-left-10 lg:bottom-10">
            <SampleReport />
          </div>
        </div>
      </Container>
    </section>
  )
}

export default HeroSection
