/**
 * `usePlay3D()` - phones start the big public scenes (landing hero, sign-in / register band) only when asked.
 *
 * Downloading and starting three.js costs a phone seconds of main-thread time (about 250 KB of script to evaluate,
 * then shader compilation) right when the page should be answering taps. So on phones - a coarse pointer and a
 * viewport under 768 px - those scenes show their pre-rendered still with a "Play 3D" button; tapping it starts
 * the live scene. The choice is remembered for the browser session, so the next scene starts on its own.
 * Desktops, laptops and tablets are unchanged.
 *
 * The button is only offered where the 3D would otherwise run (quality tier above `low`, no reduced motion,
 * no Save-Data), so it never promises a scene the device would not get.
 *
 * Returns `{ offer, hold, play }`: `offer` - this device gets the button; `hold` - keep the scene on its still
 * (pass to SceneCanvas `hold`); `play()` - start it.
 */
import { useCallback, useState } from 'react'
import { BREAKPOINTS, useMediaQuery } from '@/hooks/useMediaQuery'
import { useSceneQuality } from './useSceneQuality'

const PHONE_QUERY = '(max-width: 767px) and (pointer: coarse)'
const SESSION_KEY = 'civicai:play-3d'

function playedThisSession() {
  try {
    return window.sessionStorage.getItem(SESSION_KEY) === '1'
  } catch {
    return false
  }
}

export function usePlay3D() {
  const phone = useMediaQuery(PHONE_QUERY)
  const reducedMotion = useMediaQuery(BREAKPOINTS.reducedMotion)
  const { render3D } = useSceneQuality()
  const [played, setPlayed] = useState(playedThisSession)

  const play = useCallback(() => {
    setPlayed(true)
    try {
      window.sessionStorage.setItem(SESSION_KEY, '1')
    } catch {
      // storage unavailable: the choice lasts for this page
    }
  }, [])

  const offer = phone && render3D && !reducedMotion
  return { offer, hold: offer && !played, play }
}

export default usePlay3D
