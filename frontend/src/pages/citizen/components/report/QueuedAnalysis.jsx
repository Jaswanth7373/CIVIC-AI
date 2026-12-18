/**
 * After a 202 submission (ANALYSIS_MODE=async): the complaint is saved and the AI analysis runs in the
 * background. Shows the live state (waiting -> analysing -> done / needs review) from real-time events, with a
 * 5-second re-check as a safety net, then the outcome (category, department, priority) from the complaint.
 */
import { CheckCircle2, Clock3, Loader2, Route, TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { useRealtimeEvents } from '@/hooks/useRealtime'
import { complaintService } from '@/services/complaintService'
import { cn } from '@/utils/cn'
import { trackingPath } from '../complaintHelpers'

function SpinningLoader({ className, ...props }) {
  return <Loader2 {...props} className={cn(className, 'animate-spin')} />
}

const STATES = {
  queued: { icon: Clock3, tone: 'info', title: 'Saved. Waiting for the AI', text: 'Your complaint is safely stored. The analysis starts in a moment.' },
  analyzing: { icon: SpinningLoader, tone: 'info', title: 'The AI is analysing your report', text: 'Reading the photo and description, setting the priority and finding the right department.' },
  done: { icon: CheckCircle2, tone: 'success', title: 'Analysis complete', text: '' },
  failed: { icon: TriangleAlert, tone: 'warning', title: 'An officer will review it', text: 'The automatic analysis could not finish, so an administrator will route your complaint by hand. Nothing else is needed from you.' },
}

export function QueuedAnalysis({ complaint: initial, actions }) {
  const [complaint, setComplaint] = useState(initial)
  const state = complaint?.analysis_state || 'queued'

  const reload = useCallback(async () => {
    try {
      setComplaint(await complaintService.get(initial.id))
    } catch {
      // keep the last known state; the next event or tick retries
    }
  }, [initial.id])

  useRealtimeEvents((event) => String(event.complaint) === String(initial.id), (event) => {
    const next = event?.data?.analysis_state
    if (next) setComplaint((current) => ({ ...current, analysis_state: next }))
    reload()
  }, { throttleMs: 500 })

  useEffect(() => {
    if (state === 'done' || state === 'failed') return undefined
    const timer = window.setInterval(reload, 5000)
    return () => window.clearInterval(timer)
  }, [state, reload])

  const meta = STATES[state] ?? STATES.queued
  const done = state === 'done'
  return (
    <div className="space-y-4">
      <Alert tone={meta.tone} icon={meta.icon} title={meta.title}>
        {done ? (
          <>
            {complaint.category?.name ? `Identified as ${complaint.category.name}` : 'Analysed'}
            {complaint.department?.name ? `, sent to the ${complaint.department.name}` : ''}
            {complaint.priority_level ? ` with ${complaint.priority_level} priority` : ''}.
            {complaint.routing_decision === 'triage' ? ' An administrator will confirm the department.' : ''}
          </>
        ) : (
          meta.text
        )}
      </Alert>
      <div className="flex flex-wrap gap-2">
        {actions}
        <Button leftIcon={Route} to={trackingPath(complaint.id)}>
          Track complaint
        </Button>
      </div>
    </div>
  )
}

export default QueuedAnalysis
