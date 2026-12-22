/**
 * Remembered map choices, per screen: `civicai.map.<screen>` in localStorage =
 * `{base, matchTheme, threeD, traffic, layers}`. A screen passes its own defaults (analytics screens start on
 * Minimal, the report picker on Default); what the user picks on that screen wins from then on.
 * Storage failures (private mode, quota) are ignored: the map then simply starts with the defaults.
 */
const KEY = 'civicai.map.'

export const DEFAULT_PREFS = Object.freeze({ base: 'roadmap', matchTheme: true, threeD: false, traffic: false, layers: null })

export function readPrefs(screen, defaults = {}) {
  const base = { ...DEFAULT_PREFS, ...defaults }
  if (!screen) return base
  try {
    const stored = JSON.parse(window.localStorage.getItem(KEY + screen) || 'null')
    if (!stored || typeof stored !== 'object') return base
    return {
      base: typeof stored.base === 'string' ? stored.base : base.base,
      matchTheme: typeof stored.matchTheme === 'boolean' ? stored.matchTheme : base.matchTheme,
      threeD: typeof stored.threeD === 'boolean' ? stored.threeD : base.threeD,
      traffic: typeof stored.traffic === 'boolean' ? stored.traffic : base.traffic,
      layers: Array.isArray(stored.layers) ? stored.layers.filter((id) => typeof id === 'string') : base.layers,
    }
  } catch {
    return base
  }
}

export function writePrefs(screen, prefs) {
  if (!screen) return
  try {
    window.localStorage.setItem(KEY + screen, JSON.stringify(prefs))
  } catch {
    // Storage unavailable: the choice lasts for this page view only.
  }
}
