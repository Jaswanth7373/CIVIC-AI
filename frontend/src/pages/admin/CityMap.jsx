/**
 * City map (/admin/map) - the administrators' command centre: every complaint on a full-screen map with live
 * updates, heatmap, wards shaded by open complaints or SLA breaches, risk zones with their buffers, officers on duty,
 * likely duplicates, a timeline, the list of complaints in view, filters in the URL, and PNG / CSV export.
 * See components/maps/explorer/MapExplorer.jsx.
 */
import { MapExplorer } from '@/components/maps/explorer/MapExplorer'
import { PageHeader } from '@/components/ui/PageHeader'

export default function CityMap() {
  return (
    <div className="flex min-w-0 flex-col lg:h-[calc(100dvh-7rem)] lg:min-h-[46rem]">
      <PageHeader eyebrow="Maps"
        className="mb-4 shrink-0"
        title="City map"
        description="Live complaints across the city. Long-press or right-click the map for a place, use Layers for heatmap, wards, risk zones and officers."
      />
      <MapExplorer role="admin" screen="admin-map" basePath="/admin/complaints" className="h-[72dvh] min-h-[26rem] lg:h-auto lg:min-h-0 lg:flex-1" />
    </div>
  )
}
