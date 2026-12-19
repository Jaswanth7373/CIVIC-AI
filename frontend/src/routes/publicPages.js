/**
 * The public pages, code-split and preloadable (lazyWithPreload). App.jsx routes to them; main.jsx preloads the
 * page of the current URL before React takes over from the page's static first paint, so the hand-over never
 * passes through a loading screen.
 *
 * The keys are the URL paths that have a pre-rendered first paint (scripts/prerender/routes.js lists the same
 * paths with their page modules).
 */
import { lazyWithPreload } from '@/utils/lazyWithPreload'

export const PUBLIC_PAGES = Object.freeze({
  '/': lazyWithPreload(() => import('@/pages/public/LandingPage')),
  '/about': lazyWithPreload(() => import('@/pages/public/AboutPage')),
  '/how-it-works': lazyWithPreload(() => import('@/pages/public/HowItWorksPage')),
  '/contact': lazyWithPreload(() => import('@/pages/public/ContactPage')),
  '/login': lazyWithPreload(() => import('@/pages/public/LoginPage')),
  '/register': lazyWithPreload(() => import('@/pages/public/RegisterPage')),
})

/** Starts loading the page for `pathname` (resolves at once for any other path). */
export function preloadPublicPage(pathname) {
  const path = String(pathname || '/').replace(/\/+$/, '') || '/'
  return PUBLIC_PAGES[path]?.preload() ?? Promise.resolve()
}
