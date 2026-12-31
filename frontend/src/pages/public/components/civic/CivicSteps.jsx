/**
 * "How CivicAI Works" (Linen design, section 2): four step cards joined by dotted connectors that draw
 * themselves, with a pin travelling along each. Every card's picture has its own small loop drawn in code: a
 * shutter flash, a scan ring with the AI's tags, a pin and a dashed path to the department, a check mark.
 *
 * Required headings kept (docs/REQUIREMENTS.md section 10): the section heading "How CivicAI Works" (shown as the
 * eyebrow), "Automatic Department Routing" and "Resolution Verification" (steps 3 and 4).
 */
import { BarChart3, Check, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/utils/cn'
import { Container } from '../Section'
import { useReveal, useStill } from './hooks'
import { CivicImage, Eyebrow } from './shared'

function PhotoFx() {
  return <span className="civic-shutter absolute inset-0 bg-white" />
}

function ScanFx() {
  return (
    <>
      <span className="civic-at block h-[26%] w-[62%]" style={{ '--x': '50%', '--y': '77%' }}>
        <span className="civic-sweep absolute inset-0 rounded-[50%] border-[3px] border-[#2fd38a] shadow-[0_0_20px_rgb(47_211_138/0.7)]" />
      </span>
      <span className="civic-floaty civic-at flex items-center gap-1.5 rounded-lg bg-[#e8892b] px-2.5 py-1.5 text-sm font-semibold text-white shadow-lg" style={{ '--x': '30%', '--y': '40%' }}>
        <TriangleAlert className="size-4" /> Pothole
      </span>
      <span className="civic-floaty civic-at flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-sm font-semibold text-[#0b3b2c] shadow-lg" style={{ '--x': '74%', '--y': '47%', animationDelay: '0.6s' }}>
        <BarChart3 className="size-4 text-primary" /> High
      </span>
    </>
  )
}

function DeskFx() {
  return (
    <>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
        <path d="M14 88 C 30 86, 40 84, 48 78 S 52 66, 47 63" fill="none" stroke="#2fd38a" strokeWidth="1.2" className="civic-dash" vectorEffect="non-scaling-stroke" style={{ strokeWidth: 3 }} />
      </svg>
      <span className="civic-bounce civic-at block w-[12%]" style={{ '--x': '14%', '--y': '88%' }}>
        <svg viewBox="0 0 48 64" className="w-full drop-shadow-md">
          <path d="M24 2C12 2 3 11 3 23c0 15 21 39 21 39s21-24 21-39C45 11 36 2 24 2Z" fill="#0f6b4f" />
          <circle cx="24" cy="23" r="9" fill="#fff" />
        </svg>
      </span>
      <span className="civic-at whitespace-nowrap rounded-md bg-white/95 px-2 py-1 text-xs font-bold text-[#0b3b2c] shadow-md ring-1 ring-black/5" style={{ '--x': '47%', '--y': '57%' }}>
        Roads Department
      </span>
    </>
  )
}

function FixedFx() {
  return (
    <span className="civic-floaty civic-at grid size-16 place-items-center rounded-full bg-[#0f6b4f] text-white shadow-[0_10px_24px_-8px_rgb(15_107_79/0.7)] ring-4 ring-white/85" style={{ '--x': '50%', '--y': '52%' }}>
      <Check className="size-9" strokeWidth={3.2} />
    </span>
  )
}

const STEPS = [
  { title: 'Take a photo', text: 'Snap the problem. Add a line in your own language, or just speak it.', image: 'step-photo', Fx: PhotoFx },
  { title: 'AI reads it', text: 'CivicAI identifies the issue and how serious it is, and checks whether it was already reported.', image: 'step-scan', Fx: ScanFx },
  { title: 'Automatic Department Routing', text: 'It goes straight to the department that owns it, with the exact spot on the map.', image: 'step-desk', Fx: DeskFx },
  { title: 'Resolution Verification', text: 'You follow every step, see the after photo and rate the fix.', image: 'step-fixed', Fx: FixedFx },
]

export function CivicSteps({ onTry, onTryIntent }) {
  const { isAuthenticated, role } = useAuth()
  const canReport = !isAuthenticated || role === 'citizen'
  const still = useStill()
  const [ref, inView] = useReveal()

  return (
    <section ref={ref} id="how-civicai-works" aria-labelledby="how-title" className={cn('relative py-20 sm:py-24 lg:py-28', inView && 'civic-in', still && 'civic-still')}>
      <Container>
        <Eyebrow as="h2" id="how-title" center>
          How CivicAI Works
        </Eyebrow>
        <p className="civic-display mx-auto mt-6 max-w-5xl text-center text-[clamp(2rem,1.2rem+2.6vw,3.5rem)] leading-[1.05]">
          From your phone to a fixed street, in four steps.
        </p>
        <p className="mx-auto mt-4 max-w-3xl text-center text-[clamp(1rem,0.92rem+0.35vw,1.25rem)] leading-relaxed text-ink-2">
          Report what you see. CivicAI reads it, sends it to the right department and keeps you updated until it is fixed.
        </p>

        <ol className="relative mt-14 grid gap-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-11">
          {STEPS.map(({ title, text, image, Fx }, index) => (
            <li key={title} className="civic-reveal relative" style={{ '--d': `${index * 0.12}s` }}>
              {index > 0 ? (
                <span aria-hidden className="absolute -left-11 top-[36%] hidden h-2 w-11 lg:block">
                  <span className="civic-connector absolute inset-0" style={{ '--d': `${0.3 + index * 0.25}s` }} />
                  {index === 2 ? (
                    <span className="civic-traveller absolute top-1/2 -translate-x-1/2 -translate-y-[80%]">
                      <svg viewBox="0 0 48 64" className="w-4"><path d="M24 2C12 2 3 11 3 23c0 15 21 39 21 39s21-24 21-39C45 11 36 2 24 2Z" fill="#0f6b4f" /><circle cx="24" cy="23" r="9" fill="#fff" /></svg>
                    </span>
                  ) : null}
                </span>
              ) : null}
              <article className="h-full rounded-2xl border border-line bg-surface/80 px-5 pb-7 pt-9 text-center shadow-[0_1px_0_rgb(0_0_0/0.02)]">
                <span aria-hidden className="absolute left-1/2 top-0 grid size-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-[#0b3b2c] font-display text-xl font-bold text-white ring-4 ring-bg">
                  {index + 1}
                </span>
                <div aria-hidden className="relative aspect-[8/7] overflow-hidden rounded-xl">
                  <CivicImage name={image} widths={[760]} sizes="(min-width: 1024px) 22vw, (min-width: 640px) 45vw, 90vw" className="absolute inset-0 size-full object-cover" />
                  <Fx />
                </div>
                <h3 className="mt-6 font-display text-[1.375rem] font-bold leading-tight tracking-[-0.02em] text-[color:var(--civic-heading)]">
                  {title}
                </h3>
                <p className="mx-auto mt-3 max-w-[17rem] text-[15px] leading-relaxed text-ink-2">{text}</p>
              </article>
            </li>
          ))}
        </ol>

        <div className="mt-14 flex flex-col items-center gap-4">
          {canReport ? (
            <Link
              to="/citizen/report"
              className="pressable inline-flex h-14 min-w-64 items-center justify-center rounded-lg bg-primary px-10 text-[17px] font-semibold text-white transition-colors hover:bg-primary-hover"
            >
              Report an issue
            </Link>
          ) : null}
          <button type="button" onClick={onTry} onPointerEnter={onTryIntent} onFocus={onTryIntent} className="text-[16px] font-semibold text-primary underline underline-offset-4 hover:no-underline">
            Try the AI with a photo.
          </button>
        </div>
      </Container>
    </section>
  )
}

export default CivicSteps
