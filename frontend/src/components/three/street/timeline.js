/**
 * The street's story and camera, as pure functions of progress (no three.js), shared by the live scene, the
 * poster renderer and the tests.
 *
 * The story runs over progress 0..1 in five beats of 0.2 each - the same five chapters as the landing's
 * "How CivicAI works" (storyChapters.js):
 *   report     a citizen's pin drops on the pothole;
 *   analyze    a survey scan sweeps the street; each issue lights up as the scan crosses it;
 *   prioritize each ring takes its priority colour and a column rises to its priority;
 *   route      a beam rises from each issue in its department's colour, a pulse runs up it;
 *   verify     the issues are fixed one by one (patched, cleared, covered, straightened) and turn green.
 *
 * Stages (what a page asks for): 'story' follows `progress`; 'hero' holds the "detected and prioritised" state
 * with a scan that sweeps now and then; 'calm' (auth pages) and 'card' (dashboard) show a fixed street.
 *
 * Camera (story): each beat is one deliberate shot - kerb height for the report, an orbit while the AI analyses,
 * a crane up as the priorities rise, a near top-down map view for the routing, and a calm settle for the
 * verification. The shots are knots of a centripetal Catmull-Rom spline (the same curve as three's
 * CatmullRomCurve3, written here in plain JS so the tests and the posters use the very same path), sampled by arc
 * length (`getPointAt`): the camera moves at an even speed along it. Progress maps to arc length through a
 * monotone cubic, so the camera holds and drifts while a beat plays and travels between beats, with no corner in
 * its speed. The scene eases the progress itself with `smoothDamp` (frame-rate independent).
 *
 * The functions the render loop calls (`stageState`, `cameraFor`) take an optional `out` object to write into, so
 * a frame allocates nothing; without it they return new objects.
 */
import { ISSUES } from './layout'

export const BEATS = Object.freeze(['report', 'analyze', 'prioritize', 'route', 'verify'])
export const STAGES = Object.freeze(['hero', 'story', 'calm', 'card'])
const BEAT = 1 / BEATS.length

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
export const smoothstep = (a, b, v) => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const lerp = (a, b, t) => a + (b - a) * t

/** The beat a story progress falls in ('report' .. 'verify'). */
export function beatAt(progress) {
  return BEATS[Math.min(BEATS.length - 1, Math.floor(clamp01(progress) / BEAT))]
}

/** Progress of the middle of a beat: where the story scene settles for a chapter. */
export function beatCenter(beat) {
  const index = Math.max(0, BEATS.indexOf(beat))
  return (index + 0.62) * BEAT
}

const SCAN_FROM = -34
const SCAN_TO = 34
/** Where along the street (0..1) the scan meets an issue. */
const scanShare = (issue) => (issue.at[0] - SCAN_FROM) / (SCAN_TO - SCAN_FROM)

export const PRIORITY_HEIGHT = Object.freeze({ low: 0.7, medium: 1.2, high: 1.8, critical: 2.5 })

/** A state object to reuse frame after frame (`storyState(p, out)`, `stageState(stage, options, out)`). */
export function createStoryState() {
  return { scan: null, pin: 0, issues: ISSUES.map(() => ({ detected: 0, priority: 0, routed: 0, resolved: 0 })) }
}

/**
 * State of the story at `progress`: `scan` (x of the survey line, or null), `pin` (0..1, the report pin on the
 * first issue) and per issue: detected, priority, routed, resolved (each 0..1). Writes into `out` when given.
 */
export function storyState(progress, out = createStoryState()) {
  const p = clamp01(progress)
  const analyze = BEAT
  const scanT = (p - analyze) / BEAT
  out.scan = scanT > 0 && scanT < 1 ? lerp(SCAN_FROM, SCAN_TO, scanT) : null
  out.pin = smoothstep(0.03, 0.13, p)
  for (let i = 0; i < ISSUES.length; i += 1) {
    const crossed = analyze + BEAT * scanShare(ISSUES[i])
    const s = out.issues[i]
    // the reported pothole is known from the start of the report beat; the others when the scan finds them
    s.detected = i === 0 ? smoothstep(0.1, 0.16, p) : smoothstep(crossed, crossed + 0.02, p)
    s.priority = smoothstep(2 * BEAT + 0.025 * i, 2 * BEAT + 0.1 + 0.025 * i, p)
    s.routed = smoothstep(3 * BEAT + 0.03 * i, 3 * BEAT + 0.08 + 0.03 * i, p)
    s.resolved = smoothstep(4 * BEAT + 0.035 * i, 4 * BEAT + 0.075 + 0.035 * i, p)
  }
  return out
}

const HERO_ISSUES = Object.freeze(ISSUES.map(() => Object.freeze({ detected: 1, priority: 1, routed: 0, resolved: 0 })))
const FIXED_ISSUES = Object.freeze(ISSUES.map(() => Object.freeze({ detected: 0, priority: 0, routed: 0, resolved: 1 })))
const HERO_SCAN_PERIOD = 11

/**
 * State for a stage at `time` (seconds, for the hero's periodic scan) and `progress` (the story's).
 * Reduced motion passes time = null: no scan. Writes into `out` (from createStoryState) when given.
 */
export function stageState(stage, { progress = 0, time = null } = {}, out = null) {
  if (stage === 'story') return storyState(progress, out ?? undefined)
  const fixed = stage === 'hero' ? HERO_ISSUES : FIXED_ISSUES
  const t = stage === 'hero' && time != null ? (time % HERO_SCAN_PERIOD) / 4.2 : null
  const scan = t != null && t < 1 ? lerp(SCAN_FROM, SCAN_TO, t) : null
  const pin = stage === 'hero' ? 1 : 0
  if (!out) return { scan, pin, issues: fixed }
  out.scan = scan
  out.pin = pin
  for (let i = 0; i < fixed.length; i += 1) Object.assign(out.issues[i], fixed[i])
  return out
}

/* ---- Splines (pure: the maths of three's CatmullRomCurve3 'centripetal' and Curve.getPointAt) ------------------ */

/** Cubic of a non-uniform Catmull-Rom segment (three's CubicPoly.initNonuniformCatmullRom). */
function segmentCoefficients(x0, x1, x2, x3, dt0, dt1, dt2) {
  let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1
  let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2
  t1 *= dt1
  t2 *= dt1
  return [x1, t1, -3 * x1 + 3 * x2 - 2 * t1 - t2, 2 * x1 - 2 * x2 + t1 + t2]
}

const distSq = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/**
 * An open centripetal Catmull-Rom curve through `points` ([x, y, z][]), sampled like three's CatmullRomCurve3:
 * `getPoint(t)` by the curve parameter, `getPointAt(u)` by arc length (an even speed along the curve), both writing
 * into `out` ([x, y, z]). `knotU[k]` is the arc-length position (0..1) of points[k].
 * @param {number[][]} points at least two
 * @param {number} [divisionsPerSegment] arc-length table resolution
 */
export function createSpline(points, divisionsPerSegment = 40) {
  const pts = points.map((p) => [p[0], p[1], p[2]])
  const n = pts.length
  const segments = []
  for (let i = 0; i < n - 1; i += 1) {
    const p1 = pts[i]
    const p2 = pts[i + 1]
    // the end segments extrapolate a point beyond each end, as three does
    const p0 = i > 0 ? pts[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1], 2 * p1[2] - p2[2]]
    const p3 = i + 2 < n ? pts[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1], 2 * p2[2] - p1[2]]
    let dt0 = distSq(p0, p1) ** 0.25
    let dt1 = distSq(p1, p2) ** 0.25
    let dt2 = distSq(p2, p3) ** 0.25
    if (dt1 < 1e-4) dt1 = 1
    if (dt0 < 1e-4) dt0 = dt1
    if (dt2 < 1e-4) dt2 = dt1
    segments.push([0, 1, 2].map((k) => segmentCoefficients(p0[k], p1[k], p2[k], p3[k], dt0, dt1, dt2)))
  }

  const getPoint = (t, out = [0, 0, 0]) => {
    const scaled = (n - 1) * clamp01(t)
    let index = Math.floor(scaled)
    let weight = scaled - index
    if (index >= n - 1) {
      index = n - 2
      weight = 1
    }
    const seg = segments[index]
    for (let k = 0; k < 3; k += 1) {
      const c = seg[k]
      out[k] = c[0] + c[1] * weight + c[2] * weight * weight + c[3] * weight * weight * weight
    }
    return out
  }

  // arc-length table (three's Curve.getLengths)
  const divisions = (n - 1) * divisionsPerSegment
  const lengths = new Float64Array(divisions + 1)
  const last = getPoint(0)
  const current = [0, 0, 0]
  for (let i = 1; i <= divisions; i += 1) {
    getPoint(i / divisions, current)
    lengths[i] = lengths[i - 1] + Math.sqrt(distSq(current, last))
    last[0] = current[0]
    last[1] = current[1]
    last[2] = current[2]
  }
  const total = lengths[divisions] || 1

  /** Curve parameter t for an arc-length position u (three's Curve.getUtoTmapping). */
  const tAt = (u) => {
    const target = clamp01(u) * total
    let low = 0
    let high = divisions
    while (low <= high) {
      const mid = Math.floor(low + (high - low) / 2)
      const diff = lengths[mid] - target
      if (diff < 0) low = mid + 1
      else if (diff > 0) high = mid - 1
      else return mid / divisions
    }
    const i = Math.max(0, high)
    if (i >= divisions) return 1
    const before = lengths[i]
    const span = lengths[i + 1] - before
    return (i + (span > 0 ? (target - before) / span : 0)) / divisions
  }

  return {
    length: total,
    knotU: pts.map((_, k) => lengths[k * divisionsPerSegment] / total),
    getPoint,
    getPointAt: (u, out = [0, 0, 0]) => getPoint(tAt(u), out),
  }
}

/**
 * A monotone C1 map through the points (xs[k], ys[k]) (both increasing): Hermite cubics with Fritsch-Butland
 * slopes (the harmonic mean of the neighbouring secants), so a slow stretch stays slow up to its knot and a fast
 * one ramps up and down without a jump in speed.
 */
export function monotoneMap(xs, ys) {
  const n = xs.length
  const secants = []
  for (let i = 0; i < n - 1; i += 1) secants.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]))
  const slopes = xs.map((_, i) => {
    if (i === 0) return secants[0]
    if (i === n - 1) return secants[n - 2]
    const a = secants[i - 1]
    const b = secants[i]
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  })
  return (x) => {
    if (x <= xs[0]) return ys[0]
    if (x >= xs[n - 1]) return ys[n - 1]
    let i = 0
    while (i < n - 2 && x > xs[i + 1]) i += 1
    const h = xs[i + 1] - xs[i]
    const t = (x - xs[i]) / h
    const t2 = t * t
    const t3 = t2 * t
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * slopes[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * slopes[i + 1]
    )
  }
}

/**
 * Critically damped smoothing towards a moving target (Unity's SmoothDamp): frame-rate independent, eases in and
 * out (no jump in velocity when the target starts or stops moving). `state` is `{ value, velocity }` and is updated
 * in place; returns the new value.
 * @param {{ value: number, velocity: number }} state
 * @param {number} target
 * @param {number} smoothTime seconds to reach the target, roughly
 * @param {number} dt seconds since the last call
 */
export function smoothDamp(state, target, smoothTime, dt) {
  if (!(dt > 0)) return state.value
  const time = Math.max(0.0001, smoothTime)
  const omega = 2 / time
  const x = omega * dt
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const change = state.value - target
  const temp = (state.velocity + omega * change) * dt
  let value = target + (change + temp) * decay
  let velocity = (state.velocity - omega * temp) * decay
  // never overshoot the target
  if (target - state.value > 0 === value > target) {
    value = target
    velocity = 0
  }
  state.value = value
  state.velocity = velocity
  return value
}

/* ---- Camera ---------------------------------------------------------------------------------------------------- */

/** Camera shots: position and look-at target (metres). */
export const SHOTS = Object.freeze({
  establishing: Object.freeze({ position: [22, 31, 66], target: [1, 0.5, -3] }),
  report: Object.freeze({ position: [7.4, 1.6, 5.3], target: [-7.5, 1.1, 1.1] }),
  analyze: Object.freeze({ position: [-14, 26, 30], target: [-1, 1.5, -2] }),
  prioritize: Object.freeze({ position: [18, 40, 12], target: [1, 1.2, -2] }),
  route: Object.freeze({ position: [-2.5, 54, 10], target: [0.5, 0, -1.2] }),
  verify: Object.freeze({ position: [-26, 20, 26], target: [0, 0.5, -1.8] }),
  card: Object.freeze({ position: [0, 37, 33], target: [0, -0.5, -1] }),
})

/**
 * The story's knots: [progress, position, target]. Two per beat (the shot opens, then drifts), the moves between
 * beats in the gaps. Keep consecutive knots far enough apart in progress for their distance (street.test.jsx: at
 * most 5 m of camera travel per half-percent of scroll). The big banyan in the open plot (1.5, 9.4) blocks low
 * views from the front, so the low shots come from the ends of the street and the frontal ones from high up.
 */
const STORY_KNOTS = Object.freeze([
  // report - from high over the east end of the road down to kerb height on the near footpath, looking west
  // along the street (into the low sun) at the pothole as the pin drops onto it
  [0, [36, 15, 6], [-6, 1, 0.5]],
  [0.1, [13, 2.8, 4.2], [-6.5, 1, 1.2]],
  [0.165, SHOTS.report.position, SHOTS.report.target],
  // analyze - up over the pothole, out to the west end, then a high arc across the front following the scan
  [0.205, [-5, 12.5, 10.5], [-6, 0.8, 0]],
  [0.25, [-24, 14, 5], [-8, 1.5, -1]],
  [0.31, SHOTS.analyze.position, SHOTS.analyze.target],
  [0.38, [24, 25, 22], [6, 1.5, -2]],
  // prioritize - down the east end of the street, then a crane straight up as the priority columns rise
  [0.425, [28, 11, 8], [4, 2, -2]],
  [0.585, SHOTS.prioritize.position, SHOTS.prioritize.target],
  // route - near top-down, a map's view of the beams rising to each department, turning slowly
  [0.63, [8, 48, 12], [0, 0, -1.6]],
  [0.765, SHOTS.route.position, SHOTS.route.target],
  // verify - down to a calm three-quarter view from the west as the street is fixed, settling in
  [0.85, [-20, 30, 30], [0, 0.6, -1.6]],
  [1, SHOTS.verify.position, SHOTS.verify.target],
])

let storyPath = null
/** The story's position and target splines and the progress -> arc-length maps (built on first use). */
function getStoryPath() {
  if (storyPath) return storyPath
  const progress = STORY_KNOTS.map((knot) => knot[0])
  const position = createSpline(STORY_KNOTS.map((knot) => knot[1]))
  const target = createSpline(STORY_KNOTS.map((knot) => knot[2]))
  storyPath = {
    position,
    target,
    positionU: monotoneMap(progress, position.knotU),
    targetU: monotoneMap(progress, target.knotU),
  }
  return storyPath
}

/** A camera object to reuse frame after frame (`cameraFor(stage, options, out)`). */
export function createCameraShot() {
  return { position: [0, 0, 0], target: [0, 0, 0] }
}

const setShot = (out, position, target) => {
  for (let k = 0; k < 3; k += 1) {
    out.position[k] = position[k]
    out.target[k] = target[k]
  }
  return out
}

/** The camera along the story path at `progress` ({ position, target }; new arrays unless `out` is given). */
export function cameraOnPath(progress, out = createCameraShot()) {
  const path = getStoryPath()
  const p = clamp01(progress)
  path.position.getPointAt(path.positionU(p), out.position)
  path.target.getPointAt(path.targetU(p), out.target)
  return out
}

/** The hero's scroll lift: up and a little in, looking further down onto the street. */
const HERO_LIFT = Object.freeze({ up: 12, back: -3, lookDown: 1.5 })
/** Calm orbit (auth pages): radius, height, angular speed (rad/s). */
const CALM = Object.freeze({ radius: 40, height: 15, speed: 0.028 })

/**
 * The camera for a stage. hero: the establishing shot, craned up as the page scrolls past (`progress`); story: the
 * story path; calm: a slow orbit (time in seconds; reduced motion: time = 0); card: the high three-quarter view.
 * Writes into `out` when given.
 */
export function cameraFor(stage, { progress = 0, time = 0 } = {}, out = createCameraShot()) {
  if (stage === 'story') return cameraOnPath(progress, out)
  if (stage === 'card') return setShot(out, SHOTS.card.position, SHOTS.card.target)
  if (stage === 'calm') {
    const angle = 0.55 + time * CALM.speed
    out.position[0] = Math.sin(angle) * CALM.radius
    out.position[1] = CALM.height + Math.sin(time * 0.05) * 1.5
    out.position[2] = Math.cos(angle) * CALM.radius - 2
    out.target[0] = 0
    out.target[1] = 2.5
    out.target[2] = -2
    return out
  }
  const s = SHOTS.establishing
  const lift = clamp01(progress)
  out.position[0] = s.position[0]
  out.position[1] = s.position[1] + lift * HERO_LIFT.up
  out.position[2] = s.position[2] + lift * HERO_LIFT.back
  out.target[0] = s.target[0]
  out.target[1] = s.target[1] - lift * HERO_LIFT.lookDown
  out.target[2] = s.target[2]
  return out
}
