/**
 * Helpers for the landing page's live AI demo (POST /api/ai/demo/, public, nothing is stored).
 *
 * - `SAMPLE_PHOTOS` / `sampleFile()`: the bundled sample photos a visitor can send from the demo dialog.
 * - `retryAfterSeconds(error)` reads how long a rate-limited (429) visitor has to wait.
 * - `routeFor(categories, category)` resolves the department a category is routed to, from the public
 *   /categories/ list (CategoryOut carries `department_detail` and `effective_sla_hours`).
 */

/** Sample photos visitors can send from the "Try your own photo" dialog (public/samples/). */
export const SAMPLE_PHOTOS = Object.freeze([
  { id: 'garbage', label: 'Garbage dump', src: '/samples/garbage.jpg', filename: 'garbage.jpg' },
  { id: 'open-manhole', label: 'Open manhole', src: '/samples/open-manhole.jpg', filename: 'open-manhole.jpg' },
  { id: 'fallen-tree', label: 'Fallen tree', src: '/samples/fallen-tree.jpg', filename: 'fallen-tree.jpg' },
  { id: 'water-leak', label: 'Water leak', src: '/samples/water-leak.jpg', filename: 'water-leak.jpg' },
])

/** Download a bundled sample photo and wrap it in a File, exactly like a photo the visitor picked. */
export async function sampleFile({ src, filename }) {
  const response = await fetch(src)
  if (!response.ok) throw new Error('The sample photo could not be loaded. Reload the page and try again.')
  const blob = await response.blob()
  return new File([blob], filename, { type: blob.type || 'image/jpeg' })
}

/**
 * Seconds until a rate-limited (HTTP 429) request may be repeated: the Retry-After header when the browser
 * may read it, otherwise the number in DRF's message ("Expected available in 37 seconds."). null when the
 * error is not a rate limit.
 */
export function retryAfterSeconds(error) {
  if (error?.response?.status !== 429) return null
  const header = Number(error.response.headers?.['retry-after'])
  if (Number.isFinite(header) && header > 0) return Math.ceil(header)
  const match = /(\d+)\s*second/i.exec(String(error.response.data?.detail ?? ''))
  return match ? Math.max(1, Number(match[1])) : 60
}

/** The CategoryOut for a CategoryMini / id / slug from the public categories list (or null). */
export function findCategory(categories, category) {
  if (!category || !Array.isArray(categories)) return null
  const id = typeof category === 'object' ? category.id : category
  const slug = typeof category === 'object' ? category.slug : category
  return categories.find((item) => item.id === id || (slug && item.slug === slug)) ?? null
}

/** `{department, secondary, slaHours}` for a category, from the routing data in the categories list. */
export function routeFor(categories, category) {
  const match = findCategory(categories, category)
  if (!match) return { department: null, secondary: null, slaHours: null }
  return {
    department: match.department_detail ?? null,
    secondary: match.secondary_department_detail ?? null,
    slaHours: match.effective_sla_hours ?? match.sla_hours ?? null,
  }
}
