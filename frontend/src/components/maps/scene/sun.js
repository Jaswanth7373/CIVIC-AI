/**
 * Where the sun is over the city (no three.js, unit tested): the 3D view lights the buildings and throws their
 * shadows from the real direction for the chosen time. Low-precision solar formulas (NOAA / Astronomical Almanac),
 * good to a fraction of a degree, which is far finer than a shadow on a map needs.
 *
 * - sunPosition(date, lat, lng) -> `{azimuth, altitude}` in degrees (azimuth clockwise from north)
 * - daylight(date, lat, lng) -> `{sunrise, sunset}` as epoch ms for the solar day around `date`
 * - defaultSunTime(now, day): now in daytime; at night a late-afternoon time, so the 3D view is never unlit
 * - shadowVector(sun): metres of shadow (east, north) per metre of height, capped so dusk does not cover the city
 */
const RAD = Math.PI / 180
const DAY_MS = 86_400_000
const J2000 = Date.UTC(2000, 0, 1, 12)
const HOUR = 3_600_000

export function sunPosition(date, lat, lng) {
  const days = (Number(date) - J2000) / DAY_MS
  const anomaly = (357.529 + 0.98560028 * days) * RAD
  const mean = 280.459 + 0.98564736 * days
  const longitude = (mean + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD
  const tilt = (23.439 - 0.00000036 * days) * RAD
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude))
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude))
  const sidereal = (280.46061837 + 360.98564736629 * days + lng) * RAD
  const hourAngle = sidereal - ascension
  const phi = lat * RAD
  const altitude = Math.asin(Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hourAngle))
  const azimuth = Math.atan2(-Math.sin(hourAngle), Math.tan(declination) * Math.cos(phi) - Math.sin(phi) * Math.cos(hourAngle))
  return { azimuth: ((azimuth / RAD) % 360 + 360) % 360, altitude: altitude / RAD }
}

export function daylight(date, lat, lng) {
  // Solar noon of the local solar day that contains `date` (the equation of time, at most 16 minutes, is ignored:
  // the scan below starts from the horizon either side of it).
  const shift = (lng / 360) * DAY_MS
  const noon = Math.floor((Number(date) + shift) / DAY_MS) * DAY_MS + DAY_MS / 2 - shift
  const crossing = (from, to) => {
    let above = from
    let below = to
    if (sunPosition(below, lat, lng).altitude > 0) return below // midnight sun: the whole half day is light
    if (sunPosition(above, lat, lng).altitude < 0) return above // polar night
    for (let i = 0; i < 22; i += 1) {
      const middle = (above + below) / 2
      if (sunPosition(middle, lat, lng).altitude > 0) above = middle
      else below = middle
    }
    return Math.round(above)
  }
  return { sunrise: crossing(noon, noon - 12 * HOUR), sunset: crossing(noon, noon + 12 * HOUR) }
}

/** Keeps a time inside the usable part of the day (the sun at least a little above the horizon). */
export function clampToDay(time, { sunrise, sunset }, margin = HOUR / 2) {
  const first = Math.min(sunrise + margin, (sunrise + sunset) / 2)
  const last = Math.max(sunset - margin, (sunrise + sunset) / 2)
  return Math.min(Math.max(time, first), last)
}

export function defaultSunTime(now, day) {
  if (now > day.sunrise && now < day.sunset) return clampToDay(now, day)
  return clampToDay(day.sunset - 2 * HOUR, day)
}

export function shadowVector({ azimuth, altitude }, longest = 5) {
  if (altitude <= 0) return [0, 0]
  const length = Math.min(longest, 1 / Math.tan(altitude * RAD))
  return [-Math.sin(azimuth * RAD) * length, -Math.cos(azimuth * RAD) * length]
}
