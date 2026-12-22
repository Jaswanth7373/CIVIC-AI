import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isShellHandoff } from '@/shell/handoff'
import { usePrefersReducedMotion } from './hooks'
import { useOwnRef } from './refs'
import { useScrollProgress } from './documentScroll'

/** Opacity of a word the scroll has not reached yet. */
const DIM = 0.18
/** How many words fade at once at the leading edge (a soft front rather than a hard cut). */
const SOFTNESS = 3

/** From the paragraph's top at 85% of the window's height to its bottom at 45%. */
const SCRUB_RANGE = (box, viewport) => [box.top - viewport * 0.85, box.top + box.height - viewport * 0.45]

function ScrubWords({ as: Component, text, className, forwardedRef, ...props }) {
  const [ref, setRef] = useOwnRef(forwardedRef)
  const words = useMemo(() => text.split(/\s+/).filter(Boolean), [text])
  const wordRefs = useRef([])
  const shown = useRef([])
  const lastProgress = useRef(null)

  const paint = (progress) => {
    lastProgress.current = progress
    const count = words.length
    const soft = Math.min(SOFTNESS, count)
    const head = progress * (count + soft)
    wordRefs.current.forEach((node, index) => {
      if (!node || index >= count) return
      const opacity = (DIM + (1 - DIM) * Math.min(1, Math.max(0, (head - index) / soft))).toFixed(3)
      if (shown.current[index] === opacity) return
      shown.current[index] = opacity
      node.style.opacity = opacity
    })
  }

  // A new text (a language switch) reuses the word elements: forget what they showed and paint them again.
  useLayoutEffect(() => {
    shown.current = []
    if (lastProgress.current !== null) paint(lastProgress.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `paint` is recreated every render; `words` is the trigger
  }, [words])

  useScrollProgress(ref, SCRUB_RANGE, paint)

  return (
    <Component ref={setRef} className={className} {...props}>
      {/* Screen readers get the sentence once, as written (aria-label is not allowed on a paragraph). */}
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {words.map((word, index) => (
          <Fragment key={index}>
            <span
              ref={(node) => {
                wordRefs.current[index] = node
              }}
              style={{ opacity: DIM }}
            >
              {word}
            </span>
            {index < words.length - 1 ? ' ' : null}
          </Fragment>
        ))}
      </span>
    </Component>
  )
}

/**
 * A paragraph whose words light up as it crosses the window: each word goes from dim (0.18) to full opacity as the
 * paragraph travels from its top at 85% of the window's height to its bottom at 45%, a soft front a few words
 * wide. For one large statement per section (the landing manifesto), not for running text.
 *
 * - Screen readers get the sentence once (a visually hidden copy; the lit words are hidden from them).
 * - Reduced motion and the pre-rendered first paint: the plain paragraph at full strength.
 * - Opacity only, written straight to the word elements on scroll frames (React never re-renders); a word's
 *   contrast at rest is the text colour's own.
 *
 * @param {object} props
 * @param {string} props.text
 * @param {import('react').ElementType} [props.as='p']
 */
export function ScrubText({ as: Component = 'p', text, className, ref: forwardedRef, ...props }) {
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
  return <ScrubWords as={Component} text={content} className={className} forwardedRef={forwardedRef} {...props} />
}

export default ScrubText
