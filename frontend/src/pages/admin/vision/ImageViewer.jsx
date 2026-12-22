/**
 * ImageViewer - the main panel of the Vision workspace.
 *
 * "Interactive" draws the report's boxes and masks as SVG over the analysed photo, in the photo's own pixel
 * coordinates (`viewBox` = analysed width x height), so they line up at any zoom. Clicking a shape selects the
 * object (the table below does the same and is the keyboard route). The other views show the server-rendered
 * panels (same coordinate system); "Compare" puts the original next to any panel.
 */
import { Minus, Plus, ScanSearch } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Button, Spinner, Switch } from '@/components/ui'
import { visionService } from '@/services/visionService'
import { cn } from '@/utils/cn'
import { PANEL_LABELS, domainColour } from './visionUtils'

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3]

function usePanelUrl(analysisId, name) {
  const [state, setState] = useState({ key: null, url: null, error: false })
  const key = analysisId && name ? `${analysisId}:${name}` : null
  useEffect(() => {
    if (!key) return undefined
    const controller = new AbortController()
    let url = null
    visionService
      .panelUrl(analysisId, name, { signal: controller.signal })
      .then((objectUrl) => {
        url = objectUrl
        setState({ key, url: objectUrl, error: false })
      })
      .catch((error) => {
        if (error?.name !== 'CanceledError' && error?.code !== 'ERR_CANCELED') setState({ key, url: null, error: true })
      })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [analysisId, name, key])
  return state.key === key ? state : { key, url: null, error: false }
}

function PanelImage({ analysisId, name, alt, children, width, height }) {
  const { url, error } = usePanelUrl(analysisId, name)
  if (error) return <p className="p-6 text-sm text-ink-3">This panel could not be loaded.</p>
  if (!url) {
    return (
      <div className="grid place-items-center bg-surface-2" style={{ aspectRatio: `${width} / ${height}` }}>
        <Spinner />
      </div>
    )
  }
  return (
    <div className="relative">
      <img src={url} alt={alt} className="block h-auto w-full select-none" draggable={false} />
      {children}
    </div>
  )
}

function Overlay({ report, selected, onSelect, layers }) {
  const width = report.image.analysed_width
  const height = report.image.analysed_height
  const stroke = Math.max(2, Math.round(width / 400))
  const objects = report.objects.filter((object) => layers.unidentified || object.status !== 'unidentified')
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="absolute inset-0 h-full w-full"
      role="group"
      aria-label="Detected objects on the photo"
    >
      {objects.map((object) => {
        const colour = object.status === 'unidentified' ? '#AAAAAA' : domainColour(object.domain)
        const isSelected = selected === object.id
        const [x1, y1, x2, y2] = object.box
        const dimmed = selected && !isSelected
        const points = object.polygon?.map(([x, y]) => `${x},${y}`).join(' ')
        return (
          <g
            key={object.id}
            opacity={dimmed ? 0.35 : 1}
            onClick={() => onSelect(isSelected ? null : object.id)}
            className="cursor-pointer"
          >
            <title>{`${object.id} ${object.label} (${object.status_label}, score ${object.confidence.toFixed(2)})`}</title>
            {layers.masks && points && object.status !== 'unidentified' && (
              <polygon points={points} fill={colour} fillOpacity={isSelected ? 0.5 : 0.3} stroke={colour} strokeWidth={stroke} />
            )}
            {layers.boxes && (
              <rect
                x={x1}
                y={y1}
                width={x2 - x1}
                height={y2 - y1}
                fill="transparent"
                stroke={isSelected ? '#FFFFFF' : colour}
                strokeWidth={isSelected ? stroke * 2 : stroke}
                strokeDasharray={object.status === 'unidentified' ? `${stroke * 4} ${stroke * 3}` : undefined}
              />
            )}
            {layers.boxes && (
              <text
                x={x1 + stroke}
                y={Math.max(y1 - stroke * 2, stroke * 8)}
                fill="#FFFFFF"
                stroke="#000000"
                strokeWidth={stroke}
                paintOrder="stroke"
                fontSize={Math.max(12, width / 60)}
                fontWeight="600"
              >
                {object.status === 'unidentified' ? `${object.id} ?` : `${object.id} ${object.label}`}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

export function ImageViewer({ analysis, selected, onSelect }) {
  const report = analysis.report
  const panels = useMemo(() => analysis.panel_names ?? [], [analysis.panel_names])
  const [view, setView] = useState('interactive')
  const [compareWith, setCompareWith] = useState('boxes')
  const [zoom, setZoom] = useState(1)
  const [layers, setLayers] = useState({ boxes: true, masks: true, unidentified: true })
  const views = useMemo(
    () => [{ id: 'interactive', label: 'Interactive' }, ...panels.map((name) => ({ id: name, label: PANEL_LABELS[name] ?? name })), { id: 'compare', label: 'Compare' }],
    [panels],
  )
  const width = report.image.analysed_width
  const height = report.image.analysed_height
  const zoomIndex = ZOOMS.indexOf(zoom)

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Image view" className="flex flex-wrap gap-1 rounded-lg bg-surface-2 p-1">
          {views.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={view === item.id}
              onClick={() => setView(item.id)}
              className={cn(
                'min-h-9 rounded-md px-3 text-sm font-medium transition-colors',
                view === item.id ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button size="icon" variant="ghost" aria-label="Zoom out" disabled={zoomIndex <= 0} onClick={() => setZoom(ZOOMS[zoomIndex - 1])} leftIcon={Minus} />
          <span className="w-12 text-center text-sm tabular-nums text-ink-2" aria-live="polite">{Math.round(zoom * 100)}%</span>
          <Button size="icon" variant="ghost" aria-label="Zoom in" disabled={zoomIndex >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[zoomIndex + 1])} leftIcon={Plus} />
        </div>
      </div>

      {view === 'interactive' && (
        <div className="flex flex-wrap gap-4 text-sm text-ink-2">
          <Switch checked={layers.boxes} onCheckedChange={(checked) => setLayers((v) => ({ ...v, boxes: checked }))} label="Boxes" />
          <Switch checked={layers.masks} onCheckedChange={(checked) => setLayers((v) => ({ ...v, masks: checked }))} label="Masks" />
          <Switch checked={layers.unidentified} onCheckedChange={(checked) => setLayers((v) => ({ ...v, unidentified: checked }))} label="Unidentified regions" />
        </div>
      )}
      {view === 'compare' && (
        <label className="flex items-center gap-2 text-sm text-ink-2">
          Compare the original with
          <select className="rounded-md border border-line bg-surface px-2 py-1" value={compareWith} onChange={(event) => setCompareWith(event.target.value)}>
            {panels.filter((name) => name !== 'original').map((name) => (
              <option key={name} value={name}>{PANEL_LABELS[name] ?? name}</option>
            ))}
          </select>
        </label>
      )}

      <div className="max-h-[70dvh] overflow-auto rounded-xl border border-line bg-surface-2">
        <div style={{ width: `${zoom * 100}%` }} className={cn(view === 'compare' && 'grid grid-cols-2 gap-1')}>
          {view === 'interactive' && (
            <PanelImage analysisId={analysis.id} name="original" alt="The analysed photo" width={width} height={height}>
              <Overlay report={report} selected={selected} onSelect={onSelect} layers={layers} />
            </PanelImage>
          )}
          {view !== 'interactive' && view !== 'compare' && (
            <PanelImage analysisId={analysis.id} name={view} alt={`${PANEL_LABELS[view]} panel`} width={width} height={height} />
          )}
          {view === 'compare' && (
            <>
              <PanelImage analysisId={analysis.id} name="original" alt="Original photo" width={width} height={height} />
              <PanelImage analysisId={analysis.id} name={compareWith} alt={`${PANEL_LABELS[compareWith]} panel`} width={width} height={height} />
            </>
          )}
        </div>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-ink-3">
        <ScanSearch className="size-3.5" aria-hidden="true" />
        {width} x {height} px analysed
        {report.image.width !== width ? ` (photo ${report.image.width} x ${report.image.height})` : ''}. Every panel uses the same coordinates.
      </p>
    </div>
  )
}
