/**
 * My complaints on the map (/citizen/map): the citizen's own reports (the backend scopes the pins), updated live.
 * Long-press (or right-click) anywhere and choose "Report here" to start a report at that spot; the report form
 * opens with the pin placed and the address filled in.
 */
import { MapExplorer } from '@/components/maps/explorer/MapExplorer'
import { PageHeader } from '@/components/ui/PageHeader'

export default function ComplaintsMap() {
  return (
    <div className="flex min-w-0 flex-col lg:h-[calc(100dvh-7rem)] lg:min-h-[46rem]">
      <PageHeader eyebrow="My complaints"
        className="mb-4 shrink-0"
        title="Map"
        description="Your reports on the map. Long-press or right-click a spot and choose Report here to report a new issue there."
      />
      <MapExplorer role="citizen" screen="citizen-map" basePath="/citizen/complaints" className="h-[72dvh] min-h-[26rem] lg:h-auto lg:min-h-0 lg:flex-1" />
    </div>
  )
}
