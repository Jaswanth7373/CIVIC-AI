import { Inbox, RefreshCw, SearchX, TriangleAlert } from 'lucide-react'
import { RoadScene } from './RoadScene'

/**
 * Ready-made scenes. Each takes `size` ('md' | 'sm'), `className` and, where a pictogram is shown, `icon`.
 *
 * Each is a real photograph of an Indian street (RoadScene), with the state's pictogram on a chip:
 * - EmptyRoadIllustration: a quiet street under its lamps at night, the page's own icon - "nothing here yet"
 *   (the default of EmptyState).
 * - NoResultsIllustration: the same street, a crossed-out magnifier - a search or filter found nothing.
 * - RoadworksIllustration: a road of potholes, a warning icon - something failed and can be retried (the default
 *   of ErrorState).
 * - DetourIllustration: a street of parked autos, a reload arrow - take another way round (reload).
 * - DeadEndIllustration: an unfinished drain by the road - the road (page) does not continue.
 * - NoEntryIllustration: a tree fallen across the road - this way is not open to you.
 */
export function EmptyRoadIllustration({ icon = Inbox, size = 'md', className }) {
  return <RoadScene sign="guide" icon={icon} lamp size={size} className={className} />
}

export function NoResultsIllustration({ icon = SearchX, size = 'md', className }) {
  return <RoadScene sign="guide" icon={icon} lamp size={size} className={className} />
}

export function RoadworksIllustration({ icon = TriangleAlert, size = 'md', className }) {
  return <RoadScene sign="warning" icon={icon} barrier cone size={size} className={className} />
}

export function DetourIllustration({ icon = RefreshCw, size = 'md', className }) {
  return <RoadScene sign="warning" icon={icon} cone lamp size={size} className={className} />
}

export function DeadEndIllustration({ size = 'md', className }) {
  return <RoadScene sign="deadEnd" barrier lamp size={size} className={className} />
}

export function NoEntryIllustration({ size = 'md', className }) {
  return <RoadScene sign="noEntry" barrier size={size} className={className} />
}

const PRESETS = {
  road: EmptyRoadIllustration,
  empty: EmptyRoadIllustration,
  search: NoResultsIllustration,
  roadworks: RoadworksIllustration,
  error: RoadworksIllustration,
  detour: DetourIllustration,
  deadEnd: DeadEndIllustration,
  noEntry: NoEntryIllustration,
}

/**
 * A scene by name: `<Illustration name="search" size="sm" />`. Names: road (alias empty), search, roadworks
 * (alias error), detour, deadEnd, noEntry. `icon` replaces the pictogram where the scene has one. Unknown names
 * fall back to the empty road.
 */
export function Illustration({ name = 'road', icon, size = 'md', className }) {
  const Scene = PRESETS[name] ?? EmptyRoadIllustration
  return <Scene icon={icon ?? undefined} size={size} className={className} />
}

export default Illustration
