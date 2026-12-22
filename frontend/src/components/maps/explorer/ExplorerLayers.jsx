/**
 * DataLayers - the explorer's switchable layers in their drawing order (wards under everything, then the heatmap,
 * risk zones, duplicate bubbles; officers are DOM markers on top). `layers` says which are on.
 */
import { DuplicateLayer, HeatmapLayer, OfficerLayer, RiskZoneLayer, WardLayer } from './DataLayers'

export function DataLayers({ layers, points, wards, wardMode, zones, officers, groups, onSelectGroup, onSelectWard }) {
  return (
    <>
      {layers.wards && wards?.length ? <WardLayer wards={wards} points={points} mode={wardMode} onSelect={onSelectWard} /> : null}
      {layers.heatmap ? <HeatmapLayer points={points} /> : null}
      {layers.riskZones && zones?.length ? <RiskZoneLayer zones={zones} /> : null}
      {layers.duplicates && groups?.length ? <DuplicateLayer groups={groups} onSelect={onSelectGroup} /> : null}
      {layers.officers && officers?.length ? <OfficerLayer officers={officers} /> : null}
    </>
  )
}

export default DataLayers
