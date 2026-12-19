/**
 * Browser entry point.
 *
 * CSS order matters: Leaflet's stylesheets are imported BEFORE index.css so CivicAI's map overrides
 * (theme-aware container background, popup colours, dark tiles) win the cascade even though map components
 * are lazy-loaded later.
 */
// Self-hosted fonts (no request to a font CDN). Each file has a unicode-range, so the browser downloads the
// Devanagari or Telugu files only when Hindi or Telugu text is on screen; font-display is swap.
import '@fontsource-variable/bricolage-grotesque/wght.css'
import '@fontsource-variable/noto-sans/wght.css'
import '@fontsource-variable/noto-sans-telugu/wght.css'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import './index.css'
import { StrictMode, startTransition } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { installMagnetic } from './components/motion/magnetic'
import { preloadPublicPage } from './routes/publicPages'
import { restoreShellInput } from './shell/handoff'

function mount() {
  const container = document.getElementById('root')
  // The first render runs as a transition, so React renders in short slices and the browser can answer input in
  // between (one long task on a slow phone otherwise).
  const render = () =>
    startTransition(() => {
      createRoot(container).render(
        <StrictMode>
          <App />
        </StrictMode>,
      )
    })
  // A pre-rendered first paint is on screen (phones, public pages; see docs/PERFORMANCE.md): load the page's code
  // first, so React replaces the static copy with the live page in one step, never with a loading screen.
  // What the visitor typed into the static copy is put into the live page once React has replaced it.
  if (container.hasAttribute('data-shell')) {
    preloadPublicPage(window.location.pathname)
      .then(render, render)
      .then(() => restoreShellInput(container))
  } else render()
}

// The startup script in index.html adds this module from <head>, so it can run before <body> is parsed.
if (document.getElementById('root')) mount()
else document.addEventListener('DOMContentLoaded', mount, { once: true })

installMagnetic()

/*
 * PWA: register the service worker in production builds only. In development it would cache Vite's dev
 * modules and fight hot reloading. `updateViaCache: 'none'` makes the browser always re-check /sw.js, so a
 * new deployment is picked up on the next visit.
 */
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch((error) => {
      console.warn('CivicAI: service worker registration failed', error)
    })
  })
}
