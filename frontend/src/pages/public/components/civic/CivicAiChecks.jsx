/**
 * "Inside the AI" (Linen design, section 4): a phone held over a street, a scan line passing over the photo, a
 * box drawing itself round the pothole and the AI's tags popping in; beside it the six things the AI checks,
 * each lit in turn with the loop. The tags are an illustration of one reading, labelled as such.
 *
 * Required headings kept (docs/REQUIREMENTS.md section 10): "AI Issue Detection", "Multimodal AI",
 * "Smart Prioritization" and "Duplicate Detection" are four of the six checks.
 */
import { ArrowRight, Camera, Copy, Gauge, ScanSearch, Siren, Users } from 'lucide-react'
import { cn } from '@/utils/cn'
import { Container } from '../Section'
import { useReveal, useStill } from './hooks'
import { CivicImage, Eyebrow } from './shared'

const CHECKS = [
  { icon: ScanSearch, title: 'AI Issue Detection', text: 'Names the problem in the photo: a pothole, garbage, a broken light, a leak.' },
  { icon: Gauge, title: 'Smart Prioritization', text: 'Judges how serious it is, so the worst problems are fixed first.' },
  { icon: Users, title: 'Multimodal AI', text: 'Reads the photo, your words and the place together, and counts people and vehicles nearby.' },
  { icon: Siren, title: 'Emergencies', text: 'Flags danger at once, with safety advice for the people around it.' },
  { icon: Camera, title: 'Photo quality', text: 'Asks for a clearer photo if this one is too dark or blurred.' },
  { icon: Copy, title: 'Duplicate Detection', text: 'Spots the same problem already reported nearby, so it is fixed once.' },
]

const TAGS = [
  { label: '2 people nearby', x: '27%', y: '44%', tone: 'light', d: '0s' },
  { label: 'Clear photo', x: '72%', y: '38%', tone: 'green', d: '0.15s' },
  { label: 'Pothole', x: '38%', y: '62%', tone: 'orange', d: '0.3s' },
  { label: 'Serious', x: '68%', y: '60%', tone: 'red', d: '0.45s' },
]

const TONES = {
  light: 'bg-white text-[#0b3b2c]',
  green: 'bg-[#0f6b4f] text-white',
  orange: 'bg-[#e8892b] text-white',
  red: 'bg-[#b42318] text-white',
}

export function CivicAiChecks({ onTry, onTryIntent }) {
  const still = useStill()
  const [ref, inView] = useReveal()

  return (
    <section ref={ref} aria-labelledby="ai-title" className={cn('relative py-20 sm:py-24 lg:py-28', inView && 'civic-in', still && 'civic-still')}>
      <Container>
        <Eyebrow center>Inside the AI</Eyebrow>
        <h2 id="ai-title" className="civic-display mx-auto mt-6 max-w-5xl text-center text-[clamp(2rem,1.2rem+2.6vw,3.5rem)] leading-[1.05]">
          One photo. Everything the department needs to know.
        </h2>
        <p className="mx-auto mt-4 max-w-3xl text-center text-[clamp(1rem,0.92rem+0.35vw,1.25rem)] leading-relaxed text-ink-2">
          In a few seconds CivicAI reads the photo and fills in the details an officer would otherwise ask for.
        </p>

        <div className="mt-12 grid items-center gap-10 lg:grid-cols-[1.05fr_1fr] lg:gap-14">
          <figure className="civic-reveal relative mx-auto w-full max-w-[36rem]">
            <div aria-hidden className="relative aspect-square">
              <CivicImage name="ai-phone" widths={[720, 1200]} sizes="(min-width: 1024px) 42vw, 92vw" className="absolute inset-0 size-full object-contain" />
              {/* Overlays live inside the phone's screen. */}
              <div className="absolute overflow-hidden rounded-[6%]" style={{ left: '33%', top: '15%', width: '38%', height: '71%' }}>
                <span className="civic-scanline absolute inset-x-0 h-0.5 bg-[#2fd38a] shadow-[0_0_14px_3px_rgb(47_211_138/0.65)]" />
              </div>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
                <rect x="39.4" y="68.3" width="28.9" height="9.5" rx="1.2" fill="none" stroke="#2fd38a" strokeWidth="2.5" vectorEffect="non-scaling-stroke" pathLength="1" className="civic-box" />
              </svg>
              {TAGS.map(({ label, x, y, tone, d }) => (
                <span key={label} className="civic-at" style={{ '--x': x, '--y': y }}>
                  <span className={cn('civic-ai-tag block whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-semibold shadow-lg sm:text-sm', TONES[tone])} style={{ '--d': d }}>
                    {label}
                  </span>
                </span>
              ))}
            </div>
            <figcaption className="mt-2 text-center text-[13px] text-ink-3">Illustration of one reading. Real results depend on the photo.</figcaption>
          </figure>

          <div>
            <ol className="relative space-y-1.5">
              <span aria-hidden className="absolute bottom-6 left-[1.625rem] top-6 w-px bg-line" />
              {CHECKS.map(({ icon: Icon, title, text }, index) => (
                <li key={title} className="civic-reveal civic-check-item relative flex items-start gap-4 rounded-xl px-3 py-3" style={{ '--d': `${index * 0.5}s` }}>
                  <span aria-hidden className="relative grid size-7 shrink-0 place-items-center rounded-full border-2 border-primary bg-bg">
                    <span className="size-2.5 rounded-full bg-primary" />
                  </span>
                  <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <h3 className="font-display text-[1.125rem] font-bold leading-tight tracking-[-0.015em] text-[color:var(--civic-heading)]">{title}</h3>
                    <p className="mt-1 text-[15px] leading-snug text-ink-2">{text}</p>
                  </div>
                </li>
              ))}
            </ol>

            <p className="mt-6 rounded-xl border border-line bg-surface/80 px-4 py-3 text-[15px] font-medium text-[color:var(--civic-heading)]">
              The AI suggests. Officers check and confirm.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
              <button
                type="button"
                onClick={onTry}
                onPointerEnter={onTryIntent}
                onPointerDown={onTryIntent}
                onFocus={onTryIntent}
                className="pressable group inline-flex h-13 items-center gap-2 rounded-lg bg-primary px-7 text-[16px] font-semibold text-white transition-colors hover:bg-primary-hover"
              >
                Try the AI with a photo
                <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-1" />
              </button>
              <span className="text-[15px] text-ink-2">No account needed.</span>
            </div>
          </div>
        </div>
      </Container>
    </section>
  )
}

export default CivicAiChecks
