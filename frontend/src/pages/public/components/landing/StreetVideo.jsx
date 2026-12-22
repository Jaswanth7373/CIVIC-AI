/**
 * A quiet, looping street film for the background of a landing band (the manifesto).
 *
 * Footage: "Motijhil Road - Lalbagh - Murshidabad 2017-03-28 5846" by Biswarup Ganguly, CC BY 3.0, Wikimedia
 * Commons - trimmed to 13 seconds, slowed, colour graded, looped with a cross-fade and the sound removed
 * (docs/IMAGE_CREDITS.md). Real footage of a street, not an AI result: nothing is drawn on it.
 *
 * Cost and comfort:
 * - The 2.3 MB file is not fetched with the page. `preload="none"` and no `autoPlay`: it downloads only once a
 *   quarter of the band is on screen, and it plays only while it stays there (paused again when it leaves).
 * - Reduced motion or the browser's data saver: only the still frame, no <video> at all.
 * - A visible pause / play button (WCAG 2.2.2): the choice holds for the rest of the visit.
 * - If the browser refuses to play (autoplay rules, unsupported format), the still frame simply stays.
 */
import { Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '@/components/motion'
import { cn } from '@/utils/cn'

const POSTER = '/video/street-loop-poster.webp'

function saveDataOn() {
  return typeof navigator !== 'undefined' && Boolean(navigator.connection?.saveData)
}

export function StreetVideo({ className, buttonClassName }) {
  const reduced = usePrefersReducedMotion()
  const [stillOnly] = useState(saveDataOn)
  const videoRef = useRef(null)
  const [paused, setPaused] = useState(false)
  const [playing, setPlaying] = useState(false)

  const showVideo = !reduced && !stillOnly

  useEffect(() => {
    const video = videoRef.current
    if (!showVideo || !video || typeof IntersectionObserver === 'undefined') return undefined
    let visible = false
    const sync = () => {
      if (visible && !paused) {
        const attempt = video.play()
        if (attempt?.catch) attempt.catch(() => setPlaying(false))
      } else {
        video.pause()
      }
    }
    // A quarter of the band on screen: the edge that peeks below the hero on load does not start the download.
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting && entry.intersectionRatio >= 0.25
        sync()
      },
      { threshold: [0, 0.25] },
    )
    observer.observe(video)
    return () => {
      observer.disconnect()
      video.pause()
    }
  }, [showVideo, paused])

  const label = paused ? 'Play background video' : 'Pause background video'
  return (
    <>
      <div aria-hidden className={cn('pointer-events-none absolute inset-0 -z-10 overflow-hidden', className)}>
        {showVideo ? (
          <video
            ref={videoRef}
            tabIndex={-1}
            muted
            loop
            playsInline
            disablePictureInPicture
            preload="none"
            poster={POSTER}
            onPlaying={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            className={cn('size-full object-cover transition-opacity duration-700', playing ? 'opacity-100' : 'opacity-90')}
          >
            <source src="/video/street-loop.webm" type="video/webm" />
            <source src="/video/street-loop.mp4" type="video/mp4" />
          </video>
        ) : (
          <img src={POSTER} alt="" decoding="async" loading="lazy" className="size-full object-cover" />
        )}
        <div className="street-video-shade absolute inset-0" />
      </div>
      {showVideo ? (
        <button
          type="button"
          onClick={() => setPaused((value) => !value)}
          aria-label={label}
          title={label}
          className={cn(
            'pressable absolute bottom-4 right-4 z-10 grid size-9 place-items-center rounded-full border border-line-strong bg-surface/80 text-ink-2 backdrop-blur-sm [--press-scale:0.92] sm:bottom-6 sm:right-6',
            'hover:border-field hover:text-ink pointer-coarse:size-11',
            buttonClassName,
          )}
        >
          {paused ? <Play aria-hidden className="size-4" /> : <Pause aria-hidden className="size-4" />}
        </button>
      ) : null}
    </>
  )
}

export default StreetVideo
