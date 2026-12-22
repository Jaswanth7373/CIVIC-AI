/**
 * Component tests of the map controls with a fake map (jsdom has no WebGL): the layer switcher (versions, theme
 * matching, 3D, data layers, closing with Escape) and the search box (debounced suggest call with the map centre,
 * grouped results, keyboard pick, recent searches).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('maplibre-gl', () => ({ setWorkerUrl: () => {}, Map: class {}, Marker: class {}, Popup: class {}, ScaleControl: class {} }))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?url', () => ({ default: '/worker.mjs' }))
vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/services/mapService', () => ({ mapService: { suggest: vi.fn() } }))

import { mapService } from '@/services/mapService'
import { availableBaseLayers } from './baseLayers'
import { LayersControl } from './controls/LayersControl'
import { SearchBox } from './explorer/SearchBox'
import { MapContext } from './mapContext'
import { getProvider } from './providers'

const provider = getProvider({})

function fakeMap() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  return { getContainer: () => container, getZoom: () => 12, easeTo: vi.fn(), getCenter: () => ({ lat: 17.385, lng: 78.4867 }) }
}

function Harness({ map, children, initial = {} }) {
  const [prefs, setPrefsState] = useState({ base: 'roadmap', matchTheme: true, threeD: false, traffic: false, ...initial })
  const [corners] = useState(() => {
    const element = document.createElement('div')
    document.body.appendChild(element)
    return { topright: element, topleft: element, bottomleft: element, bottomright: element }
  })
  const value = {
    map,
    version: 1,
    base: prefs.base,
    prefs,
    setPrefs: (update) => setPrefsState((current) => ({ ...current, ...update })),
    provider,
    bases: availableBaseLayers(provider),
    theme: 'light',
    corners,
    status: { degraded: false },
    interactive: true,
  }
  return (
    <MapContext value={value}>
      {children}
      <output data-testid="prefs">{JSON.stringify(prefs)}</output>
    </MapContext>
  )
}

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  window.localStorage.clear()
  vi.useRealTimers()
})

describe('LayersControl', () => {
  it('lists the versions the provider offers and switches between them', () => {
    const map = fakeMap()
    render(
      <Harness map={map}>
        <LayersControl />
      </Harness>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Map layers: Default/ }))
    const dialog = screen.getByRole('dialog', { name: 'Map layers' })
    expect(dialog).toBeTruthy()
    for (const name of ['Default', 'Satellite', 'Hybrid', 'Terrain', 'Dark', 'Minimal']) expect(screen.getByRole('button', { name: new RegExp(`^${name}`) })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Transit/ })).toBeNull() // needs a key
    fireEvent.click(screen.getByRole('button', { name: /^Satellite/ }))
    expect(JSON.parse(screen.getByTestId('prefs').textContent).base).toBe('satellite')
    expect(screen.getByRole('button', { name: /^Satellite/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('turns 3D on with a tilt and shows the screen data layers', () => {
    const map = fakeMap()
    const onToggle = vi.fn()
    render(
      <Harness map={map}>
        <LayersControl dataLayers={[{ id: 'heatmap', label: 'Heatmap', checked: false, onToggle }]} />
      </Harness>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Map layers/ }))
    fireEvent.click(screen.getByRole('switch', { name: /3D buildings/ }))
    expect(JSON.parse(screen.getByTestId('prefs').textContent).threeD).toBe(true)
    expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({ pitch: 55 }))
    fireEvent.click(screen.getByRole('switch', { name: /Heatmap/ }))
    expect(onToggle).toHaveBeenCalledWith(true)
  })

  it('closes with Escape and gives focus back to the button', () => {
    render(
      <Harness map={fakeMap()}>
        <LayersControl />
      </Harness>,
    )
    const button = screen.getByRole('button', { name: /Map layers/ })
    fireEvent.click(button)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
  })
})

describe('SearchBox', () => {
  beforeEach(() => {
    mapService.suggest.mockReset()
    mapService.suggest.mockResolvedValue({
      complaints: [{ id: 7, complaint_number: 'CIV-2026-000007', title: 'Pothole on Main Road', latitude: 17.4, longitude: 78.4 }],
      areas: [],
      landmarks: [],
      places: [{ display_name: 'Ameerpet, Hyderabad', latitude: '17.43', longitude: '78.44' }],
    })
  })

  it('asks the backend near the map centre, groups results and picks with the keyboard', async () => {
    vi.useFakeTimers()
    const onPick = vi.fn()
    render(
      <Harness map={fakeMap()}>
        <SearchBox onPick={onPick} />
      </Harness>,
    )
    const input = screen.getByRole('combobox', { name: 'Search the map' })
    fireEvent.change(input, { target: { value: 'amee' } })
    await act(async () => {
      vi.advanceTimersByTime(350)
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(mapService.suggest).toHaveBeenCalledTimes(1)
    expect(mapService.suggest.mock.calls[0][0]).toBe('amee')
    expect(mapService.suggest.mock.calls[0][1]).toEqual({ lat: 17.385, lng: 78.4867 })
    expect(screen.getByText('Complaints')).toBeTruthy()
    expect(screen.getByText('Places')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ kind: 'place', label: 'Ameerpet', lat: 17.43, lng: 78.44 }))
  })

  it('offers recent searches when the field is empty', () => {
    window.localStorage.setItem('civicai.map.recent', JSON.stringify([{ kind: 'place', label: 'Charminar', lat: 17.36, lng: 78.47 }]))
    render(
      <Harness map={fakeMap()}>
        <SearchBox onPick={() => {}} />
      </Harness>,
    )
    fireEvent.focus(screen.getByRole('combobox', { name: 'Search the map' }))
    expect(screen.getByRole('listbox', { name: 'Recent searches' })).toBeTruthy()
    expect(screen.getByRole('option', { name: /Charminar/ })).toBeTruthy()
    expect(mapService.suggest).not.toHaveBeenCalled()
  })
})
