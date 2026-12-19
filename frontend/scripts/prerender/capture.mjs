/**
 * Takes the snapshots of the public pages that phones first paint from (docs/PERFORMANCE.md) and writes
 * src/shell/shells.generated.json. Run it after changing a public page, then build again:
 *
 *   npm run build
 *   npm run prerender               (writes the snapshots)
 *   npm run prerender -- --check    (exit code 1 when a snapshot no longer matches its page)
 *   npm run build                   (puts the new snapshots into dist)
 *
 * Serves dist with `vite preview` on a free port and opens each page in the installed Edge (PW_CHANNEL=chrome for
 * Chrome) at phone size: signed out, English, default theme (system, rendered light). API requests are left unanswered, so a snapshot shows
 * the page's loading state for live data (never numbers that would go stale). The page is rendered the way the
 * app renders it when it takes over from a snapshot (data-shell-handoff: final states, no entrances), and:
 * - each 3D still (StreetPoster's <picture>) becomes an empty slot that the first-paint script fills for the
 *   device (theme, wide or tall);
 * - the "Play 3D" button is left out (the app adds it where it applies; it floats, so nothing moves).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { SHELL_ROUTES, SHELL_VIEWPORT } from './routes.js'

const FRONTEND = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..')
export const SHELLS_FILE = resolve(FRONTEND, 'src/shell/shells.generated.json')

/** Opens one page and returns the markup of #root as the snapshot. */
async function snapshot(context, baseURL, path) {
  const page = await context.newPage()
  try {
    await page.goto(new URL(path, baseURL).href, { waitUntil: 'load' })
    await page.waitForSelector('#root h1', { state: 'attached', timeout: 30000 })
    await page.waitForFunction(() => !document.querySelector('[data-page-loader]'), null, { timeout: 30000 })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(1500)
    return await page.evaluate(() => {
      const root = document.getElementById('root').cloneNode(true)
      root.querySelectorAll('[data-scene-play]').forEach((node) => node.remove())
      root.querySelectorAll('img[data-poster]').forEach((img) => {
        const picture = img.closest('picture')
        const source = picture.querySelector('source')
        const slot = document.createElement('picture')
        slot.setAttribute('data-shell-poster', img.dataset.poster.split('-')[0])
        if (source?.sizes) slot.setAttribute('data-sizes', source.sizes)
        if (img.getAttribute('fetchpriority') === 'high') slot.setAttribute('data-priority', '')
        picture.replaceWith(slot)
      })
      return root.innerHTML
    })
  } finally {
    await page.close()
  }
}

/**
 * Snapshots every page of routes.js from the app served at `baseURL`. Returns { path: { html } }.
 * `browser` may be passed in (the visual tests do); otherwise one is launched.
 */
export async function captureShells({ baseURL, browser: given } = {}) {
  const browser = given ?? (await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' }))
  try {
    const context = await browser.newContext({
      viewport: SHELL_VIEWPORT,
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      locale: 'en-IN',
      reducedMotion: 'no-preference',
      // A first-time visitor's theme is "system": light here, so the header shows the default theme icon.
      colorScheme: 'light',
    })
    await context.addInitScript(() => {
      window.__civicaiNoShell = true
      document.documentElement.setAttribute('data-shell-handoff', window.location.pathname.replace(/\/+$/, '') || '/')
      localStorage.removeItem('civicai.theme')
      localStorage.setItem('civicai:language', 'en')
      localStorage.removeItem('civicai.access')
      localStorage.removeItem('civicai.refresh')
      const battery = { charging: true, level: 1, addEventListener() {}, removeEventListener() {} }
      Object.defineProperty(navigator, 'getBattery', { value: () => Promise.resolve(battery) })
    })
    // Live data stays in its loading state: API requests are never answered.
    await context.route(/\/api\//, () => {})
    const shells = {}
    for (const route of SHELL_ROUTES) shells[route.path] = { html: await snapshot(context, baseURL, route.path) }
    await context.close()
    return shells
  } finally {
    if (!given) await browser.close()
  }
}

/** Route paths whose stored snapshot differs from `fresh`. */
export function staleShells(fresh, stored = JSON.parse(readFileSync(SHELLS_FILE, 'utf8'))) {
  return SHELL_ROUTES.map((route) => route.path).filter((path) => stored[path]?.html !== fresh[path]?.html)
}

async function main() {
  const check = process.argv.includes('--check')
  const { preview } = await import('vite')
  const server = await preview({ root: FRONTEND, preview: { host: '127.0.0.1', port: 4175, strictPort: false }, logLevel: 'warn' })
  const baseURL = server.resolvedUrls.local[0]
  try {
    const shells = await captureShells({ baseURL })
    if (check) {
      const stale = staleShells(shells)
      if (stale.length) {
        console.error(`Out of date: ${stale.join(', ')}. Run \`npm run prerender\`, then \`npm run build\`.`)
        process.exitCode = 1
      } else console.log('All page snapshots are up to date.')
      return
    }
    writeFileSync(SHELLS_FILE, `${JSON.stringify(shells, null, 1)}\n`)
    for (const [path, { html }] of Object.entries(shells)) console.log(`${path.padEnd(14)} ${(html.length / 1024).toFixed(1)} KB`)
    console.log(`Wrote ${SHELLS_FILE}. Run \`npm run build\` to put them into dist.`)
  } finally {
    await server.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
