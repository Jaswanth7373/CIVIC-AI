/**
 * "Built for everyone in the loop": one card per role - citizens, officers, administrators - with what each one
 * gets. Cards lift a little and their icon tile fills on hover. Phones: stacked.
 */
import { ArrowRight, BarChart3, ClipboardCheck, UserRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Container } from '../Section'
import { Reveal, SectionHead } from './Reveal'

const ROLES = [
  {
    icon: UserRound,
    role: 'Citizens',
    title: 'Report in a minute, follow it to the fix',
    points: ['Photo, words and a pin on the map', 'Live status at every step', 'Rate the fix when it is done'],
    to: '/register',
    cta: 'Create an account',
  },
  {
    icon: ClipboardCheck,
    role: 'Officers',
    title: 'A clear queue, sorted by what matters',
    points: ['Complaints ranked by priority', 'Directions and nearby reports on a map', 'Close with before and after photos'],
    to: '/login',
    cta: 'Officer sign in',
  },
  {
    icon: BarChart3,
    role: 'Administrators',
    title: 'The whole city, at a glance',
    points: ['Hotspots and trends by area', 'Department and officer performance', 'Users, categories and AI checks'],
    to: '/login',
    cta: 'Admin sign in',
  },
]

export function RolesSection() {
  return (
    <section aria-labelledby="roles-title" className="border-t border-line bg-surface py-24 sm:py-32">
      <Container>
        <SectionHead
          id="roles-title"
          align="center"
          eyebrow="Built for everyone in the loop"
          title="One platform. Three desks."
          lead="Citizens, field officers and administrators each get a workspace made for the job they do."
        />
        <div className="mt-14 grid gap-4 md:grid-cols-3 lg:gap-6">
          {ROLES.map((item, index) => {
            const Icon = item.icon
            return (
              <Reveal
                key={item.role}
                delay={index * 0.08}
                className="group flex flex-col rounded-3xl border border-line bg-bg p-7 transition-[transform,box-shadow,border-color] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-1 hover:border-line-strong hover:shadow-[var(--elev-floating)] sm:p-8"
              >
                <span className="grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary-ink transition-colors duration-300 group-hover:bg-primary group-hover:text-white">
                  <Icon aria-hidden className="size-5" />
                </span>
                <p className="mt-6 text-[13px] font-semibold uppercase tracking-[0.14em] text-ink-3">{item.role}</p>
                <h3 className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink">{item.title}</h3>
                <ul className="mt-6 grid gap-3 text-[15px] text-ink-2">
                  {item.points.map((point) => (
                    <li key={point} className="flex items-start gap-3">
                      <span aria-hidden className="mt-2 block size-1.5 shrink-0 rounded-full bg-accent" />
                      {point}
                    </li>
                  ))}
                </ul>
                <Link to={item.to} className="mt-8 inline-flex items-center gap-2 pt-2 text-[15px] font-semibold text-ink md:mt-auto md:pt-8">
                  {item.cta}
                  <ArrowRight aria-hidden className="size-4 transition-transform duration-300 group-hover:translate-x-1" />
                </Link>
              </Reveal>
            )
          })}
        </div>
      </Container>
    </section>
  )
}

export default RolesSection
