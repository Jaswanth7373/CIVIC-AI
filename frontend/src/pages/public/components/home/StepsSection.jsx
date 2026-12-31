/**
 * "How it works": the four steps a report takes, as a row of cards joined by a line that draws itself as the
 * section scrolls into view (none with reduced motion: the line is simply there). Phones: the cards stack and the
 * line runs down their left edge.
 */
import { m as motion, useScroll, useSpring } from 'framer-motion'
import { Building2, Camera, CheckCircle2, Sparkles } from 'lucide-react'
import { useRef } from 'react'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { Container } from '../Section'
import { Reveal, SectionHead } from './Reveal'

const STEPS = [
  { icon: Camera, title: 'You report it', text: 'A photo, a line about the problem and a pin on the map. That is all it takes, in English, Hindi or Telugu.' },
  { icon: Sparkles, title: 'The AI reads it', text: 'It looks at the photo and the words together, names the problem and judges how serious it is.' },
  { icon: Building2, title: 'The right team gets it', text: 'Danger, location and impact set the priority; it goes straight to the department and officer who can fix it.' },
  { icon: CheckCircle2, title: 'The fix is checked', text: 'Before and after photos are compared, you are told at every step, and you have the last word.' },
]

export function StepsSection() {
  const ref = useRef(null)
  const reduced = usePrefersReducedMotion()
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 80%', 'end 60%'] })
  const draw = useSpring(scrollYProgress, { stiffness: 120, damping: 30, mass: 0.4 })

  return (
    <section id="how" aria-labelledby="steps-title" className="scroll-mt-20 border-y border-line bg-surface py-24 sm:py-32">
      <Container>
        <SectionHead
          id="steps-title"
          eyebrow="How it works"
          title="From a photo to a fixed street in four steps."
          lead="No forms to choose, no office to find. You say what is wrong; CivicAI makes sure the right people fix it."
        />
        <div ref={ref} className="relative mt-16">
          {/* The line that joins the steps: across the top on large screens, down the left on phones. */}
          <div aria-hidden className="absolute left-[1.375rem] top-2 bottom-2 w-px bg-line lg:left-0 lg:right-0 lg:top-[1.375rem] lg:bottom-auto lg:h-px lg:w-auto" />
          <motion.div
            aria-hidden
            className="steps-line absolute left-[1.375rem] top-2 bottom-2 w-px origin-top bg-primary lg:left-0 lg:right-0 lg:top-[1.375rem] lg:bottom-auto lg:h-px lg:w-auto lg:origin-left"
            style={reduced ? undefined : { '--draw': draw }}
          />
          <ol className="relative grid gap-10 lg:grid-cols-4 lg:gap-8">
            {STEPS.map((step, index) => {
              const Icon = step.icon
              return (
                <Reveal as="li" key={step.title} delay={index * 0.1} className="relative grid grid-cols-[2.75rem_1fr] gap-5 lg:block">
                  <span className="relative z-10 grid size-11 place-items-center rounded-full bg-primary text-white shadow-[0_0_0_6px_var(--c-surface)]">
                    <Icon aria-hidden className="size-5" />
                  </span>
                  <div className="lg:mt-8">
                    <p className="text-[13px] font-semibold tabular-nums text-ink-3">Step {index + 1}</p>
                    <h3 className="mt-2 font-display text-xl font-semibold tracking-[-0.02em] text-ink">{step.title}</h3>
                    <p className="mt-3 text-[15px] leading-relaxed text-ink-2">{step.text}</p>
                  </div>
                </Reveal>
              )
            })}
          </ol>
        </div>
      </Container>
    </section>
  )
}

export default StepsSection
