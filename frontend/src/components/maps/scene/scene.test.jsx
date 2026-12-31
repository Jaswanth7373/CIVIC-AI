/**
 * The 3D city view without a GPU: the sun, the grid of towers, the tour order, the models and shadow geometry (three.js
 * runs in Node for these), the camera move of the 3D switch, and that the normal pins stay when 3D cannot start.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('maplibre-gl', () => ({ setWorkerUrl: () => {}, Map: class {}, Marker: class {}, Popup: class {}, ScaleControl: class {} }))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?url', () => ({ default: '/worker.mjs' }))
vi.mock('@/hooks/useConfig', () => ({ useConfig: () => ({ mapCenter: [17.385, 78.4867] }) }))
vi.mock('./CityScene', () => ({
  CityScene: class {
    constructor() {
      throw new Error('no WebGL 2')
    }
  },
}))

import { cameraFor } from '../controls/camera'
import { handleMissingImage } from '../images'
import { MapContext } from '../mapContext'
import { MODEL_KINDS, hexCells, kindOf, labelledCells, metersPerPixel, placeCells, tallestTower, tourStops, towerHeight } from './cells'
import { City3D } from './City3D'
import { buildModel } from './models'
import { shadowGeometry } from './shadows'
import { clampToDay, daylight, defaultSunTime, shadowVector, sunPosition } from './sun'

const LAT = 17.385
const LNG = 78.4867
const HOUR = 3_600_000

afterEach(cleanup)

describe('sun', () => {
  it('stands almost overhead at midsummer noon and lower in the south at midwinter', () => {
    // Solar noon in Hyderabad is about 06:46 UTC (12:16 IST).
    const summer = sunPosition(Date.UTC(2026, 5, 21, 6, 48), LAT, LNG)
    expect(summer.altitude).toBeGreaterThan(83)
    const winter = sunPosition(Date.UTC(2026, 11, 21, 6, 44), LAT, LNG)
    expect(winter.altitude).toBeCloseTo(90 - LAT - 23.44, 0)
    expect(winter.azimuth).toBeGreaterThan(175)
    expect(winter.azimuth).toBeLessThan(185)
  })

  it('finds sunrise and sunset of the day in question, morning and evening alike', () => {
    for (const hour of [1, 12, 18]) {
      const { sunrise, sunset } = daylight(Date.UTC(2026, 11, 24, hour), LAT, LNG)
      // Almanac for Hyderabad on 24 December: 06:41 and 17:46 IST, with refraction (about 4 minutes each).
      expect(Math.abs(sunrise - Date.UTC(2026, 11, 24, 1, 11))).toBeLessThan(8 * 60_000)
      expect(Math.abs(sunset - Date.UTC(2026, 11, 24, 12, 16))).toBeLessThan(8 * 60_000)
    }
  })

  it('starts at the current time by day and in the afternoon at night', () => {
    const day = daylight(Date.UTC(2026, 11, 24, 6), LAT, LNG)
    const noon = Date.UTC(2026, 11, 24, 6, 30)
    expect(defaultSunTime(noon, day)).toBe(noon)
    expect(defaultSunTime(day.sunset + 3 * HOUR, day)).toBe(day.sunset - 2 * HOUR)
    expect(clampToDay(day.sunrise - HOUR, day)).toBe(day.sunrise + HOUR / 2)
  })

  it('throws shadows away from the sun, longer when it is low, never endless', () => {
    const [east, north] = shadowVector({ azimuth: 90, altitude: 45 })
    expect(east).toBeCloseTo(-1)
    expect(north).toBeCloseTo(0)
    expect(Math.hypot(...shadowVector({ azimuth: 250, altitude: 2 }))).toBeCloseTo(5)
    expect(shadowVector({ azimuth: 250, altitude: -3 })).toEqual([0, 0])
  })
})

const at = (id, lat, lng, extra = {}) => ({ id, lat, lng, status: 'assigned', priority: 'medium', ...extra })

describe('towers', () => {
  const points = [
    at(1, 17.4, 78.45),
    at(2, 17.4001, 78.4501, { priority: 'critical', overdue: true, emergency: true }),
    at(3, 17.4001, 78.45, { status: 'closed', priority: 'critical' }),
    at(4, 17.44, 78.5, { status: 'closed' }),
    at(5, null, null),
  ]

  it('counts every complaint once and takes height and colour from the open ones only', () => {
    const cells = hexCells(points, 400, 17)
    expect(cells.reduce((sum, cell) => sum + cell.count, 0)).toBe(4)
    const busy = cells.find((cell) => cell.points.some((point) => point.id === 1))
    expect(busy).toMatchObject({ count: 3, open: 2, overdue: 1, emergency: 1, level: 3 })
    expect(cells.find((cell) => cell.points[0].id === 4)).toMatchObject({ open: 0, level: -1 })
  })

  it('places a tower within one cell of its complaints, and in the same place whatever else is loaded', () => {
    const [alone] = hexCells([points[0]], 400, 17)
    const together = hexCells(points, 400, 17).find((cell) => cell.key === alone.key)
    expect([together.lat, together.lng]).toEqual([alone.lat, alone.lng])
    expect(Math.abs(alone.lat - 17.4) * 111_320).toBeLessThan(400)
  })

  it('grows with the number of open complaints', () => {
    expect(towerHeight(0, 10, 100)).toBe(0)
    expect(towerHeight(10, 10, 100)).toBe(100)
    expect(towerHeight(1, 10, 100)).toBeGreaterThan(10)
    expect(towerHeight(2, 10, 100)).toBeGreaterThan(towerHeight(1, 10, 100))
  })

  it('stands one tower on each city when the whole country is in view', () => {
    const points = [at(1, 12.97, 77.59), at(2, 12.98, 77.6), at(3, 12.2, 77.4, { priority: 'critical' }), at(4, 19.07, 72.87)]
    const radius = 90_000
    const cells = placeCells(hexCells(points, radius, 21), radius * 1.7, 21)
    expect(cells.map((cell) => cell.count)).toEqual([3, 1])
    expect(cells[0].lat).toBeCloseTo((12.97 + 12.98 + 12.2) / 3, 5)
    expect(cells[0].points).toHaveLength(3)
    expect(cells[1]).toMatchObject({ lat: 19.07, lng: 72.87, open: 1 })
  })

  it('stays readable when the whole city is busy', () => {
    expect(tallestTower(20)).toBe(150)
    expect(tallestTower(2000)).toBe(45)
    const cells = Array.from({ length: 200 }, (_, index) => ({ open: index, level: 1 }))
    expect(labelledCells(cells.slice(0, 50))).toHaveLength(49) // the one without open complaints has no number
    const busiest = labelledCells(cells)
    expect(busiest).toHaveLength(54)
    expect(busiest[0].open).toBe(199)
  })

  it('knows the ground size of a pixel', () => {
    expect(metersPerPixel(0, 0)).toBeCloseTo(78_271.5, 0)
    expect(metersPerPixel(60, 10)).toBeCloseTo(metersPerPixel(0, 11), 3)
  })
})

describe('tour', () => {
  it('visits the most urgent open complaints first, skips closed ones and near neighbours', () => {
    const stops = tourStops([
      at(1, 17.4, 78.45),
      at(2, 17.41, 78.46, { priority: 'critical' }),
      at(3, 17.4101, 78.4601, { priority: 'critical' }), // 15 m from 2
      at(4, 17.42, 78.47, { priority: 'low', emergency: true }),
      at(5, 17.43, 78.48, { priority: 'critical', status: 'resolved' }),
    ])
    expect(stops.map((stop) => stop.id)).toEqual([4, 2, 1])
    expect(tourStops([])).toEqual([])
  })
})

describe('models', () => {
  it('has a model for every category, standing on the ground', () => {
    for (const kind of MODEL_KINDS) {
      const geometry = buildModel(kind)
      geometry.computeBoundingBox()
      const { min, max } = geometry.boundingBox
      expect(min.z, kind).toBeGreaterThan(-0.12)
      expect(max.z, kind).toBeGreaterThan(0.04)
      expect(Math.max(max.x, -min.x, max.y, -min.y), kind).toBeLessThan(1.2)
      expect([...geometry.attributes.position.array].every(Number.isFinite), kind).toBe(true)
      expect(geometry.attributes.color.count).toBe(geometry.attributes.position.count)
    }
  })

  it('finds the model of a category by slug, then by name', () => {
    expect(kindOf({ slug: 'open_manhole' })).toBe('open_manhole')
    expect(kindOf({ slug: 'custom', name: 'Street Light outage' })).toBe('streetlight')
    expect(kindOf({ slug: 'noise', name: 'Noise' })).toBe('other')
    expect(kindOf(undefined)).toBe('other')
  })
})

describe('building shadows', () => {
  const square = (x, y, size, properties) => ({ properties, geometry: { type: 'Polygon', coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]] } })
  const local = (x, y) => [x, y]

  it('makes a roof at the building height and a quad per wall', () => {
    const data = shadowGeometry([square(0, 0, 10, { render_height: 24 })], local, [-5, -5, 50, 50])
    expect(data.buildings).toBe(1)
    expect([...data.heights]).toEqual([24, 24, 24, 24, 0, 0, 0, 0])
    expect(data.indices.length).toBe((2 + 4 * 2) * 3)
  })

  it('skips buildings outside the area and keeps the nearest when there are too many', () => {
    const far = square(900, 900, 5, { render_height: 5 })
    expect(shadowGeometry([far], local, [0, 0, 100, 100]).buildings).toBe(0)
    const many = shadowGeometry([square(0, 0, 1, { render_height: 7 }), square(50, 50, 1, { render_height: 9 })], local, [0, 0, 100, 100], 1)
    expect(many.buildings).toBe(1)
    expect(many.heights[0]).toBe(9)
  })
})

describe('switching', () => {
  const map = { getZoom: () => 12, getBearing: () => 30 }
  it('keeps the zoom on the city map and goes close to the buildings on others', () => {
    expect(cameraFor(true, { cityScene: true, map })).toMatchObject({ zoom: 12, pitch: 55 })
    expect(cameraFor(true, { cityScene: false, map })).toMatchObject({ zoom: 15.5, pitch: 55 })
    expect(cameraFor(false, { cityScene: true, map })).toMatchObject({ pitch: 0, bearing: 0 })
  })

  it('keeps showing the pins when the 3D view cannot start', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <MapContext value={{ map: {}, version: 1, base: 'roadmap', corners: {} }}>
        <City3D points={[]} categories={{}} fallback={<p>pins</p>} />
      </MapContext>,
    )
    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(screen.getByText('pins')).toBeTruthy()
    warn.mockRestore()
  })
})

describe('pin images', () => {
  it('leaves names that are not ours to the map', () => {
    const map = { hasImage: () => false, addImage: vi.fn() }
    handleMissingImage(map, 'some-sprite')
    expect(map.addImage).not.toHaveBeenCalled()
  })
})
