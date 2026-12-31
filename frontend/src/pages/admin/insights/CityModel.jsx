/**
 * CityModel - the administrator dashboard's opening picture ("City planning room"): a real aerial photograph of
 * Chennai (Island Grounds, the Cooum estuary and the Marina; StreetPhoto 'city', licensed, credited in
 * docs/IMAGE_CREDITS.md). It is a picture, not a map: the caption names the place and points to the live hotspot
 * views. While "Run checks now" runs, a line of light sweeps across it. The photo pushes in slowly; under
 * reduced motion it is still.
 */
import { StreetPhoto } from '@/components/media/StreetPhoto'
import { cn } from '@/utils/cn'

export function CityModel({ scanning = false, className }) {
  return (
    <figure className={cn('mb-4', className)}>
      <div data-scanning={scanning || undefined} className="portal-model">
        <StreetPhoto shot="city" sizes="(min-width: 1024px) 75vw, 100vw" priority />
        <span aria-hidden className="portal-sweep" />
        <span
          aria-hidden
          className="portal-hand absolute bottom-4 left-5 hidden -rotate-[8deg] rounded-sm bg-[#e9d6b0] px-4 py-2 text-lg leading-[1.05] text-[#3d3320] shadow-[0_8px_14px_-8px_rgb(0_0_0/0.5)] sm:block"
        >
          Cleaner, Safer,
          <br />
          Brighter, Together
        </span>
        {scanning ? (
          <span className="absolute left-4 top-3 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-[#0c3f2f] shadow-sm" role="status">
            Running checks…
          </span>
        ) : null}
      </div>
      <figcaption className="mt-2 text-xs text-ink-3">
        Chennai from the air: Island Grounds, the Cooum and the Marina. Live hotspots are in City pulse and Hotspot
        alerts below.
      </figcaption>
    </figure>
  )
}

export default CityModel
