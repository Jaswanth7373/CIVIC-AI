/**
 * Job map (/officer/map) - the officer's day on a map.
 *
 * - The officer's open jobs (the backend scopes the pins to their assignments), live.
 * - Job list beside the map: most urgent first, then nearest (once "My location" is on), with Navigate (hands the
 *   trip to Google Maps for voice guidance) and Directions (route and turns on the map).
 * - Plan my route: the visiting order for up to 12 open jobs from where the officer is (POST /geo/trip/: nearest
 *   neighbour + 2-opt on road distances, straight lines when the routing service is down), drawn with numbered stops.
 * - Arrival: within 60 m of a job, a prompt offers "Mark arrival", which adds a timeline remark with the GPS distance.
 * - Share my location (opt-in): the control room sees the officer's position while it is on (refreshed at most
 *   once a minute, rounded to ~11 m, dropped after 15 minutes without an update). Off by default.
 */
import { CheckCircle2, ExternalLink, MapPinCheck, Navigation, Route, Share2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { distanceMeters, Marker } from '@/components/maps'
import { sortJobs, isOpen } from '@/components/maps/explorer/analysis'
import { RouteLayer } from '@/components/maps/explorer/DirectionsPanel'
import { formatDuration, navigationLinks } from '@/components/maps/explorer/helpers'
import { MapExplorer } from '@/components/maps/explorer/MapExplorer'
import { Button } from '@/components/ui/Button'
import { PageHeader } from '@/components/ui/PageHeader'
import { Switch } from '@/components/ui/Switch'
import { useToast } from '@/hooks/useToast'
import { complaintService } from '@/services/complaintService'
import { mapService } from '@/services/mapService'
import { LEVEL_META } from '@/utils/constants'
import { getErrorMessage } from '@/utils/errors'
import { formatDistance } from '@/utils/format'

const ARRIVAL_RADIUS_M = 60
const SHARE_EVERY_MS = 60_000
const TRIP_STOPS = 12

function TripStops({ trip, points }) {
  const byId = new Map(points.map((point) => [String(point.id), point]))
  return trip.order.map((id, index) => {
    const point = byId.get(String(id))
    if (!point) return null
    return (
      <Marker key={id} position={[point.lat, point.lng]} anchor="center" zIndex={4} ariaLabel={`Stop ${index + 1}: complaint ${id}`}>
        <span className="grid size-7 place-items-center rounded-full border-2 border-white bg-[#1f6feb] text-xs font-bold text-white shadow-md">{index + 1}</span>
      </Marker>
    )
  })
}

function JobPanel({ points, me, openComplaint, setDirections, categories, sharing, onSharing, trip, onPlan, planning, arrived }) {
  const jobs = useMemo(() => sortJobs(points.filter(isOpen), me), [points, me])
  return (
    <aside aria-label="My jobs" className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      <div className="space-y-3 border-b border-line p-3">
        <Switch
          label="Share my location"
          description={sharing ? 'The control room sees where you are while this is on.' : 'Off: nobody sees your position.'}
          checked={sharing}
          onCheckedChange={onSharing}
        />
        <Button variant="secondary" size="sm" leftIcon={Route} onClick={onPlan} loading={planning} disabled={!jobs.length}>
          Plan my route ({Math.min(jobs.length, TRIP_STOPS)} stops)
        </Button>
        {!me ? <p className="m-0 text-xs text-ink-3">Turn on My location (button on the map) to sort by distance and plan from where you are.</p> : null}
        {trip ? (
          <p className="m-0 text-xs text-ink-2">
            {trip.route?.distance_m ? `${formatDistance(trip.route.distance_m)} by road, about ${formatDuration(trip.route.duration_s)}.` : `${formatDistance(trip.straight_line_m)} in straight lines (the route service is not answering).`}
          </p>
        ) : null}
      </div>
      <h2 className="m-0 px-3 pb-1 pt-3 text-sm font-semibold">
        {jobs.length} open job{jobs.length === 1 ? '' : 's'} on the map
      </h2>
      <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-1">
        {jobs.map((job) => {
          const level = LEVEL_META[job.priority]
          const links = navigationLinks({ lat: job.lat, lng: job.lng }, me)
          const order = trip?.order?.findIndex((id) => String(id) === String(job.id))
          return (
            <li key={job.id} className="rounded-lg px-2 py-2 hover:bg-surface-2">
              <button type="button" onClick={() => openComplaint(job)} className="flex w-full items-start gap-2 text-left">
                {order != null && order >= 0 ? <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#1f6feb] text-[10px] font-bold text-white">{order + 1}</span> : <span aria-hidden className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: level?.color ?? '#6a7a77' }} />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">
                    #{job.id} {categories?.[job.category]?.name ?? 'Complaint'}
                  </span>
                  <span className="block text-xs text-ink-3">
                    {level?.label ?? ''}
                    {job.emergency ? ' · emergency' : ''}
                    {job.overdue ? ' · overdue' : ''}
                    {job.distance != null ? ` · ${formatDistance(job.distance)} away` : ''}
                  </span>
                </span>
                {arrived.has(job.id) ? <CheckCircle2 aria-label="Arrival marked" className="size-4 shrink-0 text-primary-ink" /> : null}
              </button>
              <div className="mt-1.5 flex gap-1.5 pl-6">
                <a href={links.google} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-semibold text-white pointer-coarse:min-h-11">
                  <ExternalLink aria-hidden className="size-3.5" /> Navigate<span className="sr-only"> to complaint {job.id} in Google Maps (new tab)</span>
                </a>
                <button type="button" onClick={() => setDirections({ lat: job.lat, lng: job.lng, label: `Complaint #${job.id}` })} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 text-xs font-semibold pointer-coarse:min-h-11">
                  <Navigation aria-hidden className="size-3.5" /> Directions
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </aside>
  )
}

export default function JobMap() {
  const toast = useToast()
  const [sharing, setSharing] = useState(false)
  const [trip, setTrip] = useState(null)
  const [planning, setPlanning] = useState(false)
  const [arrival, setArrival] = useState(null)
  const [arrived, setArrived] = useState(() => new Set())
  const lastShare = useRef(0)
  const [points, setPoints] = useState([])
  const dismissed = useRef(new Set())
  const [me, setMe] = useState(null)

  useEffect(() => {
    mapService
      .myLocation()
      .then((state) => setSharing(Boolean(state?.sharing)))
      .catch(() => {})
  }, [])

  const share = useCallback((fix) => {
    lastShare.current = Date.now()
    return mapService.shareMyLocation({ latitude: fix.lat, longitude: fix.lng, accuracy_m: fix.accuracy ?? null, heading: Number.isFinite(fix.heading) ? Math.round(fix.heading) : null })
  }, [])

  const onPosition = useCallback(
    (fix) => {
      setMe(fix)
      if (sharing && Date.now() - lastShare.current > SHARE_EVERY_MS) share(fix).catch(() => {})
      const near = points
        .filter((point) => isOpen(point) && !arrived.has(point.id) && !dismissed.current.has(point.id))
        .map((point) => ({ point, distance: distanceMeters(fix, { lat: point.lat, lng: point.lng }) }))
        .filter((entry) => entry.distance <= ARRIVAL_RADIUS_M)
        .sort((a, b) => a.distance - b.distance)[0]
      setArrival((current) => (near && current?.point.id !== near.point.id ? near : current))
    },
    [sharing, share, arrived, points],
  )

  const toggleSharing = async (checked) => {
    setSharing(checked)
    try {
      if (!checked) {
        await mapService.stopSharingMyLocation()
        toast.success('Location sharing is off.')
      } else if (me) {
        await share(me)
        toast.success('The control room can now see your position.')
      } else {
        toast.info('Sharing starts once My location has a position (button on the map).')
      }
    } catch (error) {
      setSharing(!checked)
      toast.error(getErrorMessage(error, 'Could not change location sharing.'))
    }
  }

  const plan = async (points) => {
    const jobs = sortJobs(points.filter(isOpen), me).slice(0, TRIP_STOPS)
    if (!jobs.length) return
    const start = me ?? { lat: jobs[0].lat, lng: jobs[0].lng }
    setPlanning(true)
    try {
      setTrip(await mapService.trip({ lat: start.lat, lng: start.lng }, jobs.map((job) => ({ id: String(job.id), lat: job.lat, lng: job.lng }))))
    } catch (error) {
      toast.error(getErrorMessage(error, 'Could not plan the route.'))
    } finally {
      setPlanning(false)
    }
  }

  const markArrival = async () => {
    if (!arrival) return
    const { point, distance } = arrival
    try {
      await complaintService.addRemark(point.id, { remarks: `Arrived on site (GPS, within ${Math.round(distance)} m).` })
      setArrived((current) => new Set(current).add(point.id))
      toast.success(`Arrival at complaint #${point.id} added to its timeline.`)
    } catch (error) {
      toast.error(getErrorMessage(error, 'Could not record the arrival.'))
    }
    setArrival(null)
  }

  return (
    <div className="flex min-w-0 flex-col lg:h-[calc(100dvh-7rem)] lg:min-h-[46rem]">
      <PageHeader eyebrow="Jobs" className="mb-4 shrink-0" title="Job map" description="Your open jobs, nearest and most urgent first. Plan the day's route or start navigation from any job." />
      {arrival ? (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-primary bg-primary-soft px-4 py-3 text-sm">
          <MapPinCheck aria-hidden className="size-5 text-primary-ink" />
          <span className="flex-1">
            You are at complaint #{arrival.point.id} ({Math.round(arrival.distance)} m away).
          </span>
          <Button size="sm" onClick={markArrival}>
            Mark arrival
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              dismissed.current.add(arrival.point.id)
              setArrival(null)
            }}
          >
            Not now
          </Button>
        </div>
      ) : null}
      <MapExplorer
        role="officer"
        screen="officer-map"
        basePath="/officer/complaints"
        onPosition={onPosition}
        onPoints={setPoints}
        className="lg:min-h-0 lg:flex-1 [&>*:first-child]:h-[60dvh] lg:[&>*:first-child]:h-auto"
        sidePanel={({ openComplaint, setDirections, categories }) => (
          <JobPanel
            points={points}
            me={me}
            openComplaint={openComplaint}
            setDirections={setDirections}
            categories={categories}
            sharing={sharing}
            onSharing={toggleSharing}
            trip={trip}
            planning={planning}
            onPlan={() => plan(points)}
            arrived={arrived}
          />
        )}
      >
        {trip?.route?.geometry ? <RouteLayer id="civic-trip" geometry={trip.route.geometry} color="#7a3fb8" /> : null}
        {trip ? <TripStops trip={trip} points={points} /> : null}
      </MapExplorer>
      <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-ink-3">
        <Share2 aria-hidden className="size-3.5" /> Your position is only sent while “Share my location” is on.
      </p>
    </div>
  )
}
