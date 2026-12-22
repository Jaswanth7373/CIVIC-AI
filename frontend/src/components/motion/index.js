/**
 * Motion system (cinematic plan section 3): `import { CountUp, TiltCard, DURATION } from '@/components/motion'`.
 *
 * Vocabulary: DURATION, EASE, SPRING, STAGGER, TRANSITION (tokens.js) - the CSS twins live in styles/tokens.css
 * (--dur-*, --ease-*) and the utilities in index.css. docs/DESIGN_SYSTEM.md shows how to use each piece.
 *
 * Components
 * - CountUp            number that counts up once when first seen (one text node; final value with reduced motion)
 * - TiltCard           pointer-tracked 3D tilt + sodium glare for large interactive cards (mouse only)
 * - DrawPath           SVG stroke that draws itself once in view
 * - Stagger/StaggerItem  capped, first-load-only list entrance
 * - RouteTransition    page entrance on pathname change + RouteProgress (lane-line loading bar)
 * - ScrollProgress     lane-line reading progress (landing)
 * - MaskReveal / RevealHeading  display-heading line reveals (landing and public pages only)
 * - SmoothScroll       Lenis wheel smoothing (PublicLayout only; mouse/trackpad, off with reduced motion)
 * - installMagnetic    (magnetic.js, called once in main.jsx) primary/accent buttons lean toward the mouse
 *
 * Cinematic primitives (public pages; docs/CINEMATIC_UI.md "Foundation API"). Each renders its final, static form
 * with reduced motion and over the pre-rendered first paint, and works without IntersectionObserver / matchMedia /
 * ResizeObserver (jsdom):
 * - PinnedScene + usePinProgress / usePinState   sticky stage in a tall wrapper, scroll progress 0..1
 * - ScrubText          words light up as the paragraph crosses the window
 * - RevealText         words rise out of a mask on first view
 * - Parallax           content drifts along Y as it crosses the window
 * - Marquee            endless CSS row with a pause button
 * - HorizontalTrack    pinned sideways row of panels (stack below 1024px / on touch)
 * - useSpotlight       cursor-following highlight for the `spotlight` utility
 *
 * Start-up weight: framer-motion's scroll tracking (`useScroll`) is imported only by documentScroll.js and
 * elementScrollProgress.js, which only the scroll-linked pieces above import. hooks.js, tokens.js and the rest
 * never reach it, and the bundler drops the barrel's unused exports.
 *
 * Hooks: usePrefersReducedMotion, useFinePointer, useInViewOnce, useScrolled, useElementScrollProgress, useLatestLocation,
 * useRouteLoading.
 */
export { CountUp } from './CountUp'
export { DrawPath } from './DrawPath'
export { HorizontalTrack } from './HorizontalTrack'
export { Marquee } from './Marquee'
export { MaskReveal, RevealHeading } from './MaskReveal'
export { Parallax } from './Parallax'
export { PinnedScene } from './PinnedScene'
export { RevealText } from './RevealText'
export { RouteProgress, RouteTransition } from './RouteTransition'
export { ScrollProgress } from './ScrollProgress'
export { ScrubText } from './ScrubText'
export { SmoothScroll } from './SmoothScroll'
export { Stagger, StaggerItem } from './Stagger'
export { TiltCard } from './TiltCard'
export {
  useFinePointer,
  useInViewOnce,
  useLatestLocation,
  usePrefersReducedMotion,
  useRouteLoading,
  useScrolled,
} from './hooks'
export { useElementScrollProgress } from './elementScrollProgress'
export { usePinProgress, usePinState } from './pinContext'
export { useSpotlight } from './spotlight'
export { DURATION, EASE, SPRING, STAGGER, TRANSITION } from './tokens'
