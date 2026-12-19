/**
 * Measures the street scene in the dev harness on this machine's GPU: frame rate over 5 s of the live loop,
 * triangles and draw calls per frame (all passes), GPU memory objects. Desktop numbers only.
 *   node e2e/scene-perf.mjs "<query>" [width] [height] [dpr]
 */
import { chromium } from '@playwright/test'

const [query = 'stage=hero', width = '1440', height = '900', dpr = '1'] = process.argv.slice(2)
const port = process.env.PORT ?? '5173'
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-frame-rate-limit'] })
const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) } })
await page.goto(`http://localhost:${port}/scripts/three/harness.html?${query}&dpr=${dpr}`)
await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 60000 })
await page.waitForTimeout(1500)
const result = await page.evaluate(
  () =>
    new Promise((resolve) => {
      const times = []
      let last = performance.now()
      const start = last
      const tick = (now) => {
        times.push(now - last)
        last = now
        if (now - start < 5000) requestAnimationFrame(tick)
        else {
          times.sort((a, b) => a - b)
          const avg = times.reduce((a, b) => a + b, 0) / times.length
          resolve({ fps: Math.round(1000 / avg), p95ms: Math.round(times[Math.floor(times.length * 0.95)] * 10) / 10, frames: times.length, stats: window.__sceneStats })
        }
      }
      requestAnimationFrame(tick)
    }),
)
console.log(JSON.stringify({ query, width, height, dpr, ...result }))
await browser.close()
