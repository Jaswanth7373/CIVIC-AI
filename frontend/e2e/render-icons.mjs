/**
 * Renders the PWA / home-screen PNG icons from src/assets/logo-mark.svg (node e2e/render-icons.mjs).
 * Maskable icons keep the mark inside the 80% safe zone on a full-bleed green background.
 */
import { readFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const svg = readFileSync(new URL('../src/assets/logo-mark.svg', import.meta.url), 'utf8')
const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
const ICONS = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-192.png', 192, true],
  ['icon-maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, true],
]

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' })
try {
  for (const [name, size, maskable] of ICONS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } })
    const inner = maskable ? Math.round(size * 0.72) : size
    await page.setContent(
      `<body style="margin:0;display:grid;place-items:center;width:${size}px;height:${size}px;background:${maskable ? '#0F6B4F' : 'transparent'}">` +
        `<img src="${dataUrl}" width="${inner}" height="${inner}"></body>`,
    )
    await page.screenshot({ path: new URL(`../public/icons/${name}`, import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), omitBackground: !maskable })
    await page.close()
    console.log(name, size)
  }
} finally {
  await browser.close()
}
