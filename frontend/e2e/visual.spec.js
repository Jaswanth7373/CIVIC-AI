/**
 * Visual regression of the public pages (see playwright.config.js for how to run it).
 *
 * Stable by construction: prefers-reduced-motion is on, so no entrance or photo drift is mid-flight; the API is answered from a fixture; the clock is fixed; the battery
 * reads as charging, so the low-battery rule cannot change what is shown.
 */
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

const API = JSON.parse(readFileSync(new URL('./fixtures/public-api.json', import.meta.url), 'utf8'))

const PAGES = [
  { name: 'landing', path: '/', heading: /./, themes: ['light', 'dark'], full: true },
  { name: 'how-it-works', path: '/how-it-works', heading: /how/i, full: true },
  { name: 'about', path: '/about', heading: /about/i, full: true },
  { name: 'contact', path: '/contact', heading: /contact/i, full: true },
  { name: 'login', path: '/login', heading: /log in|welcome/i, themes: ['light', 'dark'] },
  { name: 'register', path: '/register', heading: /./ },
  { name: 'not-found', path: '/no-such-page', heading: /./ },
]

async function prepare(page, theme) {
  await page.clock.setFixedTime(new Date('2026-12-01T10:30:00+05:30'))
  await page.addInitScript((value) => {
    window.localStorage.setItem('civicai.theme', value)
    const battery = { charging: true, level: 1, addEventListener() {}, removeEventListener() {} }
    Object.defineProperty(navigator, 'getBattery', { value: () => Promise.resolve(battery) })
  }, theme)
  await page.route(/:8000\/api\//, async (route) => {
    const origin = route.request().headers().origin ?? '*'
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const key = new URL(route.request().url()).pathname.replace(/^\/api\//, '')
    if (!(key in API)) return route.fulfill({ status: 404, headers, json: { detail: 'Not in the fixture' } })
    return route.fulfill({ status: 200, headers, json: API[key] })
  })
}

/** Scrolls through the page so lazy images and in-view reveals have run, then waits for every image. */
async function settle(page) {
  await page.evaluate(async () => {
    // Lazy images far from the viewport may never be requested after the scroll returns to the top, and would
    // then load during the full-page capture (a different picture on every run): ask for all of them now.
    for (const img of document.querySelectorAll('img[loading="lazy"]')) img.loading = 'eager'
    // The full-page capture resizes the page; decoded in step with the paint, a picture cannot be missing from it.
    for (const img of document.images) img.decoding = 'sync'
    const step = Math.max(200, window.innerHeight * 0.8)
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y)
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    window.scrollTo(0, 0)
  })
  await page.waitForLoadState('networkidle')
  await page.evaluate(async () => {
    await document.fonts.ready
    // Only images that are not hidden (a lazy image inside a display:none branch never loads), and at most 5 s.
    // checkVisibility, not getClientRects: an image in a band the browser has not laid out yet (content-visibility:
    // auto) has no boxes but is still about to paint in the full-page capture.
    const pending = [...document.images]
      .filter((img) => !img.complete && (img.checkVisibility ? img.checkVisibility() : img.getClientRects().length > 0))
      .map((img) => new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true })
        img.addEventListener('error', resolve, { once: true })
      }))
    await Promise.race([Promise.all(pending), new Promise((resolve) => setTimeout(resolve, 5000))])
  })
  await page.waitForTimeout(300)
}

for (const entry of PAGES) {
  for (const theme of entry.themes ?? ['light']) {
    test(`${entry.name} (${theme})`, async ({ page }) => {
      await prepare(page, theme)
      await page.goto(entry.path)
      await expect(page.getByRole('heading', { level: 1, name: entry.heading }).first()).toBeVisible()
      await settle(page)
      // The first screen, photos included.
      await expect(page).toHaveScreenshot(`${entry.name}-${theme}.png`)
      if (entry.full) {
        // The whole page. Taking it resizes the page, and a still that re-measures its box can repaint mid-capture,
        // so the photos are masked here (they are compared in the first-screen shot).
        await expect(page).toHaveScreenshot(`${entry.name}-${theme}-full.png`, {
          fullPage: true,
          timeout: 20000,
          mask: [page.locator('img[data-photo]')],
        })
      }
    })
  }
}
