/**
 * WardsTab - draw and edit wards and zones (the jurisdictions that route complaints and shade the city map).
 *
 * Data: GET /jurisdictions/?geometry=1&all=1 (inactive ones too); POST /jurisdictions/, PATCH and DELETE
 * /jurisdictions/{id}/ (admins; each change is audit-logged). The backend checks the shape (closed rings, at least
 * three corners, 2000 positions at most) and that codes are unique.
 *
 * Drawing: "New ward" or "Edit shape" turns map clicks into corners; corners are draggable handles (keyboard: focus
 * a handle and use "Remove last corner"); Undo / Clear. Only the outer ring is edited - holes and multi-part shapes
 * imported from GeoJSON keep their other parts.
 */
import { MapPinned, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { BaseMap, FitBounds, Marker, useMapContext } from '@/components/maps'
import { formatArea, polygonArea, useMapClicks } from '@/components/maps/explorer/helpers'
import { SketchLayer } from '@/components/maps/explorer/MeasureTool'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Skeleton } from '@/components/ui/Skeleton'
import { Switch } from '@/components/ui/Switch'
import { useApi } from '@/hooks/useApi'
import { useConfirm } from '@/hooks/useConfirm'
import { useToast } from '@/hooks/useToast'
import { mapService } from '@/services/mapService'
import { getErrorMessage, getFieldErrors } from '@/utils/errors'

const KINDS = [
  { value: 'ward', label: 'Ward' },
  { value: 'zone', label: 'Zone' },
]

function outerRing(geometry) {
  const ring = geometry?.type === 'Polygon' ? geometry.coordinates?.[0] : geometry?.type === 'MultiPolygon' ? geometry.coordinates?.[0]?.[0] : null
  if (!ring?.length) return []
  const open = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring
  return open.map(([lng, lat]) => ({ lat, lng }))
}

function withOuterRing(geometry, points) {
  const ring = points.map((point) => [Number(point.lng.toFixed(6)), Number(point.lat.toFixed(6))])
  ring.push(ring[0])
  if (geometry?.type === 'Polygon') return { type: 'Polygon', coordinates: [ring, ...geometry.coordinates.slice(1)] }
  if (geometry?.type === 'MultiPolygon') return { type: 'MultiPolygon', coordinates: [[ring, ...geometry.coordinates[0].slice(1)], ...geometry.coordinates.slice(1)] }
  return { type: 'Polygon', coordinates: [ring] }
}

/** Inside the map: all wards (outlines), the shape being drawn, its corner handles, clicks add corners. */
function Editor({ wards, editing, points, setPoints, selectedId }) {
  const { map } = useMapContext()
  useMapClicks(map, (point) => setPoints((current) => [...current, point]), Boolean(editing))
  const others = useMemo(() => wards.filter((ward) => ward.id !== editing?.id), [wards, editing])
  return (
    <>
      {others.map((ward) => (
        <SketchLayer key={ward.id} id={`civic-ward-${ward.id}`} points={outerRing(ward.geometry)} closed color={ward.id === selectedId ? '#0b6e4f' : ward.is_active === false ? '#8c9a96' : '#2b3a8c'} />
      ))}
      {editing ? <SketchLayer id="civic-ward-draft" points={points} closed={points.length >= 3} color="#d3341f" /> : null}
      {editing
        ? points.map((point, index) => (
            <Marker
              key={index}
              position={[point.lat, point.lng]}
              anchor="center"
              draggable
              zIndex={5}
              ariaLabel={`Corner ${index + 1}`}
              onDragEnd={(at) => setPoints((current) => current.map((item, i) => (i === index ? at : item)))}
            >
              <span className="block size-4 cursor-grab rounded-full border-2 border-[#d3341f] bg-white shadow" />
            </Marker>
          ))
        : null}
    </>
  )
}

export function WardsTab() {
  const toast = useToast()
  const confirm = useConfirm()
  const wards = useApi(() => mapService.jurisdictions({ geometry: true, all: true }), [])
  const [editing, setEditing] = useState(null) // {id?, name, code, kind, is_active, geometry}
  const [points, setPoints] = useState([])
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const list = useMemo(() => (Array.isArray(wards.data) ? wards.data : []), [wards.data])
  const fitPoints = useMemo(() => list.flatMap((ward) => outerRing(ward.geometry)).map((point) => ({ latitude: point.lat, longitude: point.lng })), [list])

  const startNew = () => {
    setEditing({ name: '', code: '', kind: 'ward', is_active: true, geometry: null })
    setPoints([])
    setErrors({})
  }
  const startEdit = (ward) => {
    setEditing({ ...ward })
    setPoints(outerRing(ward.geometry))
    setErrors({})
    setSelectedId(ward.id)
  }
  const cancel = () => {
    setEditing(null)
    setPoints([])
    setErrors({})
  }

  const save = async () => {
    if (points.length < 3) {
      setErrors({ geometry: ['Click at least three corners on the map.'] })
      return
    }
    setSaving(true)
    const body = { name: editing.name.trim(), code: editing.code.trim(), kind: editing.kind, is_active: editing.is_active, geometry: withOuterRing(editing.geometry, points) }
    try {
      if (editing.id) await mapService.updateJurisdiction(editing.id, body)
      else await mapService.createJurisdiction(body)
      toast.success(editing.id ? `${body.name} saved.` : `${body.name} created.`)
      cancel()
      wards.refetch()
    } catch (error) {
      setErrors(getFieldErrors(error) ?? {})
      toast.error(getErrorMessage(error, 'Could not save the ward.'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (ward) => {
    const ok = await confirm({
      title: `Delete ${ward.name}?`,
      message: 'Complaints keep the ward they were filed in, but new complaints are no longer matched to it. To pause it instead, edit it and switch it off.',
      confirmLabel: 'Delete ward',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await mapService.deleteJurisdiction(ward.id)
      toast.success(`${ward.name} deleted.`)
      wards.refetch()
    } catch (error) {
      toast.error(getErrorMessage(error, 'Could not delete the ward.'))
    }
  }

  const fieldError = (name) => {
    const value = errors?.[name]
    return Array.isArray(value) ? value.join(' ') : value
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <Card>
        <CardHeader title="Map" description={editing ? 'Click the map to add corners; drag a corner to move it.' : 'Wards and zones that route complaints and shade the city map.'} />
        <CardBody>
          {wards.loading && !wards.data ? (
            <Skeleton className="h-[420px] w-full rounded-xl" />
          ) : (
            <BaseMap height={null} className="h-[360px] sm:h-[460px]" label="Wards map" screen="admin-wards" controls={['zoom', 'compass', 'layers', 'scale', 'fullscreen']}>
              <Editor wards={list} editing={editing} points={points} setPoints={setPoints} selectedId={selectedId} />
              {!editing && fitPoints.length ? <FitBounds points={fitPoints} padding={36} maxZoom={15} /> : null}
            </BaseMap>
          )}
          {editing ? (
            <p className="mt-2 text-xs text-ink-2" aria-live="polite">
              {points.length} corner{points.length === 1 ? '' : 's'}
              {points.length >= 3 ? `, ${formatArea(polygonArea(points))}` : ''}
            </p>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        {editing ? (
          <>
            <CardHeader title={editing.id ? `Edit ${editing.name || 'ward'}` : 'New ward or zone'} />
            <CardBody className="space-y-3">
              <label className="block text-sm font-semibold">
                Name
                <input value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} maxLength={120} className="mt-1 block h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm font-normal" />
                {fieldError('name') ? <span className="mt-1 block text-xs text-signal-600">{fieldError('name')}</span> : null}
              </label>
              <label className="block text-sm font-semibold">
                Code
                <input value={editing.code} onChange={(event) => setEditing({ ...editing, code: event.target.value })} maxLength={40} placeholder="W-12" className="mt-1 block h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm font-normal uppercase" />
                {fieldError('code') ? <span className="mt-1 block text-xs text-signal-600">{fieldError('code')}</span> : null}
              </label>
              <label className="block text-sm font-semibold">
                Kind
                <select value={editing.kind} onChange={(event) => setEditing({ ...editing, kind: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm font-normal">
                  {KINDS.map((kind) => (
                    <option key={kind.value} value={kind.value}>
                      {kind.label}
                    </option>
                  ))}
                </select>
              </label>
              <Switch label="Active" description="Inactive wards are kept but no longer match new complaints." checked={editing.is_active !== false} onCheckedChange={(checked) => setEditing({ ...editing, is_active: checked })} />
              {fieldError('geometry') ? <p className="m-0 text-xs text-signal-600">{fieldError('geometry')}</p> : null}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="ghost" leftIcon={Undo2} disabled={!points.length} onClick={() => setPoints((current) => current.slice(0, -1))}>
                  Remove last corner
                </Button>
                <Button size="sm" variant="ghost" disabled={!points.length} onClick={() => setPoints([])}>
                  Clear shape
                </Button>
              </div>
              <div className="flex gap-2 border-t border-line pt-3">
                <Button onClick={save} loading={saving} disabled={!editing.name.trim() || !editing.code.trim()}>
                  Save
                </Button>
                <Button variant="outline" onClick={cancel}>
                  Cancel
                </Button>
              </div>
            </CardBody>
          </>
        ) : (
          <>
            <CardHeader title="Wards and zones" actions={<Button size="sm" leftIcon={Plus} onClick={startNew}>New ward</Button>} />
            <CardBody>
              {wards.error ? (
                <ErrorState title="Wards could not be loaded" error={wards.error} onRetry={() => wards.refetch()} />
              ) : list.length ? (
                <ul className="m-0 list-none space-y-1 p-0">
                  {list.map((ward) => (
                    <li key={ward.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-2">
                      <button type="button" onClick={() => setSelectedId(ward.id)} className="min-w-0 flex-1 text-left">
                        <span className="block truncate text-sm font-semibold">{ward.name}</span>
                        <span className="block text-xs text-ink-3">
                          {ward.code} · {ward.kind}
                        </span>
                      </button>
                      {ward.is_active === false ? <Badge tone="neutral" size="sm">Inactive</Badge> : null}
                      <Button size="sm" variant="ghost" leftIcon={Pencil} onClick={() => startEdit(ward)} aria-label={`Edit ${ward.name}`}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" leftIcon={Trash2} onClick={() => remove(ward)} aria-label={`Delete ${ward.name}`} />
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState bordered={false} icon={MapPinned} title="No wards yet" description="Draw the first ward on the map, or load demo zones with: python manage.py seed_demo_wards" />
              )}
            </CardBody>
          </>
        )}
      </Card>
    </div>
  )
}

export default WardsTab
