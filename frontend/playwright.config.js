/**
 * Playwright config for the visual-regression tests (e2e/visual.spec.js) only. The other e2e/*.mjs files are
 * plain scripts run with `node`. The end-to-end tests against the real backend live in the repo's e2e/ folder
 * (pytest).
 *
 *   npm run build
 *   npm run test:visual            (compare against the stored screenshots)
 *   npm run test:visual:update     (accept the current look as the new reference)
 *
 * Serves the production build with `vite preview` on port 4173, so it does not clash with `npm run dev` on 5173.
 * The API is answered from e2e/fixtures/public-api.json, so no backend is needed and the numbers never drift.
 * Uses the installed Edge (no browser download); set PW_CHANNEL=chrome to use Chrome.
 * Screenshots differ slightly between operating systems (font rendering), so each platform keeps its own set.
 */
import { defineConfig } from '@playwright/test'

const PORT = 4173

export default defineConfig({
  testDir: './e2e',
  testMatch: 'visual.spec.js',
  snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{projectName}/{arg}{ext}',
  fullyParallel: true,
  workers: 2,
  retries: 0,
  timeout: 60000,
  reporter: [['list'], ['html', { open: 'never' }]],
  expect: {
    toHaveScreenshot: { maxDiffPixels: 50, animations: 'disabled', caret: 'hide', scale: 'css' },
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: process.env.PW_CHANNEL ?? 'msedge',
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    reducedMotion: 'reduce',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } },
  ],
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: true,
    timeout: 60000,
  },
})
