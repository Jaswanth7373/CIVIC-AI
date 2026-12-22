import { Fragment, useState } from 'react'
import { isShellHandoff } from '@/shell/handoff'
import { cn } from '@/utils/cn'
import { useInViewOnce, usePrefersReducedMotion } from './hooks'
import { MaskReveal } from './MaskReveal'
import { useOwnRef } from './refs'
import { DURATION, EASE } from './tokens'

const HEADING = /^h[1-6]$/

function RevealWords({ as: Component, text, delay, stagger, duration, wordClassName, className, forwardedRef, ...props }) {
  const [ref, setRef] = useOwnRef(forwardedRef)
  const visible = useInViewOnce(ref, { margin: '0px 0px -10% 0px' })
  const words = text.split(/\s+/).filter(Boolean)
  // A heading takes its name from aria-label; other elements may not be named that way, so they get a visually
  // hidden copy of the text instead. Either way the moving words are hidden from screen readers.
  const named = typeof Component === 'string' && (HEADING.test(Component) || props.role !== undefined)

  return (
    <Component ref={setRef} className={className} aria-label={named ? text : undefined} {...props}>
      {named ? null : <span className="sr-only">{text}</span>}
      {words.map((word, index) => (
        <Fragment key={index}>
          <MaskReveal
            aria-hidden="true"
            visible={visible}
            delay={delay + index * stagger}
            duration={duration}
            ease={EASE.expo}
            className={cn('inline-block', wordClassName)}
          >
            {word}
          </MaskReveal>
          {index < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </Component>
  )
}

/**
 * Display text whose words rise out of a mask, one after another, the first time it comes into view: expo-out,
 * about 900 ms per word, 40 ms apart. For public-page headings and statements (dashboards never animate their
 * headings).
 *
 * - A heading carries the whole text as `aria-label` and its word fragments are `aria-hidden`, so its name reads
 *   exactly as written (`getByRole('heading', { name })` works); other elements get a visually hidden copy.
 * - Reduced motion and the pre-rendered first paint: the plain element with the text, nothing split.
 * - Never use it on the hero h1 (an LCP element must not start hidden, and its spans are a test contract).
 *
 * @param {object} props
 * @param {string} props.text
 * @param {import('react').ElementType} [props.as='h2']
 * @param {number} [props.delay=0] seconds before the first word
 * @param {number} [props.stagger=0.04] seconds between words
 * @param {number} [props.duration] seconds per word (DURATION.cinematic, 0.9)
 * @param {string} [props.wordClassName] class for every word (e.g. a gradient fill)
 */
export function RevealText({
  as: Component = 'h2',
  text,
  delay = 0,
  stagger = 0.04,
  duration = DURATION.cinematic,
  wordClassName,
  className,
  ref: forwardedRef,
  ...props
}) {
  const reduced = usePrefersReducedMotion()
  const [handoff] = useState(isShellHandoff)
  const content = typeof text === 'string' ? text.trim() : ''

  if (reduced || handoff || !content) {
    return (
      <Component ref={forwardedRef} className={className} {...props}>
        {content}
      </Component>
    )
  }
  return (
    <RevealWords
      as={Component}
      text={content}
      delay={delay}
      stagger={stagger}
      duration={duration}
      wordClassName={wordClassName}
      className={className}
      forwardedRef={forwardedRef}
      {...props}
    />
  )
}

export default RevealText
