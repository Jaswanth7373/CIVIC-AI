/**
 * "One platform, three desks" (Linen design, section 3): citizen, officer and administrator cards, each with a
 * role chip, a scene, a title, three features and a link. The scenes move a little: the officer's route dashes
 * along to the pin; on hover a card lifts and its scene eases in.
 *
 * Required headings kept (docs/REQUIREMENTS.md section 10): "Citizen Feedback" and "Smart City Analytics" are
 * feature headings here. Links go to the real places: the report form, or the sign-in page for the other desks
 * (a signed-in officer or administrator goes straight to their own dashboard).
 */
import { ArrowRight, BarChart3, Bell, Camera, ClipboardList, HardHat, Map, MapPin, Star, User, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/utils/cn'
import { Container } from '../Section'
import { useReveal, useStill } from './hooks'
import { CivicImage, Eyebrow } from './shared'

function OfficerFx() {
  return (
    <>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
        <path d="M2 98 C 14 92, 26 90, 30 86 S 34 84, 36.5 84" fill="none" stroke="#2fd38a" className="civic-dash" vectorEffect="non-scaling-stroke" style={{ strokeWidth: 4 }} />
      </svg>
      <span className="civic-bounce civic-at block w-[9%]" style={{ '--x': '36.5%', '--y': '82%' }}>
        <svg viewBox="0 0 48 64" className="w-full drop-shadow-md">
          <path d="M24 2C12 2 3 11 3 23c0 15 21 39 21 39s21-24 21-39C45 11 36 2 24 2Z" fill="#0f6b4f" />
          <circle cx="24" cy="23" r="9" fill="#fff" />
        </svg>
      </span>
    </>
  )
}

export function CivicDesks() {
  const { isAuthenticated, role, homePath } = useAuth()
  const still = useStill()
  const [ref, inView] = useReveal()
  const deskLink = (deskRole) => (isAuthenticated && role === deskRole ? homePath : '/login')

  const DESKS = [
    {
      role: 'Citizen',
      icon: User,
      title: 'Report and follow it to the end',
      image: 'desk-citizen',
      features: [
        { icon: Camera, label: 'Photo, text or voice', text: 'Report with a photo, text or your voice, in your own language' },
        { icon: Bell, label: 'Live tracking', text: 'Track every step, with alerts when the status changes' },
        { icon: Star, label: 'Citizen Feedback', text: 'See the after photo and rate the fix' },
      ],
      link: { label: 'Report an issue', to: !isAuthenticated || role === 'citizen' ? '/citizen/report' : homePath },
    },
    {
      role: 'Officer',
      icon: HardHat,
      title: 'Know what to fix first',
      image: 'desk-officer',
      Fx: OfficerFx,
      features: [
        { icon: ClipboardList, label: 'Priority queue', text: 'Assigned complaints sorted by priority and deadline' },
        { icon: MapPin, label: 'Job map', text: 'A job map with directions to each spot' },
        { icon: Camera, label: 'Before and after', text: 'Close the job with before and after photos' },
      ],
      link: { label: 'See the officer desk', to: deskLink('officer') },
    },
    {
      role: 'Administrator',
      icon: BarChart3,
      title: 'See the whole city at once',
      image: 'desk-admin',
      features: [
        { icon: Map, label: 'Smart City Analytics', text: 'A live city map with problem hotspots' },
        { icon: Users, label: 'Teams and workloads', text: 'Departments, officers and workloads in one place' },
        { icon: BarChart3, label: 'Alerts and reports', text: 'Overdue alerts, AI checks and reports' },
      ],
      link: { label: 'See the admin desk', to: deskLink('admin') },
    },
  ]

  return (
    <section ref={ref} aria-labelledby="desks-title" className={cn('relative isolate overflow-hidden pb-28 pt-16 sm:pt-20', inView && 'civic-in', still && 'civic-still')}>
      <Container>
        <Eyebrow center>Who it is for</Eyebrow>
        <h2 id="desks-title" className="civic-display mx-auto mt-6 max-w-5xl text-center text-[clamp(2rem,1.2rem+2.6vw,3.5rem)] leading-[1.05]">
          One report. Three people working on it.
        </h2>
        <p className="mx-auto mt-4 max-w-3xl text-center text-[clamp(1rem,0.92rem+0.35vw,1.25rem)] leading-relaxed text-ink-2">
          Citizens report, officers fix and administrators keep the whole city moving, each from their own dashboard.
        </p>

        <div className="mt-12 grid gap-6 lg:grid-cols-3">
          {DESKS.map(({ role: label, icon: RoleIcon, title, image, Fx, features, link }, index) => (
            <article key={label} className="civic-reveal civic-desk flex flex-col rounded-2xl border border-line bg-surface/85 p-5" style={{ '--d': `${index * 0.14}s` }}>
              <div className="relative aspect-[16/10] overflow-hidden rounded-xl">
                <CivicImage name={image} widths={[800]} sizes="(min-width: 1024px) 30vw, 92vw" className="absolute inset-0 size-full object-cover" />
                {Fx ? <Fx /> : null}
                <span className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-white/95 px-3.5 py-1.5 text-[15px] font-semibold text-[#0b3b2c] shadow-sm">
                  <RoleIcon aria-hidden className="size-4" />
                  {label}
                </span>
              </div>
              <h3 className="mt-6 px-1 font-display text-[1.5rem] font-bold leading-tight tracking-[-0.025em] text-[color:var(--civic-heading)]">{title}</h3>
              <ul className="mt-5 flex-1 space-y-4 px-1">
                {features.map(({ icon: Icon, label: name, text }) => (
                  <li key={name} className="flex items-start gap-4">
                    <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-primary-soft text-primary">
                      <Icon className="size-5" />
                    </span>
                    <div className="min-w-0 pt-0.5">
                      <h4 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[color:var(--civic-heading)]">{name}</h4>
                      <p className="mt-0.5 text-[15px] leading-snug text-ink-2">{text}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <Link to={link.to} className="group mt-7 inline-flex items-center gap-2 self-start px-1 text-[17px] font-semibold text-primary underline underline-offset-4 hover:no-underline">
                {link.label}
                <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-1" />
              </Link>
            </article>
          ))}
        </div>

        <div className="mt-14 flex flex-col items-center gap-3">
          <p className="civic-eyebrow text-[11px]">Cleaner cities. Brighter tomorrows.</p>
          <span aria-hidden className="civic-eyebrow-rule civic-eyebrow-rule--duo" />
        </div>
      </Container>
      <div aria-hidden className="civic-skyline pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-40" />
    </section>
  )
}

export default CivicDesks
