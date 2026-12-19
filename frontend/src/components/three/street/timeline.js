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

/**
 * State of the story at `progress`: `scan` (x of the survey line, or null), `pin` (0..1, the report pin on the
 * first issue) and per issue: detected, priority, routed, resolved (each 0..1).
 */
export function storyState(progress) {
  const p = clamp01(progress)
  const analyze = BEAT
  const scanT = (p - analyze) / BEAT
  return {
    scan: scanT > 0 && scanT < 1 ? lerp(SCAN_FROM, SCAN_TO, scanT) : null,
    pin: smoothstep(0.03, 0.13, p),
    issues: ISSUES.map((issue, i) => {
      const crossed = analyze + BEAT * scanShare(issue)
      return {
        // the reported pothole is known from the start of the report beat; the others when the scan finds them
        detected: i === 0 ? smoothstep(0.1, 0.16, p) : smoothstep(crossed, crossed + 0.02, p),
        priority: smoothstep(2 * BEAT + 0.025 * i, 2 * BEAT + 0.1 + 0.025 * i, p),
        routed: smoothstep(3 * BEAT + 0.03 * i, 3 * BEAT + 0.08 + 0.03 * i, p),
        resolved: smoothstep(4 * BEAT + 0.035 * i, 4 * BEAT + 0.075 + 0.035 * i, p),
      }
    }),
  }
}

const HERO_ISSUES = Object.freeze(ISSUES.map(() => Object.freeze({ detected: 1, priority: 1, routed: 0, resolved: 0 })))
const FIXED_ISSUES = Object.freeze(ISSUES.map(() => Object.freeze({ detected: 0, priority: 0, routed: 0, resolved: 1 })))
const HERO_SCAN_PERIOD = 11

/**
 * State for a stage at `time` (seconds, for the hero's periodic scan) and `progress` (the story's).
 * Reduced motion passes time = null: no scan.
 */
export function stageState(stage, { progress = 0, time = null } = {}) {
  if (stage === 'story') return storyState(progress)
  if (stage === 'hero') {
    const t = time == null ? null : (time % HERO_SCAN_PERIOD) / 4.2
    return { scan: t != null && t < 1 ? lerp(SCAN_FROM, SCAN_TO, t) : null, pin: 1, issues: HERO_ISSUES }
  }
  return { scan: null, pin: 0, issues: FIXED_ISSUES }
}

/* ---- Camera ---------------------------------------------------------------------------------------------------- */

/** Camera shots: position and look-at target (metres). */
export const SHOTS = Object.freeze({
  establishing: Object.freeze({ position: [22, 31, 66], target: [1, 0.5, -3] }),
  report: Object.freeze({ position: [-1.5, 8.5, 17.5], target: [-6.5, 0.6, 0.8] }),
  analyze: Object.freeze({ position: [6, 15, 33], target: [2, 1.5, -2.5] }),
  prioritize: Object.freeze({ position: [2, 31, 31], target: [0, 0.5, -1.5] }),
  route: Object.freeze({ position: [-17, 17, 29], target: [5, 3, -3.5] }),
  verify: Object.freeze({ position: [-3, 15, 30], target: [2, 0.5, -1.8] }),
  card: Object.freeze({ position: [0, 37, 33], target: [0, -0.5, -1] }),
})

/** Story progress -> shot, at the centre of each beat (the start holds the establishing shot). */
const STORY_KEYS = Object.freeze([
  [0, SHOTS.establishing],
  [0.15, SHOTS.report],
  [beatCenter('analyze'), SHOTS.analyze],
  [beatCenter('prioritize'), SHOTS.prioritize],
  [beatCenter('route'), SHOTS.route],
  [beatCenter('verify'), SHOTS.verify],
  [1, SHOTS.verify],
])

/** Catmull-Rom through p0..p3 at t (component-wise), for a camera path without corners. */
function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t
  const t3 = t2 * t
  return p1.map((_, k) =>
    0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3),
  )
}

/** The camera along a keyed path at `progress` ({ position, target }, new arrays). */
export function cameraOnPath(progress, keys = STORY_KEYS) {
  const p = clamp01(progress)
  let i = 0
  while (i < keys.length - 2 && p > keys[i + 1][0]) i += 1
  const [p1, a] = keys[i]
  const [p2, b] = keys[i + 1]
  const before = keys[Math.max(0, i - 1)][1]
  const after = keys[Math.min(keys.length - 1, i + 2)][1]
  const local = p2 === p1 ? 1 : clamp01((p - p1) / (p2 - p1))
  const t = local * local * (3 - 2 * local) // ease in and out of every shot
  return {
    position: catmull(before.position, a.position, b.position, after.position, t),
    target: catmull(before.target, a.target, b.target, after.target, t),
  }
}

/**
 * The camera for a stage. hero: the establishing shot, pulled up and back as the page scrolls past (`progress`);
 * calm: a slow orbit (time in seconds; reduced motion: time = 0); card: the high three-quarter view.
 */
export function cameraFor(stage, { progress = 0, time = 0 } = {}) {
  if (stage === 'story') return cameraOnPath(progress)
  if (stage === 'card') return { position: [...SHOTS.card.position], target: [...SHOTS.card.target] }
  if (stage === 'calm') {
    const angle = 0.55 + time * 0.028
    return { position: [Math.sin(angle) * 40, 15 + Math.sin(time * 0.05) * 1.5, Math.cos(angle) * 40 - 2], target: [0, 2.5, -2] }
  }
  const s = SHOTS.establishing
  const lift = clamp01(progress)
  return {
    position: [s.position[0], s.position[1] + lift * 10, s.position[2] + lift * 8],
    target: [s.target[0], s.target[1] - lift * 2, s.target[2]],
  }
}
