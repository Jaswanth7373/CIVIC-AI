/**
 * Unit tests of the map system's plain logic: providers, map versions and styles, URL state, preferences, the
 * compact /complaints/geo/ rows, GeoJSON for pins, and the explorer's calculations. jsdom has no WebGL, so
 * MapLibre itself is mocked; nothing here draws a map.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('maplibre-gl', () => ({ setWorkerUrl: () => {}, Map: class {}, Marker: class {}, Popup: class {}, ScaleControl: class {} }))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?url', () => ({ default: '/worker.mjs' }))
vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))
vi.mock('./api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

import { getProvider, FALLBACK_PROVIDER } from './providers'
import { availableBaseLayers, buildStyle, effectiveBaseLayer, isBaseId } from './baseLayers'
import { decodeFilters, decodeView, encodeFilters, encodeView, filtersToApi } from './urlState'
import { readPrefs, writePrefs } from './mapPrefs'
import { decodeGeoRows } from '@/services/mapService'
import { complaintFeatures, badgeOffsets } from './features'
import { circlePolygon, distanceMeters, geometryContains, ringAreaMeters } from './engine'
import { duplicateGroups, pointsInView, sortJobs, toCsv, wardStats } from './explorer/analysis'
import { formatArea, formatDuration, navigationLinks, nearbyPoints, polygonArea, readRecent, rememberRecent, suggestionOptions } from './explorer/helpers'

describe('providers', () => {
  it('defaults to OpenFreeMap without keys and offers no keyed overlays', () => {
    const provider = getProvider({})
    expect(provider.id).toBe('openfreemap')
    expect(provider.transit).toBeNull()
    expect(provider.traffic).toBeNull()
    expect(provider.warning).toBeNull()
  })

  it('falls back with a warning when a keyed provider has no key', () => {
    const provider = getProvider({ VITE_MAP_PROVIDER: 'maptiler' })
    expect(provider.id).toBe('openfreemap')
    expect(provider.warning).toMatch(/VITE_MAPTILER_KEY/)
    expect(getProvider({ VITE_MAP_PROVIDER: 'google' }).warning).toMatch(/Unknown/)
  })

  it('adds transit and traffic only with their keys', () => {
    const provider = getProvider({ VITE_THUNDERFOREST_KEY: 'k1', VITE_TOMTOM_KEY: 'k2' })
    expect(provider.transit).toBeTruthy()
    expect(provider.traffic).toBeTruthy()
    expect(availableBaseLayers(provider).map((layer) => layer.id)).toContain('transit')
    expect(availableBaseLayers(FALLBACK_PROVIDER).map((layer) => layer.id)).not.toContain('transit')
  })
})

describe('map versions', () => {
  const provider = getProvider({})

  it('follows the dark theme for Default and Minimal unless switched off', () => {
    expect(effectiveBaseLayer({ chosen: 'roadmap', theme: 'dark', provider })).toBe('dark')
    expect(effectiveBaseLayer({ chosen: 'minimal', theme: 'dark', provider })).toBe('dark')
    expect(effectiveBaseLayer({ chosen: 'roadmap', theme: 'dark', matchTheme: false, provider })).toBe('roadmap')
    expect(effectiveBaseLayer({ chosen: 'satellite', theme: 'dark', provider })).toBe('satellite')
  })

  it('falls back to the screen default, then Default, for unknown or unavailable versions', () => {
    expect(effectiveBaseLayer({ chosen: 'nope', theme: 'light', provider, fallback: 'minimal' })).toBe('minimal')
    expect(effectiveBaseLayer({ chosen: 'transit', theme: 'light', provider })).toBe('roadmap')
  })

  it('builds satellite from raster imagery and keeps CivicAI ids apart from base ids', async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ version: 8, glyphs: 'https://g/{fontstack}/{range}.pbf', sources: {}, layers: [] }) }))
    const style = await buildStyle('satellite', { provider, fetcher })
    expect(style.sources['civic-base-imagery'].type).toBe('raster')
    expect(style.glyphs).toContain('{fontstack}')
    expect(style.metadata['civic:layer']).toBe('satellite')
    expect(isBaseId('civic-base-imagery')).toBe(true)
    expect(isBaseId('civic-complaints-pins')).toBe(false)
  })

  it('rejects when the style cannot load (BaseMap then fails over)', async () => {
    const fetcher = vi.fn(async () => ({ ok: false, status: 503 }))
    await expect(buildStyle('minimal', { provider: { ...provider, styles: { ...provider.styles, minimal: 'https://down.example/x.json' } }, fetcher })).rejects.toThrow()
  })
})

describe('URL state', () => {
  it('round-trips the camera, version and layers', () => {
    const hash = encodeView({ zoom: 14.256, lat: 17.3850123, lng: 78.4867, bearing: 370, pitch: 45, base: 'satellite', layers: ['pins', 'heatmap'] })
    expect(hash).toBe('#map=14.26/17.38501/78.4867/10/45&base=satellite&layers=pins,heatmap')
    expect(decodeView(hash)).toEqual({ zoom: 14.26, lat: 17.38501, lng: 78.4867, bearing: 10, pitch: 45, base: 'satellite', layers: ['pins', 'heatmap'] })
  })

  it('ignores malformed or out-of-range hashes', () => {
    expect(decodeView('')).toBeNull()
    expect(decodeView('#map=abc')).toBeNull()
    expect(decodeView('#map=12/95/10')).toBeNull()
    expect(decodeView('#tab=ai')).toBeNull()
  })

  it('keeps filters in the query string and maps them to API names', () => {
    const params = encodeFilters({ status: ['assigned', 'in_progress'], priority: ['high'], emergency: true, review: false, from: '2026-10-01' }, new URLSearchParams('tab=x'))
    expect(params.toString()).toBe('tab=x&status=assigned%2Cin_progress&priority=high&from=2026-10-01&emergency=1')
    const filters = decodeFilters(params)
    expect(filters).toEqual({ status: ['assigned', 'in_progress'], priority: ['high'], from: '2026-10-01', emergency: true })
    expect(filtersToApi(filters)).toEqual({ status: 'assigned,in_progress', priority_level: 'high', date_from: '2026-10-01', is_emergency: true })
  })
})

describe('map preferences', () => {
  beforeEach(() => window.localStorage.clear())

  it('stores choices per screen and merges screen defaults', () => {
    expect(readPrefs('admin-map', { base: 'minimal' }).base).toBe('minimal')
    writePrefs('admin-map', { base: 'satellite', threeD: true })
    expect(readPrefs('admin-map', { base: 'minimal' })).toMatchObject({ base: 'satellite', threeD: true })
    expect(readPrefs('citizen-map').base).toBe('roadmap')
  })

  it('survives corrupt storage', () => {
    window.localStorage.setItem('civicai.map.x', '{not json')
    expect(readPrefs('x').base).toBe('roadmap')
  })
})

describe('complaint pins', () => {
  const payload = {
    fields: ['id', 'lat', 'lng', 'category', 'priority', 'status', 'emergency', 'created', 'overdue'],
    rows: [
      [1, 17.4, 78.4, 5, 'critical', 'assigned', true, 1_790_000_000, true],
      [2, 17.41, 78.41, 5, 'low', 'resolved', false, 1_790_086_400, false],
    ],
    categories: { 5: { name: 'Potholes', slug: 'pothole', color: '#d3341f' } },
    truncated: false,
  }

  it('decodes the compact rows', () => {
    const { points, categories } = decodeGeoRows(payload)
    expect(points[0]).toMatchObject({ id: 1, lat: 17.4, lng: 78.4, category: 5, priority: 'critical', emergency: true })
    expect(categories[5].slug).toBe('pothole')
  })

  it('makes GeoJSON with category colours, priority levels and closed / emergency flags', () => {
    const { points, categories } = decodeGeoRows(payload)
    const { features } = complaintFeatures(points, categories)
    expect(features[0].geometry.coordinates).toEqual([78.4, 17.4])
    expect(features[0].properties).toMatchObject({ color: '#d3341f', level: 3, critical: true, emergency: true, closed: false })
    expect(features[1].properties).toMatchObject({ closed: true, emergency: false })
  })

  it('skips points without a valid position', () => {
    expect(complaintFeatures([{ id: 3, lat: null, lng: 78 }, { id: 4, latitude: 0, longitude: 0 }]).features).toHaveLength(0)
  })

  it('pushes overlapping hotspot badges apart', () => {
    const project = ([lng, lat]) => ({ x: lng * 10, y: lat * 10 })
    const offsets = badgeOffsets(project, [{ longitude: 1, latitude: 1, count: 5 }, { longitude: 1, latitude: 1, count: 5 }])
    const gap = Math.hypot(offsets[1][0] - offsets[0][0], offsets[1][1] - offsets[0][1])
    expect(gap).toBeGreaterThanOrEqual(30)
  })
})

describe('geometry', () => {
  it('measures distances and areas', () => {
    expect(distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111_195, -2)
    const square = [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.01 }, { lat: 0.01, lng: 0.01 }, { lat: 0.01, lng: 0 }]
    expect(polygonArea(square)).toBeGreaterThan(1_200_000)
    expect(polygonArea(square)).toBeLessThan(1_250_000)
    expect(formatArea(1_234_000)).toMatch(/km²/)
    expect(formatArea(500)).toBe('500 m²')
  })

  it('draws metre circles and tests points in polygons', () => {
    const circle = circlePolygon([17.4, 78.4], 500)
    expect(circle.coordinates[0][0]).toEqual(circle.coordinates[0].at(-1))
    expect(ringAreaMeters(circle.coordinates[0])).toBeCloseTo(Math.PI * 500 * 500, -4)
    expect(geometryContains(circle, 78.4, 17.4)).toBe(true)
    expect(geometryContains(circle, 78.41, 17.41)).toBe(false)
  })
})

describe('explorer calculations', () => {
  const ward = { id: 9, bbox: [78.39, 17.39, 78.41, 17.41], geometry: { type: 'Polygon', coordinates: [[[78.39, 17.39], [78.41, 17.39], [78.41, 17.41], [78.39, 17.41], [78.39, 17.39]]] } }
  const points = [
    { id: 1, lat: 17.4, lng: 78.4, status: 'assigned', overdue: true, category: 5, priority: 'high' },
    { id: 2, lat: 17.4005, lng: 78.4005, status: 'submitted', category: 5, priority: 'critical' },
    { id: 3, lat: 17.5, lng: 78.5, status: 'assigned', category: 5, priority: 'low' },
    { id: 4, lat: 17.4001, lng: 78.4001, status: 'closed', category: 5, priority: 'low' },
    { id: 5, lat: 17.4002, lng: 78.4002, status: 'assigned', category: 6, priority: 'medium', jurisdiction: 9 },
  ]

  it('counts open and overdue complaints per ward (by id, else by shape)', () => {
    const stats = wardStats(points, [ward]).get(9)
    expect(stats).toMatchObject({ total: 4, open: 3, overdue: 1 })
    expect(stats.slaShare).toBeCloseTo(1 / 3)
  })

  it('groups open complaints of one category within 300 m as likely duplicates', () => {
    const groups = duplicateGroups(points, 300)
    expect(groups).toHaveLength(1)
    expect(groups[0].points.map((point) => point.id).sort()).toEqual([1, 2])
  })

  it('sorts jobs by urgency, then distance', () => {
    const sorted = sortJobs(points.slice(0, 3), { lat: 17.5, lng: 78.5 })
    expect(sorted.map((point) => point.id)).toEqual([2, 1, 3])
    expect(sorted[2].distance).toBe(0)
  })

  it('filters points in view and finds nearby ones', () => {
    expect(pointsInView(points, [78.39, 17.39, 78.41, 17.41]).map((point) => point.id)).toEqual([1, 2, 4, 5])
    expect(nearbyPoints(points, { lat: 17.4, lng: 78.4 }, 100).map((entry) => entry.point.id)).toEqual([1, 4, 5, 2])
  })

  it('writes safe CSV', () => {
    const csv = toCsv([{ a: '=HYPERLINK("x")', b: -12.5, c: 'x,y' }], [{ label: 'a', value: 'a' }, { label: 'b', value: 'b' }, { label: 'c', value: 'c' }])
    expect(csv).toBe('a,b,c\r\n"\'=HYPERLINK(""x"")",-12.5,"x,y"')
  })

  it('formats travel times and builds navigation hand-off links', () => {
    expect(formatDuration(30)).toBe('1 min')
    expect(formatDuration(3900)).toBe('1 h 5 min')
    const links = navigationLinks({ lat: 17.4, lng: 78.4 }, { lat: 17.3, lng: 78.3 })
    expect(links.google).toBe('https://www.google.com/maps/dir/?api=1&destination=17.4,78.4&origin=17.3,78.3&travelmode=driving')
    expect(links.apple).toContain('daddr=17.4,78.4')
  })
})

describe('search helpers', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => window.localStorage.clear())

  it('flattens a suggest answer into grouped options', () => {
    const options = suggestionOptions({
      complaints: [{ id: 7, complaint_number: 'CIV-1', title: 'Pothole', latitude: 17.4, longitude: 78.4 }],
      areas: [{ id: 2, name: 'Ward 3', code: 'W-3', kind: 'ward', bbox: [1, 2, 3, 4] }],
      landmarks: [{ id: 4, name: 'City school', zone_type: 'school', latitude: 17.3, longitude: 78.3 }],
      places: [{ display_name: 'Ameerpet, Hyderabad, Telangana', latitude: '17.43', longitude: '78.44' }],
    })
    expect(options.map((option) => option.kind)).toEqual(['complaint', 'area', 'landmark', 'place'])
    expect(options[3]).toMatchObject({ label: 'Ameerpet', detail: 'Hyderabad, Telangana', lat: 17.43, lng: 78.44 })
  })

  it('keeps the last six recent searches, newest first, without duplicates', () => {
    for (let i = 0; i < 8; i += 1) rememberRecent({ kind: 'place', label: `P${i}`, raw: { big: true } })
    rememberRecent({ kind: 'place', label: 'P3' })
    const recent = readRecent()
    expect(recent).toHaveLength(6)
    expect(recent[0].label).toBe('P3')
    expect(recent[0].raw).toBeUndefined()
  })
})
