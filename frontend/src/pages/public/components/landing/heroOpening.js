/**
 * The hero's opening decision, shared by HeroSection (which holds its entrance until the scene cues it).
 *
 * The old district scene opened with an establishing flight on a session's first visit, and the hero's entrance
 * waited for it. The street diorama (components/three StreetScene) has no fly-in: its pre-rendered still is its
 * own first frame, so the entrance never waits for the 3D. Kept as a hook so HeroSection's entrance logic stays in
 * one place.
 */
export function useHeroOpening() {
  return false
}
