/** Lookup of the street scene's pre-rendered stills (data/sceneImages.generated.js; no three.js). */
import { SCENE_POSTERS } from '@/data/sceneImages.generated'

/** The poster entry for a shot / theme / shape, falling back to the wide one (null when there is none). */
export function posterFor(shot, theme, shape) {
  return SCENE_POSTERS[`${shot}-${theme}-${shape}`] ?? SCENE_POSTERS[`${shot}-${theme}-wide`] ?? null
}
