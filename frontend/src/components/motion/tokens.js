/**
 * CivicAI motion vocabulary: ONE set of durations, easings and springs for the whole app.
 *
 * Everything that moves - framer-motion components and the CSS micro-interactions in index.css (which mirror
 * these values as `--dur-*` / `--ease-*` custom properties) - takes its timing from here, so a menu, a toast,
 * a tab marker and a route change feel like parts of one product rather than a collection of effects.
 *
 * Principles (docs/DESIGN_SYSTEM.md, motion; docs/CINEMATIC_UI.md):
 * - One easing for everything that arrives: expo-out, cubic-bezier(0.16, 1, 0.3, 1). Nothing bounces (the springs
 *   below settle with at most a whisper of overshoot).
 * - Durations: 160 ms small things, 320 ms panels, 700 ms signature moments, 900 ms cinematic reveals (public
 *   pages only). Animate transform and opacity only. Content is readable at once: motion never holds text back.
 * - Entrances decelerate (they arrive), exits accelerate (they leave) and are shorter than entrances.
 * - Indicators (tab underline, sidebar marker, tab-bar dot) move on a short spring with a whisper of bounce:
 *   fast, and finished when they look finished (duration-bounded springs, no long creeping tail).
 * - Floating layers (menus, popovers, toasts) use a light spring with a whisper of overshoot, so they feel
 *   physical without bouncing.
 * - Reduced motion: every consumer renders its final state (see hooks.js `usePrefersReducedMotion`).
 */

/**
 * Durations in seconds (framer-motion units). CSS twins --dur-fast / --dur-base / --dur-slow / --dur-cinematic in
 * styles/tokens.css: fast 160 ms (hover, checks, exits), base 320 ms (menus, dialogs, route changes, lists),
 * slow 700 ms (the few signature moments), cinematic 900 ms (scroll reveals on public pages). `instant`,
 * `reveal` and `count` are special cases, named for them.
 */
export const DURATION = Object.freeze({
  /** Press feedback. */
  instant: 0.09,
  fast: 0.16,
  base: 0.32,
  slow: 0.7,
  /** Word and line reveals on public pages (RevealText). */
  cinematic: 0.9,
  /** Route entrance (= base). */
  route: 0.32,
  /** Display-heading line reveal (public pages only). */
  reveal: 0.8,
  /** CountUp: long enough to read as counting, short enough not to make anyone wait for a number. */
  count: 1.1,
})

/**
 * Easings (framer-motion arrays). `expo` (expo-out: fast start, long soft landing) is the house curve; `standard`
 * and `enter` are the same curve under their older names. `inOut` moves between two resting states; `exit`
 * accelerates away and is used only for leaving elements. CSS twins: --ease-expo (= --ease-standard),
 * --ease-move, --ease-exit, --ease-spring.
 */
export const EASE = Object.freeze({
  expo: [0.16, 1, 0.3, 1],
  standard: [0.16, 1, 0.3, 1],
  enter: [0.16, 1, 0.3, 1],
  exit: [0.4, 0, 1, 1],
  inOut: [0.65, 0, 0.35, 1],
  /** Number counters: fast start, long readable tail. */
  count: [0.12, 0.8, 0.2, 1],
})

/** Springs (framer-motion transition objects). */
export const SPRING = Object.freeze({
  /** Active indicators that slide between items (tabs, sidebar, mobile tab bar, nav underline). */
  indicator: Object.freeze({ type: 'spring', duration: 0.34, bounce: 0.12 }),
  /** Menus, popovers, toasts: a light spring with a hint of overshoot. */
  pop: Object.freeze({ type: 'spring', stiffness: 480, damping: 32, mass: 0.8 }),
  /**
   * Dialogs and side panels: a duration-bounded spring with no bounce. (A stiffness/damping spring that is
   * critically damped creeps over its last few pixels for a long time - an edge-anchored drawer would look
   * like it is still drifting in.)
   */
  panel: Object.freeze({ type: 'spring', duration: 0.36, bounce: 0 }),
  /** Small delights: a check chip, an icon swap. */
  bouncy: Object.freeze({ type: 'spring', stiffness: 600, damping: 22, mass: 0.7 }),
  /** Pointer-tracked tilt (useSpring options). */
  tilt: Object.freeze({ stiffness: 240, damping: 24, mass: 0.6 }),
  /** Scroll-linked smoothing (useSpring options). */
  scroll: Object.freeze({ stiffness: 220, damping: 40, restDelta: 0.0005 }),
})

/** List entrances: delay between items and how many items animate at most (the rest appear with the last). */
export const STAGGER = Object.freeze({ step: 0.045, max: 8 })

/** Common transitions, ready to spread into `transition` props. */
export const TRANSITION = Object.freeze({
  fade: Object.freeze({ duration: DURATION.base, ease: EASE.standard }),
  route: Object.freeze({ duration: DURATION.route, ease: EASE.standard }),
  exit: Object.freeze({ duration: DURATION.fast, ease: EASE.exit }),
})
