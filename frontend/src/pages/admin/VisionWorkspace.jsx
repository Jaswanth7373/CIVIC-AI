/**
 * Vision AI (/admin/vision) - the workspace of the multi-domain Vision Intelligence Engine V2
 * (backend ai/vision_v2, apps/vision; docs/VISION_V2.md).
 *
 * Left: upload a photo (or pick a complaint), automatic or domain-specific analysis, history.
 * Main: the photo with interactive boxes and masks, the server-rendered panels, compare, zoom, downloads.
 * Right: domains, objects, damage, safety notes, suggested department and severity, interpretation.
 * Bottom: the object table with human verification, domain statistics and model information.
 * The analysis runs in the background; this page polls until it is finished. `?id=` opens an analysis.
 */
import { Download, FileJson, FileSpreadsheet, ImageUp, RefreshCw, ScanEye } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, EmptyState, Input, PageHeader, Spinner, Textarea } from '@/components/ui'
import { useToast } from '@/hooks/useToast'
import { visionService } from '@/services/visionService'
import { PageSections } from '@/pages/shared/components/PageSections'
import { ImageViewer } from './vision/ImageViewer'
import { ObjectTable } from './vision/ObjectTable'
import { ResultSummary } from './vision/ResultSummary'
import { ANALYSIS_STATUS, PANEL_LABELS, REVIEW_STATUS, domainColour, domainLabels, isFinished, percent } from './vision/visionUtils'

const POLL_MS = 2000

function apiError(error, fallback) {
  return error?.response?.data?.detail ?? error?.message ?? fallback
}

function UploadPanel({ models, onCreated }) {
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [mode, setMode] = useState('auto')
  const [domains, setDomains] = useState([])
  const [complaint, setComplaint] = useState('')
  const [groundTruth, setGroundTruth] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!file) return undefined
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    let parsed
    if (groundTruth.trim()) {
      try {
        parsed = JSON.parse(groundTruth)
      } catch {
        setError('Ground truth must be valid JSON.')
        return
      }
    }
    setBusy(true)
    try {
      const created = await visionService.create({
        image: file ?? undefined,
        complaint: !file && complaint ? Number(complaint) : undefined,
        domains: mode === 'domains' ? domains : [],
        groundTruth: parsed,
      })
      onCreated(created)
    } catch (err) {
      setError(apiError(err, 'The analysis could not be started.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title="New analysis" icon={ImageUp} />
      <CardBody>
        <form className="space-y-4" onSubmit={submit}>
          <label className="block text-sm text-ink-2">
            Photo (JPG, PNG or WebP)
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              className="mt-1 block w-full text-sm file:mr-3 file:min-h-10 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:text-ink"
            />
          </label>
          {preview && file && <img src={preview} alt="Selected photo" className="max-h-48 w-full rounded-lg object-contain" />}
          {!file && (
            <label className="block text-sm text-ink-2">
              Or a complaint's photo (complaint id)
              <Input inputMode="numeric" value={complaint} onChange={(event) => setComplaint(event.target.value.replace(/\D/g, ''))} placeholder="e.g. 42" />
            </label>
          )}
          <fieldset className="space-y-2">
            <legend className="text-sm text-ink-2">Analysis</legend>
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <input type="radio" name="mode" value="auto" checked={mode === 'auto'} onChange={() => setMode('auto')} />
              Automatic (every domain)
            </label>
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <input type="radio" name="mode" value="domains" checked={mode === 'domains'} onChange={() => setMode('domains')} />
              Only selected domains
            </label>
            {mode === 'domains' && (
              <div className="grid grid-cols-1 gap-1 pl-6">
                {(models?.domains ?? []).map((domain) => (
                  <Checkbox
                    key={domain.key}
                    label={domain.label}
                    checked={domains.includes(domain.key)}
                    onChange={(event) =>
                      setDomains((current) => (event.target.checked ? [...current, domain.key] : current.filter((key) => key !== domain.key)))
                    }
                  />
                ))}
              </div>
            )}
          </fieldset>
          {file && (
            <details className="text-sm">
              <summary className="cursor-pointer text-ink-2">Ground truth (optional)</summary>
              <p className="mt-1 text-xs text-ink-3">
                Only for a photo you annotated by hand: a JSON list of {'{'}"key", "box": [x1, y1, x2, y2]{'}'} in photo pixels. It adds a
                ground-truth panel; it is never generated.
              </p>
              <Textarea rows={3} value={groundTruth} onChange={(event) => setGroundTruth(event.target.value)} className="mt-1 font-mono text-xs" />
            </details>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" fullWidth loading={busy} disabled={(!file && !complaint) || (mode === 'domains' && !domains.length)} leftIcon={ScanEye}>
            Start analysis
          </Button>
        </form>
      </CardBody>
    </Card>
  )
}

function HistoryList({ items, current, onOpen, labels }) {
  return (
    <Card>
      <CardHeader title="History" />
      <CardBody className="p-0">
        {items.length === 0 ? (
          <p className="p-4 text-sm text-ink-3">No analyses yet.</p>
        ) : (
          <ul className="max-h-[22rem] divide-y divide-line overflow-y-auto">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onOpen(item.id)}
                  aria-current={String(item.id) === String(current) ? 'true' : undefined}
                  className="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-surface-2 aria-[current=true]:bg-primary-soft"
                >
                  <span className="font-mono text-ink-3">#{item.id}</span>
                  <span className="min-w-0 flex-1 truncate text-ink">
                    {labels[item.primary_domain] ?? (item.status === 'done' ? 'No domain' : '')}
                    {item.complaint_number && <span className="block text-xs text-ink-3">{item.complaint_number}</span>}
                  </span>
                  <Badge size="sm" tone={ANALYSIS_STATUS[item.status]?.tone}>{ANALYSIS_STATUS[item.status]?.label}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  )
}

function ModelInfo({ models, stats, report }) {
  const evaluation = models?.evaluation
  const labels = domainLabels(models)
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader title="This photo by domain" />
        <CardBody>
          {report ? (
            <ul className="space-y-1 text-sm">
              {report.domains.filter((d) => d.objects).map((domain) => (
                <li key={domain.key} className="flex items-center gap-2">
                  <span className="size-2.5 rounded-full" style={{ background: domainColour(domain.key) }} aria-hidden="true" />
                  <span className="flex-1 text-ink">{domain.label}</span>
                  <span className="tabular-nums text-ink-3">{domain.objects} object(s)</span>
                </li>
              ))}
              {!report.domains.some((d) => d.objects) && <li className="text-ink-3">No identified objects.</li>}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">Open an analysis.</p>
          )}
          {stats && (
            <>
              <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-ink-3">All analyses</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {stats.objects_by_domain.slice(0, 6).map((row) => (
                  <li key={row.domain} className="flex justify-between gap-2">
                    <span className="text-ink">{labels[row.domain] ?? row.domain}</span>
                    <span className="tabular-nums text-ink-3">{row.objects} ({row.high} high)</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Verification" />
        <CardBody className="space-y-2 text-sm">
          {stats ? (
            <>
              <p className="text-ink-2">{stats.needs_review} finished analyses wait for a review.</p>
              <ul className="space-y-1">
                {stats.review_agreement.map((row) => (
                  <li key={row.status} className="flex justify-between gap-2">
                    <span className="text-ink">{row.status.replace('_', ' ')}</span>
                    <span className="tabular-nums text-ink-3">
                      {row.reviewed ? `${percent(row.precision)} confirmed of ${row.reviewed}` : 'not reviewed yet'}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-ink-3">Share of reviewed objects a person confirmed, per status: the precision measured in use.</p>
            </>
          ) : (
            <Spinner />
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Models" />
        <CardBody className="space-y-2 text-sm text-ink-2">
          {models ? (
            <>
              <p>
                Detector: <span className="text-ink">{models.open_vocabulary?.model}</span> ({models.open_vocabulary?.framework}, open vocabulary,{' '}
                {models.taxonomy?.objects} objects in {models.taxonomy?.domains} domains)
              </p>
              <p>Cross-check: <span className="text-ink">{models.cross_check?.model}</span></p>
              <p>
                Trained domain models:{' '}
                <span className="text-ink">{Object.keys(models.domain_models ?? {}).length ? Object.keys(models.domain_models).join(', ') : 'none yet'}</span>
              </p>
              <p>Thresholds: {models.thresholds?.calibrated ? 'calibrated on labelled data' : 'defaults (not yet calibrated)'}</p>
              {evaluation ? (
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Latest evaluation</p>
                  {Object.entries(evaluation.sets ?? {}).map(([name, set]) => (
                    <p key={name}>
                      {name}: mAP50 {set.map50 ?? '-'}, F1 {set.identified?.f1 ?? '-'} ({set.images} images)
                    </p>
                  ))}
                  {evaluation.routing && <p>Domain routing: top-1 {percent(evaluation.routing.top1_accuracy)} on {evaluation.routing.images} real photos</p>}
                </div>
              ) : (
                <p>No evaluation report yet (scripts/vision_v2/evaluate.py).</p>
              )}
            </>
          ) : (
            <Spinner />
          )}
        </CardBody>
      </Card>
    </div>
  )
}

export default function VisionWorkspace() {
  const [params, setParams] = useSearchParams()
  const currentId = params.get('id')
  const toast = useToast()
  const [models, setModels] = useState(null)
  const [stats, setStats] = useState(null)
  const [history, setHistory] = useState([])
  const [analysis, setAnalysis] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [selected, setSelected] = useState(null)
  const [saving, setSaving] = useState(false)
  const labels = useMemo(() => domainLabels(models), [models])

  const refreshLists = useCallback(() => {
    visionService.list({ page_size: 30 }).then((data) => setHistory(data.results ?? data)).catch(() => {})
    visionService.stats().then(setStats).catch(() => {})
  }, [])

  useEffect(() => {
    visionService.models().then(setModels).catch((error) => setLoadError(apiError(error, 'Could not load the vision engine information.')))
    refreshLists()
  }, [refreshLists])

  useEffect(() => {
    if (!currentId) return undefined
    let timer
    let cancelled = false
    const load = async () => {
      try {
        const data = await visionService.get(currentId)
        if (cancelled) return
        setAnalysis(data)
        if (!isFinished(data)) timer = window.setTimeout(load, POLL_MS)
        else refreshLists()
      } catch (error) {
        if (!cancelled) setLoadError(apiError(error, 'Could not load this analysis.'))
      }
    }
    load()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [currentId, refreshLists])

  const open = (id) => {
    setSelected(null)
    setLoadError('')
    setAnalysis(null)
    setParams({ id: String(id) })
  }

  const review = async (payload) => {
    setSaving(true)
    try {
      setAnalysis(await visionService.review(analysis.id, payload))
      refreshLists()
    } catch (error) {
      toast.error('The review could not be saved', apiError(error, ''))
    } finally {
      setSaving(false)
    }
  }

  const shown = analysis && String(analysis.id) === String(currentId) ? analysis : null
  const done = shown?.status === 'done'

  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Reports"
        title="Vision AI"
        description="Multi-domain photo analysis: civic objects, visible damage, masks and a structured report. Every finding comes from the models; uncertain ones are marked for review."
        actions={
          done && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" leftIcon={Download} onClick={() => visionService.downloadPanel(shown.id, 'boxes')}>Annotated image</Button>
              <Button size="sm" variant="outline" leftIcon={FileJson} onClick={() => visionService.downloadReport(shown.id, 'json')}>Report (JSON)</Button>
              <Button size="sm" variant="outline" leftIcon={FileSpreadsheet} onClick={() => visionService.downloadReport(shown.id, 'csv')}>Objects (CSV)</Button>
            </div>
          )
        }
      />
      <PageSections>
        {models && !models.available && (
          <Alert tone="warning" title="The vision engine is not installed on this server">
            {models.reason}. Run <code>python manage.py vision_v2_setup</code> in backend/.
          </Alert>
        )}
        {loadError && <Alert tone="danger">{loadError}</Alert>}

        <div className="grid gap-4 xl:grid-cols-[18rem_minmax(0,1fr)_20rem]">
          <div className="space-y-4">
            <UploadPanel models={models} onCreated={(created) => { open(created.id); refreshLists() }} />
            <HistoryList items={history} current={currentId} onOpen={open} labels={labels} />
          </div>

          <div className="min-w-0">
            {!currentId && (
              <EmptyState icon={ScanEye} title="No analysis open" description="Upload a photo or open one from the history." />
            )}
            {currentId && !shown && !loadError && (
              <div className="grid min-h-64 place-items-center"><Spinner /></div>
            )}
            {shown && !isFinished(shown) && (
              <Card>
                <CardBody className="flex items-center gap-3">
                  <Spinner />
                  <p className="text-sm text-ink-2">
                    {shown.status === 'queued' ? 'Waiting for a worker' : 'Analysing'} - the models run in the background (a few seconds per photo, longer the first time).
                  </p>
                </CardBody>
              </Card>
            )}
            {shown?.status === 'failed' && (
              <Alert
                tone="danger"
                title="The analysis failed"
                action={<Button size="sm" variant="outline" leftIcon={RefreshCw} onClick={async () => { await visionService.retry(shown.id); open(shown.id) }}>Retry</Button>}
              >
                {shown.error}
              </Alert>
            )}
            {done && (
              <Card>
                <CardBody>
                  <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-ink-2">
                    <Badge tone={REVIEW_STATUS[shown.review_status]?.tone}>{REVIEW_STATUS[shown.review_status]?.label}</Badge>
                    {shown.needs_review && <Badge tone="yellow">Needs review</Badge>}
                    {shown.urgent_inspection && <Badge tone="red">Qualified inspection suggested</Badge>}
                    {shown.complaint_number && <span>Complaint {shown.complaint_number}</span>}
                    <span className="ml-auto text-xs text-ink-3">{shown.duration_ms} ms, {shown.engine_version}</span>
                  </div>
                  <ImageViewer analysis={shown} selected={selected} onSelect={setSelected} />
                  <p className="mt-2 text-xs text-ink-3">
                    Panels: {(shown.panel_names ?? []).map((name) => PANEL_LABELS[name]).join(', ')}.
                    {!shown.panel_names?.includes('ground_truth') && ' No ground truth was supplied for this photo, so none is shown.'}
                  </p>
                </CardBody>
              </Card>
            )}
          </div>

          <div className="min-w-0">{done && <ResultSummary analysis={shown} />}</div>
        </div>

        {done && (
          <Card>
            <CardHeader title="Objects" description="Select a row to highlight the object on the photo. Confirm, reject or relabel to record the verification." />
            <CardBody>
              <ObjectTable key={shown.id} analysis={shown} models={models} selected={selected} onSelect={setSelected} onReview={review} saving={saving} />
            </CardBody>
          </Card>
        )}
        <ModelInfo models={models} stats={stats} report={done ? shown.report : null} />
      </PageSections>
    </div>
  )
}
