/**
 * The illustrations, loaded on first use, for components that are part of start-up code (ErrorState through the
 * route guard, RouteErrorBoundary). The art is decorative and only shows on an error screen, so it should not
 * weigh on every page's first download. While it loads, an empty box of the same size holds its place (nothing
 * shifts). If the download itself fails - RouteErrorBoundary's "needs to reload" screen appears exactly when a
 * chunk could not be fetched - the art is simply left out instead of breaking the error screen.
 *
 * Same props as the eager exports in ./presets.jsx: `size` ('md' | 'sm') and `className`.
 */
import { Suspense, lazy } from 'react'
import { cn } from '@/utils/cn'

const loadPresets = () => import('./presets').catch(() => null)
const renderNothing = () => null

// One lazy component per preset name; they share the single download of ./presets.
const ART = Object.fromEntries(
  ['Illustration', 'RoadworksIllustration', 'DeadEndIllustration', 'DetourIllustration'].map((name) => [
    name,
    lazy(() => loadPresets().then((module) => ({ default: module?.[name] ?? renderNothing }))),
  ]),
)

// Same boxes as RoadScene's SIZES (width plus the viewBox's aspect ratio).
const BOX = { md: 'aspect-[280/160] w-[15.5rem]', sm: 'aspect-[96/64] w-24' }

function Deferred({ art, ...props }) {
  const Art = ART[art]
  const placeholder = <span aria-hidden className={cn('block max-w-full shrink-0', BOX[props.size] ?? BOX.md, props.className)} />
  return (
    <Suspense fallback={placeholder}>
      <Art {...props} />
    </Suspense>
  )
}

export function Illustration(props) {
  return <Deferred art="Illustration" {...props} />
}

export function RoadworksIllustration(props) {
  return <Deferred art="RoadworksIllustration" {...props} />
}

export function DeadEndIllustration(props) {
  return <Deferred art="DeadEndIllustration" {...props} />
}

export function DetourIllustration(props) {
  return <Deferred art="DetourIllustration" {...props} />
}
