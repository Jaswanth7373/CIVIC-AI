/**
 * "What the AI sees": a dark panel. Left, what the AI does with a report; right, a real photograph of a pothole
 * with the AI's reading drawn over it - a scan line passes, a box draws itself around the problem, and three labels
 * arrive (category, severity, department). It illustrates what the AI reports (no scores, no made-up accuracy) and
 * says so. The button opens the real demo (the same dialog as the hero's "Try the AI with a photo").
 * Reduced motion: the final frame, in place.
 */
import { Camera, Check } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Photo } from '@/components/ui/Photo'
import { Container } from '../Section'
import { Reveal } from './Reveal'

const POINTS = [
  'Reads the photo and your words together, in English, Hindi or Telugu',
  'Names the problem and the department that owns it',
  'Weighs danger, location and how many people it affects',
  'Spots repeat reports of the same problem and groups them',
]

const LABELS = [
  ['Category', 'Roads / Potholes'],
  ['Severity', 'High'],
  ['Department', 'Roads Department'],
]

export function AiSection({ onTry, onTryIntent }) {
  return (
    <section aria-labelledby="ai-title" className="py-24 sm:py-32">
      <Container>
        <div className="scheme-night relative isolate overflow-hidden rounded-2xl px-6 py-14 sm:px-12 sm:py-16 lg:px-16 lg:py-20">
          <div aria-hidden className="ai-panel-glow" />
          <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-16">
            <div>
              <Reveal className="inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.16em] text-primary-ink">
                <span aria-hidden className="block h-px w-6 bg-current" />
                What the AI sees
              </Reveal>
              <Reveal as="h2" id="ai-title" delay={0.05} className="mt-4 text-balance font-display text-[clamp(2rem,1.3rem+2.6vw,3.5rem)] font-bold leading-[1.04] tracking-[-0.035em] text-ink">
                One photo. The whole story.
              </Reveal>
              <ul className="mt-8 grid gap-4">
                {POINTS.map((point, index) => (
                  <Reveal as="li" key={point} delay={0.1 + index * 0.06} className="flex items-start gap-3 text-[16px] leading-relaxed text-ink-2">
                    <span aria-hidden className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-primary/25 text-primary-ink">
                      <Check className="size-3.5" />
                    </span>
                    {point}
                  </Reveal>
                ))}
              </ul>
              <Reveal delay={0.35} className="mt-10">
                <Button size="lg" variant="accent" leftIcon={Camera} onClick={onTry} onPointerEnter={onTryIntent} onPointerDown={onTryIntent} onFocus={onTryIntent}>
                  Try it with your photo
                </Button>
                <p className="mt-3 text-sm text-ink-3">No account needed. Nothing you upload is stored.</p>
              </Reveal>
            </div>

            <Reveal delay={0.1} className="ai-frame relative" onViewportEnter={(entry) => entry?.target?.setAttribute('data-in', '')}>
              <figure className="relative overflow-hidden rounded-2xl ring-1 ring-white/10">
                <Photo id="pothole-road" alt="" rounded={false} sizes="(min-width: 1024px) 40vw, 100vw" className="aspect-[4/3]" imgClassName="size-full object-cover" />
                <div aria-hidden className="ai-scan" />
                <div aria-hidden className="ai-box">
                  <span className="ai-box-tag">Pothole</span>
                </div>
                <figcaption className="sr-only">An illustration of what the AI reports for a photo of a pothole.</figcaption>
              </figure>
              <ul aria-label="What the AI reports" className="mt-4 grid gap-2 sm:grid-cols-3">
                {LABELS.map(([name, value], index) => (
                  <li key={name} className="ai-label rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3" style={{ '--i': index }}>
                    <span className="block text-[11px] font-semibold text-ink-3">{name}</span>
                    <span className="mt-1 block font-semibold text-ink">{value}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-ink-3">Illustration of an AI reading. Real results appear with every report.</p>
            </Reveal>
          </div>
        </div>
      </Container>
    </section>
  )
}

export default AiSection
