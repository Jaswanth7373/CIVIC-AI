import { CircleDashed, Flag } from 'lucide-react'
import { useMemo } from 'react'
import { lifecycleProgress } from '@/components/complaints/lifecycle'

/** What each upcoming lifecycle stop means for the citizen, said in the future tense. */
const NEXT_STEP_COPY = {
  submitted: 'Your complaint is received and stored.',
  ai_analyzed: 'The AI classifies the issue and scores how severe it is.',
  priority_assigned: 'A priority score decides how soon it is handled.',
  department_assigned: 'The complaint goes to the department responsible for it.',
  officer_assigned: 'An available officer close to the spot is assigned.',
  accepted: 'The officer accepts the work and plans the visit.',
  in_progress: 'Field work on the issue starts.',
  resolved: 'The officer fixes the issue and uploads an after photo.',
  verified: 'The AI compares the before and after photos to confirm the fix.',
  feedback: 'You rate the fix, which closes the complaint.',
}

/** "What happens next" for one complaint, in one line (from its timeline and status). */
export function NextStep({ timeline, status }) {
  const progress = useMemo(() => lifecycleProgress(timeline ?? [], status), [timeline, status])
  const next = progress.nextStep
  if (!next) {
    return (
      <p className="flex items-start gap-2 text-sm text-ink-2">
        <CircleDashed aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-3" />
        {status === 'rejected'
          ? 'Nothing else is planned for this complaint. You can report the issue again with more detail.'
          : 'This complaint has reached the end of its road.'}
      </p>
    )
  }
  const Icon = next.icon ?? Flag
  return (
    <div className="flex items-start gap-3 rounded-lg border border-dashed border-line-strong p-3">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-2" />
      <p className="min-w-0 text-sm text-ink-2">
        <span className="font-semibold text-ink">Next: {next.label}. </span>
        {NEXT_STEP_COPY[next.key] ?? next.description}
      </p>
    </div>
  )
}

export default NextStep
