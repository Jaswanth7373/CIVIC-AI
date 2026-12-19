/**
 * Captures the dev scene harness (scripts/three/harness.html) with the installed Edge, using the GPU.
 *   node e2e/scene-shot.mjs <out.png> "<query>" [width] [height] [--wait=ms]
 * The dev server must be running (npm run dev, default port 5173; PORT env overrides).
 */
import { chromium } from '@playwright/test'

const [out, query = '', width = '1440', height = '900'] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const wait = Number((process.argv.find((a) => a.startsWith('--wait=')) ?? '--wait=600').split('=')[1])
const port = process.env.PORT ?? '5173'
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
await page.goto(`http://localhost:${port}/scripts/three/harness.html?${query}`)
await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 60000 })
await page.waitForTimeout(wait)
const renderer = await page.evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2')
  const ext = gl?.getExtension('WEBGL_debug_renderer_info')
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown'
})
await page.screenshot({ path: out, omitBackground: query.includes('object=') })
console.log(JSON.stringify({ out, renderer, errors }))
await browser.close()
