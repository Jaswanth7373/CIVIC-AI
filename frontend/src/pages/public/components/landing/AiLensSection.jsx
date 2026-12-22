/**
 * Beat 3 - "What the AI looks at": a sample street photo, pinned while a scan line passes over it, a box draws
 * itself around the problem and three labels appear (category, severity, department). It is an illustration of
 * what the AI reports - no scores, no made-up accuracy - captioned as such, with the photo's credit. The button
 * opens the real demo (the same dialog as the hero's "Try the AI with a photo").
 *
 * Pinned from 768px without reduced motion; elsewhere the final frame (box drawn, labels shown) in place.
 */
import { m as motion, useTransform } from 'framer-motion'
import { Camera } from 'lucide-react'
import { PinnedScene, RevealText, usePinProgress } from '@/components/motion'
import { Button } from '@/components/ui/Button'
import { Photo } from '@/components/ui/Photo'
import { PHOTOS } from '@/data/photos.generated'
import { Container } from '../Section'

const LABELS = [
  { key: 'category', name: 'Category', value: 'Roads / Potholes', at: 0.55 },
  { key: 'severity', name: 'Severity', value: 'High', at: 0.68 },
  { key: 'department', name: 'Department', value: 'Roads Department', at: 0.8 },
]

function Label({ label, progress }) {
  const opacity = useTransform(progress, [label.at - 0.06, label.at], [0, 1])
  const x = useTransform(progress, [label.at - 0.06, label.at], [-12, 0])
  return (
    <motion.li style={{ opacity, x }} className="glass flex items-center gap-3 rounded-full py-1.5 pl-2 pr-4 text-sm ring-1 ring-line">
      <span className="rounded-full bg-primary px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.08em] text-white">{label.name}</span>
      <span className="font-semibold text-ink">{label.value}</span>
    </motion.li>
  )
}

function Lens({ onTry, onTryIntent }) {
  const progress = usePinProgress()
  const scanY = useTransform(progress, [0.05, 0.45], ['0%', '100%'])
  const scanOpacity = useTransform(progress, [0.03, 0.08, 0.42, 0.48], [0, 1, 1, 0])
  const draw = useTransform(progress, [0.3, 0.5], [0, 1])
  const fill = useTransform(progress, [0.45, 0.55], [0, 0.16])

  return (
    <Container className="grid h-full content-center gap-10 py-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-16">
      <div className="min-w-0">
        <p className="eyebrow">What the AI looks at</p>
        <RevealText as="h2" id="lens-title" className="display-md mt-5 text-ink" text="It sees the problem, not just the photo." />
        <p className="mt-6 max-w-md text-lg leading-relaxed text-ink-2">
          The AI reads the photo and your words together, then names the problem, judges how serious it looks and
          picks the department that fixes it. You can always change what it suggests.
        </p>
        <ul className="mt-8 flex flex-col items-start gap-2.5" aria-label="What the AI reports">
          {LABELS.map((label) => (
            <Label key={label.key} label={label} progress={progress} />
          ))}
        </ul>
        <Button variant="outline" size="lg" leftIcon={Camera} onClick={onTry} onPointerEnter={onTryIntent} onFocus={onTryIntent} className="mt-9">
          Try it on your own photo
        </Button>
      </div>

      <figure className="min-w-0">
        <div className="relative overflow-clip rounded-3xl border border-line-strong/50 elev-raised">
          <Photo id="pothole-road" sizes="(min-width: 1024px) 58vw, 100vw" rounded={false} />
          <svg aria-hidden viewBox="0 0 100 56.25" preserveAspectRatio="none" className="absolute inset-0 size-full">
            <motion.rect x="28.5" y="23.5" width="32" height="12" rx="1.2" fill="var(--color-marking-500)" style={{ fillOpacity: fill }} />
            <motion.rect
              x="28.5"
              y="23.5"
              width="32"
              height="12"
              rx="1.2"
              fill="none"
              stroke="var(--color-marking-500)"
              strokeWidth="2.5"
              vectorEffect="non-scaling-stroke"
              style={{ pathLength: draw }}
              className="lens-box"
            />
          </svg>
          <motion.div aria-hidden className="lens-scan pointer-events-none absolute inset-x-0 top-0 h-full" style={{ opacity: scanOpacity }}>
            <motion.span className="lens-scan-line absolute inset-x-0 block h-24 -translate-y-full" style={{ top: scanY }} />
          </motion.div>
          <span className="absolute left-4 top-4 rounded-full bg-black/55 px-3 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-white backdrop-blur-sm">
            Illustration
          </span>
        </div>
        <figcaption className="mt-3 text-xs leading-relaxed text-ink-3">Photo: {PHOTOS['pothole-road'].credit}</figcaption>
      </figure>
    </Container>
  )
}

export function AiLensSection({ onTry, onTryIntent }) {
  return (
    <section aria-labelledby="lens-title" className="relative bg-surface">
      <PinnedScene length={2.6} stageClassName="lens-stage">
        <Lens onTry={onTry} onTryIntent={onTryIntent} />
      </PinnedScene>
    </section>
  )
}

export default AiLensSection
