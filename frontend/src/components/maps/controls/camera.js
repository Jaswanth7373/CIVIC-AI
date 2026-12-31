/**
 * The camera move that goes with switching 3D on or off. Maps with their own 3D data (`cityScene`) keep the zoom: the
 * whole city reads well in 3D there. The others go close enough for the buildings to show.
 */
export function cameraFor(threeD, { cityScene, map }) {
  if (!threeD) return { pitch: 0, bearing: cityScene ? 0 : map.getBearing(), zoom: map.getZoom() }
  if (cityScene) return { pitch: 55, bearing: -18, zoom: map.getZoom() }
  return { pitch: 55, zoom: Math.max(map.getZoom(), 15.5) }
}
