/**
 * Lighting of the street (sRGB hex + scalars, no three.js). The scene blends between the two (`night` 0..1) when
 * the theme changes, so the switch is a dusk or a dawn, not a cut.
 *
 * Day = the light theme, a warm golden hour: a low sun from the west rakes along the street (long shadows across
 * the road, the west walls glowing), a cool sky fills the shade, and the diorama floats in a warm haze that is
 * brightest towards the sun. Dust drifts in the light.
 * Night = the dark theme: a cool moon high behind the street, a deep blue sky with a faint sodium glow along the
 * horizon and the lights of a city far below, sodium and LED streetlights with pools on a damp road, lit windows.
 * Only lamps, windows and the issue highlights pass the bloom threshold (and only on the tiers that bloom).
 *
 * Directions are unit-ish vectors from the street towards the light (normalised by the scene).
 */
export const DAY = Object.freeze({
  // sky dome: zenith, the horizon band, the haze below the horizon the diorama floats in, and the sun
  skyZenith: '#7F9DC0',
  skyHorizon: '#FFD7A6',
  skyGround: '#E8D3BC',
  sunColor: '#FFB45F',
  sunGlow: 0.85,
  sunDisc: 1,
  stars: 0,
  cityLights: 0,
  background: '#EDDCC6',
  fog: '#F2D6B4',
  fogNear: 95,
  fogFar: 320,
  key: '#FFBA7A',
  keyIntensity: 2.6,
  keyDirection: Object.freeze([-0.66, 0.32, 0.68]),
  rim: '#A9C3E6',
  rimIntensity: 0.6,
  rimDirection: Object.freeze([0.55, 0.42, -0.72]),
  hemiSky: '#CFDCEA',
  hemiGround: '#B88E62',
  hemiIntensity: 0.52,
  environment: 0.3,
  asphalt: '#4A4D4F',
  asphaltRoughness: 0.86,
  windowGlow: 0,
  lampGlow: 0,
  dust: '#FFE2B0',
  exposure: 0.64,
  contrast: 0.34,
  saturation: 1.06,
  vignette: 0.34,
  shadowTint: Object.freeze([-0.012, 0.004, 0.022]),
  highlightTint: Object.freeze([0.034, 0.014, -0.022]),
  vignetteColor: Object.freeze([0.3, 0.2, 0.13]),
})

export const NIGHT = Object.freeze({
  skyZenith: '#03060D',
  skyHorizon: '#1A2537',
  skyGround: '#070A11',
  sunColor: '#BFD3F5',
  sunGlow: 0.18,
  sunDisc: 0.55,
  stars: 1,
  cityLights: 1,
  background: '#0B0F16',
  fog: '#101827',
  fogNear: 85,
  fogFar: 300,
  key: '#93AAD0',
  keyIntensity: 0.42,
  keyDirection: Object.freeze([0.5, 0.72, 0.48]),
  rim: '#5A7CB0',
  rimIntensity: 0.72,
  rimDirection: Object.freeze([-0.5, 0.4, -0.76]),
  hemiSky: '#33465F',
  hemiGround: '#1A1612',
  hemiIntensity: 0.5,
  environment: 0.08,
  asphalt: '#2A2D31',
  asphaltRoughness: 0.42, // a damp road after rain: lamps streak in it
  windowGlow: 1,
  lampGlow: 1,
  dust: '#FFD08A',
  exposure: 0.72,
  contrast: 0.32,
  saturation: 1.05,
  vignette: 0.6,
  shadowTint: Object.freeze([-0.014, 0.016, 0.038]),
  highlightTint: Object.freeze([0.044, 0.016, -0.03]),
  vignetteColor: Object.freeze([0.018, 0.026, 0.044]),
})

export const LAMP_COLOR = '#FFB65C'
export const WINDOW_COLOR = '#FFCF8A'
/** The warm glow of the city lights far below the diorama at night (sky shader). */
export const CITY_GLOW = '#FF9F55'
/**
 * Bloom per tier (night values; by day the threshold rises and the strength falls - see bloomFor): only lamps,
 * windows and the issue highlights pass the threshold.
 */
export const BLOOM = Object.freeze({
  high: Object.freeze({ strength: 0.7, radius: 0.5, threshold: 0.9 }),
  medium: Object.freeze({ strength: 0.6, radius: 0.45, threshold: 0.92 }),
  low: Object.freeze({ strength: 0, radius: 0, threshold: 1 }),
})

/**
 * Bloom threshold and strength for the current light: by day only the brightest highlights glow. Writes into
 * `out` when given (the render loop allocates nothing).
 */
export function bloomFor(tierBloom, night, out = {}) {
  out.threshold = tierBloom.threshold + (1 - night) * 0.9
  out.strength = tierBloom.strength * (0.45 + 0.55 * night)
  return out
}

/**
 * Ambient particles per tier (a share of the tier's particle budget, useSceneQuality TIER_SETTINGS.particles):
 * dust motes in the evening light, moths around the streetlights at night. None on the low tier.
 */
export const PARTICLE_SHARE = 0.55
