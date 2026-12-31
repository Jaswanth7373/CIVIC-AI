/**
 * Role extras of the dashboard sidebar (the Linen "role portals" design):
 * - OfficerDepartment: two quiet lines from the officer's own profile: their department, and the one category they
 *   handle (officers who handle every category see their zone there instead). The full details are on Profile.
 * - ShiftRow: one row with an "On duty" switch and the time it was turned on. It is a personal reminder kept on this
 *   device only (localStorage); nothing is sent to the server and no one else sees it (said in its tooltip and to
 *   screen readers).
 * - SideArt: a real photograph fading in at the foot of the citizen rail (a tree-lined road, StreetPhoto 'card');
 *   decorative, and left out on short windows, where it would sit behind the links (portal.css).
 */
import { useId, useState } from 'react'
import { StreetPhoto } from '@/components/media/StreetPhoto'
import { formatTime } from '@/utils/format'

const SHIFT_KEY = 'civicai.officer.shift'

export function OfficerDepartment({ profile }) {
  const department = profile?.department
  const detail = profile?.category?.name ?? profile?.zone
  if (!department && !detail) return null
  return (
    <div className="mx-3 mb-2 mt-2 flex shrink-0 items-start gap-3 border-t border-line px-3 pb-1 pt-3">
      <span
        aria-hidden
        className="mx-[3px] mt-1 size-3 shrink-0 rounded-full"
        style={{ background: department?.color || '#e8892b' }}
      />
      <div className="min-w-0">
        {department ? <p className="truncate text-sm font-semibold leading-5 text-ink">{department.name}</p> : null}
        {detail ? (
          <p className="truncate text-xs leading-4 text-ink-3" title={detail}>
            {detail}
          </p>
        ) : null}
      </div>
    </div>
  )
}

function readShift() {
  try {
    const value = JSON.parse(window.localStorage.getItem(SHIFT_KEY) ?? 'null')
    return value && typeof value.since === 'string' ? value : null
  } catch {
    return null
  }
}

export function ShiftRow() {
  const noteId = useId()
  const [shift, setShift] = useState(readShift)
  const onDuty = Boolean(shift)
  const toggle = () => {
    const next = onDuty ? null : { since: new Date().toISOString() }
    try {
      if (next) window.localStorage.setItem(SHIFT_KEY, JSON.stringify(next))
      else window.localStorage.removeItem(SHIFT_KEY)
    } catch {
      // Private mode: the switch still works for this visit.
    }
    setShift(next)
  }
  return (
    <div className="flex min-h-11 shrink-0 items-center gap-3 border-t border-line px-6 py-2" title="Kept on this device only">
      <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
        {onDuty ? 'On duty' : 'Off duty'}
        {onDuty ? <span className="ml-2 text-xs font-normal text-ink-3">since {formatTime(shift.since)}</span> : null}
      </p>
      <span id={noteId} className="sr-only">
        Kept on this device only.
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={onDuty}
        aria-label="On duty"
        aria-describedby={noteId}
        onClick={toggle}
        className="portal-switch focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      />
    </div>
  )
}

export function SideArt() {
  return (
    <div aria-hidden className="portal-side-art">
      <div className="portal-side-photo">
        <StreetPhoto shot="card" sizes="18rem" drift={false} />
      </div>
    </div>
  )
}
