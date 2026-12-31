/**
 * Building shadows from OpenStreetMap footprints.
 *
 * The map already has every building's outline and height (vector tiles). A shadow is the building pushed flat onto
 * the ground along the sun's rays: each wall becomes a quad and the roof slides to the end of it. The push happens in
 * the vertex shader from one uniform, so moving the time slider costs nothing - only new tiles rebuild the geometry.
 * The stencil buffer lets each pixel darken once, however many shadows (or duplicate tile edges) overlap there.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, EqualStencilFunc, IncrementStencilOp, Mesh, ShaderMaterial, ShapeUtils, Vector2 } from 'three'

/** Most buildings turned into shadows at once; the ones closest to the middle of the view win. */
export const MAX_BUILDINGS = 5000

function ringOf(coordinates, toLocal) {
  const ring = coordinates.map(([lng, lat]) => toLocal(lng, lat))
  const [fx, fy] = ring[0]
  const [lx, ly] = ring[ring.length - 1]
  if (fx === lx && fy === ly) ring.pop()
  return ring
}

/**
 * `{positions, heights, indices, buildings}` for GeoJSON building features (`render_height`, metres).
 * `toLocal(lng, lat)` -> `[x, y]` in the scene's metres; `box` `[west, south, east, north]` limits the area.
 */
export function shadowGeometry(features, toLocal, box, limit = MAX_BUILDINGS) {
  const footprints = []
  const middle = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
  for (const feature of features) {
    if (feature.properties?.hide_3d) continue
    const height = Number(feature.properties?.render_height) || 6
    const { type, coordinates } = feature.geometry
    const polygons = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? coordinates : []
    for (const polygon of polygons) {
      const outer = polygon[0]
      if (!outer || outer.length < 4) continue
      const [lng, lat] = outer[0]
      if (lng < box[0] || lng > box[2] || lat < box[1] || lat > box[3]) continue
      footprints.push({ polygon, height, away: (lng - middle[0]) ** 2 + (lat - middle[1]) ** 2 })
    }
  }
  if (footprints.length > limit) footprints.sort((a, b) => a.away - b.away).length = limit

  const positions = []
  const heights = []
  const indices = []
  const vertex = (point, height) => {
    positions.push(point[0], point[1], 0)
    heights.push(height)
    return heights.length - 1
  }
  for (const { polygon, height } of footprints) {
    const rings = polygon.map((ring) => ringOf(ring, toLocal)).filter((ring) => ring.length >= 3)
    if (!rings.length) continue
    const roof = []
    // Courtyards count for the roof; their inner walls would only add shadow under the building itself.
    rings.forEach((ring) => ring.forEach((point) => roof.push(vertex(point, height))))
    const [contour, ...holes] = rings.map((ring) => ring.map(([x, y]) => new Vector2(x, y)))
    for (const [a, b, c] of ShapeUtils.triangulateShape(contour, holes)) indices.push(roof[a], roof[b], roof[c])
    const outer = rings[0]
    const foot = outer.map((point) => vertex(point, 0))
    for (let i = 0; i < outer.length; i += 1) {
      const j = (i + 1) % outer.length
      indices.push(foot[i], foot[j], roof[j], foot[i], roof[j], roof[i])
    }
  }
  return { positions: new Float32Array(positions), heights: new Float32Array(heights), indices: new Uint32Array(indices), buildings: footprints.length }
}

export function createShadowMesh() {
  const material = new ShaderMaterial({
    uniforms: { uSun: { value: new Vector2() }, uOpacity: { value: 0 } },
    vertexShader: `
      attribute float aHeight;
      uniform vec2 uSun;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy + uSun * aHeight, 0.05, 1.0);
      }`,
    fragmentShader: `
      uniform float uOpacity;
      void main() { gl_FragColor = vec4(0.05, 0.08, 0.13, uOpacity); }`,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    stencilWrite: true,
    stencilRef: 0,
    stencilFunc: EqualStencilFunc,
    stencilZPass: IncrementStencilOp,
  })
  const mesh = new Mesh(new BufferGeometry(), material)
  mesh.frustumCulled = false
  mesh.visible = false
  return mesh
}

export function setShadowGeometry(mesh, data) {
  mesh.geometry.dispose()
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(data.positions, 3))
  geometry.setAttribute('aHeight', new BufferAttribute(data.heights, 1))
  geometry.setIndex(new BufferAttribute(data.indices, 1))
  mesh.geometry = geometry
}
