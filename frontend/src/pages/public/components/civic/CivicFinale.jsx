/**
 * "Your street. Fixed." (Linen design, section 5): the closing call to action over a sunrise street. The scene
 * warms from a cool morning to full colour as it scrolls in; a soft wash keeps the text readable on every width.
 */
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/utils/cn'
import { Container } from '../Section'
import { useReveal, useStill } from './hooks'
import { CivicImage, Eyebrow } from './shared'

export function CivicFinale({ onTry, onTryIntent }) {
  const { isAuthenticated, role, homePath } = useAuth()
  const canReport = !isAuthenticated || role === 'citizen'
  const still = useStill()
  const [ref, inView] = useReveal()

  return (
    <section ref={ref} aria-labelledby="finale-title" className={cn('relative isolate overflow-hidden', inView && 'civic-in', still && 'civic-still')}>
      <div aria-hidden className="absolute inset-0 -z-10">
        <CivicImage name="finale-sunrise" widths={[1024, 2048]} sizes="100vw" className="civic-finale-art size-full object-cover object-[70%_center]" />
        <div className="civic-finale-wash absolute inset-0" />
      </div>
      <Container className="flex min-h-[34rem] flex-col justify-center py-20 sm:min-h-[38rem] lg:min-h-[42rem]">
        <div className="civic-reveal max-w-xl">
          <Eyebrow duo>Start with one photo</Eyebrow>
          <h2 id="finale-title" className="civic-display mt-6 text-[clamp(2.75rem,1.6rem+4vw,5rem)] leading-[0.98]">
            Your street. Fixed.
          </h2>
          <p className="mt-5 max-w-md text-[clamp(1.05rem,0.95rem+0.4vw,1.3rem)] leading-relaxed text-ink">
            Report what you see, follow it to the department that owns it, and have the last word when it is done.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              to={canReport ? '/citizen/report' : homePath}
              className="pressable group inline-flex h-14 items-center gap-2 rounded-lg bg-primary px-8 text-[17px] font-semibold text-white transition-colors hover:bg-primary-hover"
            >
              {canReport ? 'Report an issue' : 'Open your dashboard'}
              <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-1" />
            </Link>
            <button
              type="button"
              onClick={onTry}
              onPointerEnter={onTryIntent}
              onPointerDown={onTryIntent}
              onFocus={onTryIntent}
              className="pressable inline-flex h-14 items-center rounded-lg border-2 border-primary bg-surface/80 px-7 text-[17px] font-semibold text-primary transition-colors hover:bg-primary-soft"
            >
              Try the AI with a photo
            </button>
          </div>
          <p className="mt-6 text-[15px] font-medium text-ink-2">Free for citizens. Works in English and Indian languages.</p>
        </div>
      </Container>
    </section>
  )
}

export default CivicFinale
