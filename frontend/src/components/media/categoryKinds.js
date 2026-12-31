/**
 * Category name / slug -> the kind whose photograph stands for it (CategoryObject; no three.js). Seeded categories
 * map by slug; other names by a keyword in them; anything else gets 'other' (a street of parked autos).
 */
export const KINDS = Object.freeze(['pothole', 'garbage', 'drainage', 'streetlight', 'water_leak', 'open_manhole', 'road_crack', 'fallen_tree', 'other'])

const ALIASES = {
  pothole: 'pothole',
  potholes: 'pothole',
  garbage: 'garbage',
  waste: 'garbage',
  sanitation: 'garbage',
  drainage: 'drainage',
  drain: 'drainage',
  sewage: 'drainage',
  streetlight: 'streetlight',
  street_light: 'streetlight',
  light: 'streetlight',
  water_leak: 'water_leak',
  water: 'water_leak',
  leak: 'water_leak',
  open_manhole: 'open_manhole',
  manhole: 'open_manhole',
  road_crack: 'road_crack',
  crack: 'road_crack',
  fallen_tree: 'fallen_tree',
  tree: 'fallen_tree',
}

/** The kind for a category name or slug ('Street Light' -> 'streetlight', 'Water Leak' -> 'water_leak'). */
export function objectKind(name) {
  const key = String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]+/g, '_')
    .replace(/^_|_$/g, '')
  if (KINDS.includes(key)) return key
  if (ALIASES[key]) return ALIASES[key]
  const word = Object.keys(ALIASES).find((alias) => key.includes(alias))
  return word ? ALIASES[word] : 'other'
}
