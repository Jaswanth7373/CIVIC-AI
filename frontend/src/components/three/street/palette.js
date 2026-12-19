/**
 * Lighting of the street (sRGB hex + scalars, no three.js). Day = the light theme: late-morning sun from the
 * south-east, warm key, soft sky fill, the app's warm off-white behind the diorama. Night = the dark theme: a
 * cool moonlit fill, a blue rim, sodium and LED streetlights, lit windows, a damp road that catches the lamps.
 * The scene blends between the two (`night` 0..1) when the theme changes, so the switch is a dusk, not a cut.
 */
export const DAY = Object.freeze({
  background: '#EDE6DA',
  fog: '#EDE6DA',
  key: '#FFE6C2',
  keyIntensity: 1.55,
  rim: '#BCD3EA',
  rimIntensity: 0.45,
  hemiSky: '#DCE6EE',
  hemiGround: '#B59C7C',
  hemiIntensity: 0.42,
  environment: 0.28,
  asphalt: '#4A4D4F',
  asphaltRoughness: 0.88,
  footpath: '#B9B2A6',
  plinth: '#8D7357',
  plinthTop: '#A58B6B',
  windowGlow: 0,
  lampGlow: 0,
  exposure: 0.62,
  contrast: 0.36,
  saturation: 1.02,
  vignette: 0.32,
  shadowTint: [-0.006, 0.0, 0.016],
  highlightTint: [0.02, 0.012, -0.012],
  vignetteColor: [0.26, 0.22, 0.18],
})

export const NIGHT = Object.freeze({
  background: '#0E1217',
  fog: '#0E1217',
  key: '#8FA6C8',
  keyIntensity: 0.32,
  rim: '#5A7CB0',
  rimIntensity: 0.7,
  hemiSky: '#29364A',
  hemiGround: '#1A1612',
  hemiIntensity: 0.32,
  environment: 0.08,
  asphalt: '#2A2D31',
  asphaltRoughness: 0.42, // a damp road after rain: lamps streak in it
  footpath: '#5F5B55',
  plinth: '#3A2F25',
  plinthTop: '#4A3D30',
  windowGlow: 1,
  lampGlow: 1,
  exposure: 0.7,
  contrast: 0.32,
  saturation: 1.04,
  vignette: 0.6,
  shadowTint: [-0.014, 0.018, 0.034],
  highlightTint: [0.042, 0.016, -0.03],
  vignetteColor: [0.02, 0.03, 0.045],
})

export const LAMP_COLOR = '#FFB65C'
export const WINDOW_COLOR = '#FFCF8A'
/**
 * Bloom per tier (night values; by day the threshold rises and the strength falls - see bloomFor): only lamps,
 * windows and the issue highlights pass the threshold.
 */
export const BLOOM = Object.freeze({
  high: Object.freeze({ strength: 0.7, radius: 0.5, threshold: 0.9 }),
  medium: Object.freeze({ strength: 0.6, radius: 0.45, threshold: 0.92 }),
  low: Object.freeze({ strength: 0, radius: 0, threshold: 1 }),
})

/** Bloom threshold and strength for the current light: by day only the brightest highlights glow. */
export function bloomFor(tierBloom, night) {
  return {
    threshold: tierBloom.threshold + (1 - night) * 0.9,
    strength: tierBloom.strength * (0.45 + 0.55 * night),
  }
}
