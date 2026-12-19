/**
 * Loads framer-motion's `animate()` (./animate.js) on demand. Kept in its own module: importing it statically must
 * not import `animate` itself, or the code would be back in the first download.
 */
let pending = null

/** Resolves to `{ animate }`; the first call starts the download, later calls reuse it. */
export const loadAnimate = () => (pending ??= import('./animate'))
