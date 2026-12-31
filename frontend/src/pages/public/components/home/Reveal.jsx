/**
 * Reveal - the landing's one entrance: content rises 24px and fades in, once, when it scrolls into view (expo-out,
 * 0.8 s). `delay` staggers siblings. Reduced motion: rendered in place, no animation.
 *
 * Props: as (tag, default 'div'), delay (seconds), y (px, default 24), className, children, onViewportEnter (called
 * with the IntersectionObserver entry when it first comes into view; not with reduced motion), ...rest.
 */
import { m as motion } from 'framer-motion'
import { usePrefersReducedMotion } from '@/components/motion/hooks'

const EASE = [0.16, 1, 0.3, 1]

export function Reveal({ as = 'div', delay = 0, y = 24, className, children, onViewportEnter, ...rest }) {
  const reduced = usePrefersReducedMotion()
  const Tag = motion[as] ?? motion.div
  if (reduced) {
    const Plain = as
    return (
      <Plain className={className} {...rest}>
        {children}
      </Plain>
    )
  }
  return (
    <Tag
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -12% 0px' }}
      transition={{ duration: 0.8, ease: EASE, delay }}
      onViewportEnter={onViewportEnter}
      {...rest}
    >
      {children}
    </Tag>
  )
}

/** A section heading block: eyebrow, title, optional lead - the same rhythm everywhere on the landing. */
export function SectionHead({ eyebrow, title, lead, id, align = 'left', className }) {
  return (
    <div className={[align === 'center' ? 'mx-auto max-w-3xl text-center' : 'max-w-3xl', className].filter(Boolean).join(' ')}>
      <Reveal className={['inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.16em] text-primary-ink', align === 'center' ? 'justify-center' : ''].join(' ')}>
        <span aria-hidden className="block h-px w-6 bg-current" />
        {eyebrow}
      </Reveal>
      <Reveal as="h2" id={id} delay={0.05} className="mt-4 text-balance font-display text-[clamp(2rem,1.3rem+2.6vw,3.5rem)] font-bold leading-[1.04] tracking-[-0.035em] text-ink">
        {title}
      </Reveal>
      {lead ? (
        <Reveal as="p" delay={0.1} className="mt-5 text-pretty text-[17px] leading-relaxed text-ink-2 sm:text-lg">
          {lead}
        </Reveal>
      ) : null}
    </div>
  )
}
