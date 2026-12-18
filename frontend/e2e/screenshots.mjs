/**
 * Screenshots of every main screen for before/after comparison of the redesign.
 *
 *   node e2e/screenshots.mjs <out-dir> [--motion] [--only=citizen-dashboard,public-login] [--viewport=desktop] [--dark]
 *
 * Needs the backend on :8000 with the demo data (`python manage.py seed_demo`) and the frontend on :5173
 * (`npm run dev`). Uses the Edge already installed on Windows (no browser download); set PW_CHANNEL=chrome to
 * use Chrome. Signs in through the API and stores the tokens the way AuthContext does. By default
 * `prefers-reduced-motion` is on so the shots are stable (3D scenes show their still image); `--motion` keeps
 * live 3D. Writes `<out>/<viewport>/<role>-<name>.png`.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const APP = process.env.APP_URL ?? 'http://127.0.0.1:5173'
const API = process.env.API_URL ?? 'http://127.0.0.1:8000/api'
const out = process.argv[2]
if (!out) throw new Error('usage: node e2e/screenshots.mjs <out-dir> [--motion]')
const motion = process.argv.includes('--motion')
const theme = process.argv.includes('--dark') ? 'dark' : 'light'
const argValue = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
const only = argValue('only')?.split(',')
const onlyViewport = argValue('viewport')

const ACCOUNTS = {
  citizen: { email: 'citizen@civicai.local', password: 'Citizen@12345' },
  officer: { email: 'roads.officer1@civicai.local', password: 'Officer@12345' },
  admin: { email: 'admin@civicai.local', password: 'Admin@12345' },
}

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
}

async function login(role) {
  const res = await fetch(`${API}/auth/login/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ACCOUNTS[role]),
  })
  if (!res.ok) throw new Error(`login ${role}: ${res.status}`)
  return res.json()
}

async function firstId(tokens, path) {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${tokens.access}` } })
  const data = await res.json()
  return (data.results ?? data)[0]?.id
}

async function pagesFor(role, tokens) {
  if (role === 'public') {
    return [['landing', '/'], ['how-it-works', '/how-it-works'], ['features', '/features'], ['about', '/about'],
      ['contact', '/contact'], ['login', '/login'], ['register', '/register'], ['not-found', '/nope']]
  }
  const shared = [['notifications', `/${role}/notifications`], ['profile', `/${role}/profile`]]
  if (role === 'citizen') {
    const id = await firstId(tokens, '/complaints/?page_size=1')
    return [['dashboard', '/citizen/dashboard'], ['report', '/citizen/report'], ['complaints', '/citizen/complaints'],
      ['detail', `/citizen/complaints/${id}`], ['track', `/citizen/complaints/${id}/track`],
      ['feedback', '/citizen/feedback'], ...shared]
  }
  if (role === 'officer') {
    const id = await firstId(tokens, '/complaints/?page_size=1')
    return [['dashboard', '/officer/dashboard'], ['complaints', '/officer/complaints'],
      ['detail', `/officer/complaints/${id}`], ['resolve', `/officer/complaints/${id}/resolve`], ...shared]
  }
  const id = await firstId(tokens, '/complaints/?page_size=1')
  return [['dashboard', '/admin/dashboard'], ['complaints', '/admin/complaints'], ['detail', `/admin/complaints/${id}`],
    ['duplicates', '/admin/duplicates'], ['users', '/admin/users'], ['officers', '/admin/officers'],
    ['departments', '/admin/departments'], ['ai-analytics', '/admin/ai-analytics'], ['hotspots', '/admin/hotspots'],
    ['feedback', '/admin/feedback'], ['reports', '/admin/reports'], ['settings', '/admin/settings'],
    ['audit-logs', '/admin/audit-logs'], ...shared]
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' })
try {
  for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
    if (onlyViewport && vpName !== onlyViewport) continue
    const dir = join(out, vpName)
    mkdirSync(dir, { recursive: true })
    for (const role of ['public', 'citizen', 'officer', 'admin']) {
      if (only && !only.some((o) => o.startsWith(`${role}-`))) continue
      const tokens = role === 'public' ? null : await login(role)
      const context = await browser.newContext({ ...vp, reducedMotion: motion ? 'no-preference' : 'reduce', colorScheme: theme })
      await context.addInitScript((t) => {
        window.localStorage.setItem('civicai.theme', t[1])
        if (t[0]) {
          window.localStorage.setItem('civicai.access', t[0].access)
          window.localStorage.setItem('civicai.refresh', t[0].refresh)
        }
      }, [tokens, theme])
      const page = await context.newPage()
      for (const [name, path] of await pagesFor(role, tokens)) {
        if (only && !only.includes(`${role}-${name}`)) continue
        await page.goto(APP + path, { waitUntil: 'networkidle' }).catch(() => {})
        await page.waitForTimeout(1500)
        await page.screenshot({ path: join(dir, `${role}-${name}.png`), fullPage: true })
        console.log(`${vpName} ${role}-${name}`)
      }
      await context.close()
    }
  }
} finally {
  await browser.close()
}
