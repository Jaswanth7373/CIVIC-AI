/**
 * Beat 4 - three desks: what a citizen, an officer and an administrator each get, as three wide panels that move
 * sideways while the page scrolls (HorizontalTrack: from 1024px with a mouse; a vertical stack elsewhere). The
 * pictures are drawn in code (no screenshots that go stale, no invented data: shapes, not numbers).
 */
import { Building2, ClipboardList, Smartphone } from 'lucide-react'
import { HorizontalTrack, RevealText } from '@/components/motion'
import { cn } from '@/utils/cn'
import { Container } from '../Section'

const DESKS = [
  {
    key: 'citizen',
    icon: Smartphone,
    role: 'Citizens',
    title: 'Report in a minute. Follow it to the end.',
    points: [
      'A photo, a line and a pin on the map',
      'The AI suggests the category; you can change it',
      'See each step: assigned, in progress, resolved',
      'Confirm the fix, or reopen it',
    ],
    art: CitizenArt,
  },
  {
    key: 'officer',
    icon: ClipboardList,
    role: 'Officers',
    title: 'A clear queue, most urgent first.',
    points: [
      'Complaints for your department, ranked by priority',
      'Due times you can see before they slip',
      'Accept, start and resolve from one page',
      'Before and after photos close the loop',
    ],
    art: OfficerArt,
  },
  {
    key: 'admin',
    icon: Building2,
    role: 'Administrators',
    title: 'The whole city on one screen.',
    points: [
      'Departments, officers and routing rules',
      'Where complaints cluster, on a live map',
      'What is overdue, and where',
      'Trends and resolution times by department',
    ],
    art: AdminArt,
  },
]

function CitizenArt() {
  return (
    <div className="desk-art relative mx-auto h-full w-[min(15rem,70%)] rounded-[2rem] border-[6px] border-ink/85 bg-surface p-4 shadow-xl">
      <div className="h-24 rounded-xl bg-[linear-gradient(135deg,var(--color-marking-500),var(--color-primary))] opacity-80" />
      <div className="mt-4 h-2.5 w-3/4 rounded-full bg-ink/15" />
      <div className="mt-2 h-2.5 w-1/2 rounded-full bg-ink/10" />
      <div className="relative mt-4 h-20 overflow-clip rounded-xl bg-sunken">
        <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 bg-ink/10" />
        <span className="absolute left-1/2 top-1/2 h-full w-1.5 -translate-x-1/2 -translate-y-1/2 bg-ink/10" />
        <span className="desk-pin absolute left-[58%] top-[28%] size-5 rounded-full rounded-br-none bg-marking-500 shadow-md [transform:rotate(45deg)]" />
      </div>
      <div className="mt-4 h-9 rounded-full bg-primary" />
    </div>
  )
}

function OfficerArt() {
  const rows = ['bg-[#D03B2B]', 'bg-[#C65F33]', 'bg-[#C65F33]', 'bg-[#D99A0B]', 'bg-[#6E7A8A]']
  return (
    <div className="desk-art mx-auto flex h-full w-full max-w-sm flex-col gap-2.5 rounded-2xl border border-line bg-surface p-4 shadow-xl">
      {rows.map((tone, index) => (
        <div key={index} className="flex items-center gap-3 rounded-xl bg-sunken px-3 py-3">
          <span className={cn('size-2.5 shrink-0 rounded-full', tone)} />
          <span className="h-2.5 flex-1 rounded-full bg-ink/15" style={{ maxWidth: `${80 - index * 9}%` }} />
          <span className="h-5 w-12 rounded-full bg-ink/10" />
        </div>
      ))}
    </div>
  )
}

function AdminArt() {
  const bars = [42, 68, 55, 80, 61, 90, 74]
  return (
    <div className="desk-art mx-auto grid h-full w-full max-w-sm grid-rows-[1fr_auto] gap-3 rounded-2xl border border-line bg-surface p-4 shadow-xl">
      <div className="relative overflow-clip rounded-xl bg-sunken">
        {[
          [22, 30],
          [48, 58],
          [64, 26],
          [36, 72],
          [76, 64],
          [55, 40],
        ].map(([x, y], index) => (
          <span key={index} className="absolute size-3 rounded-full bg-primary/80 ring-4 ring-primary/20" style={{ left: `${x}%`, top: `${y}%` }} />
        ))}
      </div>
      <div className="flex h-20 items-end gap-2">
        {bars.map((height, index) => (
          <span key={index} className="flex-1 rounded-t-md bg-[linear-gradient(to_top,var(--color-primary),var(--color-marking-500))] opacity-85" style={{ height: `${height}%` }} />
        ))}
      </div>
    </div>
  )
}

function DeskPanel({ desk, index }) {
  const Icon = desk.icon
  const Art = desk.art
  return (
    <article
      aria-labelledby={`desk-${desk.key}`}
      className="desk-panel grid w-full shrink-0 gap-8 rounded-[2rem] border border-line-strong/40 bg-bg p-7 elev-raised sm:p-10 lg:h-[min(36rem,72svh)] lg:w-[min(64rem,78vw)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center lg:p-12"
    >
      <div className="min-w-0">
        <p className="eyebrow flex items-center gap-2">
          <Icon aria-hidden className="size-4" />
          {String(index + 1).padStart(2, '0')} · {desk.role}
        </p>
        <h3 id={`desk-${desk.key}`} className="display-sm mt-5 text-ink">
          {desk.title}
        </h3>
        <ul className="mt-6 space-y-3 text-[17px] leading-relaxed text-ink-2">
          {desk.points.map((point) => (
            <li key={point} className="flex gap-3">
              <span aria-hidden className="mt-[0.6em] h-[3px] w-4 shrink-0 rounded-full lane-line" />
              {point}
            </li>
          ))}
        </ul>
      </div>
      <div aria-hidden className="h-64 min-w-0 sm:h-80 lg:h-full lg:py-4">
        <Art />
      </div>
    </article>
  )
}

export function DesksSection() {
  return (
    <section aria-labelledby="desks-title" className="relative bg-sunken">
      <Container className="pb-10 pt-24 sm:pt-28 lg:pb-4 lg:pt-32">
        <p className="eyebrow">Three desks, one record</p>
        <RevealText as="h2" id="desks-title" className="display-md mt-5 max-w-3xl text-ink" text="Everyone sees the same complaint, from their side." />
      </Container>
      <HorizontalTrack
        as="div"
        stageClassName="desks-stage"
        trackClassName="desks-track flex flex-col gap-6 px-[max(1rem,calc((100vw-80rem)/2+1.5rem))] pb-24"
      >
        {DESKS.map((desk, index) => (
          <DeskPanel key={desk.key} desk={desk} index={index} />
        ))}
      </HorizontalTrack>
    </section>
  )
}

export default DesksSection
