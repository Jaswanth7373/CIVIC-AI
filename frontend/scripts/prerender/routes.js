/**
 * The pages that get a pre-rendered first paint on phones (docs/PERFORMANCE.md), with the module of each page.
 * Keep in step with src/routes/publicPages.js. The build (vitePlugin.js) writes one HTML file per path; the
 * snapshots come from capture.mjs.
 */
export const SHELL_ROUTES = Object.freeze([
  { path: '/', page: 'src/pages/public/LandingPage.jsx' },
  { path: '/about', page: 'src/pages/public/AboutPage.jsx' },
  { path: '/how-it-works', page: 'src/pages/public/HowItWorksPage.jsx' },
  { path: '/contact', page: 'src/pages/public/ContactPage.jsx' },
  { path: '/login', page: 'src/pages/public/LoginPage.jsx' },
  { path: '/register', page: 'src/pages/public/RegisterPage.jsx' },
])

/** Below this width (CSS px) a visitor gets the pre-rendered first paint: one phone snapshot fits every phone. */
export const SHELL_MAX_WIDTH = 640

/** The width and height the snapshots are taken at (a common phone). */
export const SHELL_VIEWPORT = Object.freeze({ width: 390, height: 844 })
