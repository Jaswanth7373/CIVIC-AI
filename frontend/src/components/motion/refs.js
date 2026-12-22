/**
 * Small ref helpers for the motion components, which keep their own ref to an element and also pass the element
 * to a `ref` given by the page (React 19: `ref` is an ordinary prop).
 */
import { useCallback, useRef } from 'react'

/** Gives `node` to a callback ref or an object ref (or does nothing without one). */
export function assignRef(ref, node) {
  if (typeof ref === 'function') ref(node)
  else if (ref) ref.current = node
}

/**
 * An object ref for the component's own use plus a callback ref that fills it and the page's `forwardedRef`.
 * `const [ref, setRef] = useOwnRef(forwardedRef)` then `<div ref={setRef}>`.
 */
export function useOwnRef(forwardedRef) {
  const ref = useRef(null)
  const setRef = useCallback(
    (node) => {
      ref.current = node
      assignRef(forwardedRef, node)
    },
    [forwardedRef],
  )
  return [ref, setRef]
}
