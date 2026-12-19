/**
 * StreetPoster - the pre-rendered still of the street scene (no three.js): the fallback SceneCanvas paints first
 * and keeps on devices without hardware WebGL, on the low tier, in low-power mode and with reduced motion.
 *
 * The stills are renders of the same procedural scene (e2e/render-posters.mjs, scripts/three/build_posters.py):
 * day for the light theme, night for the dark one, a wide and (for some shots) a tall composition. The shape is
 * picked from the box's own aspect ratio, measured before the first paint; the <picture> is rendered only then,
 * so the browser never starts downloading the other shape. The picture covers the box. Until it loads, the box
 * shows the scene's background colour, so nothing flashes.
 *
 * Props: shot ('hero' | 'calm' | 'card' | 'report' | 'analyze' | 'prioritize' | 'route' | 'verify'), theme
 * ('light' | 'dark'; default: the app theme), sizes (default '100vw'), priority (eager, high fetch priority - the
 * landing hero's LCP candidate), className.
 */
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { ThemeContext } from '@/context/contexts'
import { cn } from '@/utils/cn'
import { posterFor } from './posters'

const BACKGROUND = { light: '#EDE6DA', dark: '#0E1217' }

export function StreetPoster({ shot = 'hero', theme: themeProp, sizes = '100vw', priority = false, className }) {
  const themeContext = useContext(ThemeContext)
  const theme = themeProp === 'dark' || themeProp === 'light' ? themeProp : themeContext?.resolvedTheme === 'dark' ? 'dark' : 'light'
  const ref = useRef(null)
  // null until measured (in a layout effect, before paint); a box without a size yet counts as wide.
  const [shape, setShape] = useState(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return undefined
    const measure = () => {
      const { width, height } = node.getBoundingClientRect()
      if (width && height) setShape(width / height < 0.95 ? 'tall' : 'wide')
      else setShape((current) => current ?? 'wide')
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const poster = shape ? posterFor(shot, theme, shape) : null

  return (
    <div ref={ref} aria-hidden className={cn('absolute inset-0 overflow-hidden', className)} style={{ background: BACKGROUND[theme] }}>
      {poster ? (
        <picture>
          <source type="image/avif" srcSet={poster.avif} sizes={sizes} />
          <source type="image/webp" srcSet={poster.webp} sizes={sizes} />
          <img
            src={poster.src}
            alt=""
            width={poster.width}
            height={poster.height}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : undefined}
            decoding="async"
            className="size-full object-cover"
            data-poster={`${shot}-${theme}-${shape}`}
          />
        </picture>
      ) : null}
    </div>
  )
}

export default StreetPoster
