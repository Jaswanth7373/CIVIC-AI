/**
 * The landing's closing beats:
 * - StatsSection: the platform's own figures from GET /api/analytics/public/ (fetched by LandingPage), counting up
 *   once when seen. Shimmer while loading; nothing at all when the request fails or returns nothing - never a
 *   made-up figure.
 * - DepartmentsSection: the departments a report can reach, as chips gliding past in two rows (Marquee: pauses on
 *   hover and has its own pause button). Nothing when there are none.
 * - CtaSection: a dark rounded panel over a real street photograph - one line, two calls to action.
 */
import { ArrowRight, MapPinPlus } from 'lucide-react'
import { CountUp, Marquee } from '@/components/motion'
import { StreetPhoto } from '@/components/media/StreetPhoto'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/hooks/useAuth'
import { formatHours, formatNumber } from '@/utils/format'
import { Container } from '../Section'
import { Reveal, SectionHead } from './Reveal'

const whole = (value) => formatNumber(value)
const percent = (value) => `${formatNumber(value, { digits: 1 })}%`

function figuresFrom(stats) {
  const figures = []
  const add = (raw, format, label) => {
    const value = Number(raw)
    if (raw != null && Number.isFinite(value)) figures.push({ value, format, label })
  }
  add(stats.total_complaints, whole, 'Complaints reported')
  add(stats.resolved_complaints, whole, 'Complaints resolved')
  add(stats.resolution_rate, percent, 'Resolution rate')
  add(stats.avg_resolution_hours, formatHours, 'Average time to resolve')
  add(stats.departments, whole, 'Departments connected')
  add(stats.active_officers, whole, 'Officers at work')
  return figures
}

export function StatsSection({ stats, loading, error }) {
  if (error || (!loading && !stats)) return null
  const figures = stats ? figuresFrom(stats) : []
  if (stats && figures.length === 0) return null

  return (
    <section aria-labelledby="numbers-title" className="py-24 sm:py-32">
      <Container>
        <SectionHead
          id="numbers-title"
          eyebrow="Live from the platform"
          title="Real reports. Real fixes."
          lead="Counted from the CivicAI database right now, not from a brochure."
        />
        {stats ? (
          <dl className="mt-14 grid overflow-hidden rounded-3xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3 [&>div]:bg-surface" style={{ gap: '1px' }}>
            {figures.map((figure, index) => (
              <Reveal key={figure.label} delay={index * 0.05} className="flex flex-col-reverse justify-end p-8 sm:p-10">
                <dt className="mt-3 text-[15px] text-ink-2">{figure.label}</dt>
                <dd className="whitespace-nowrap font-display text-[clamp(2.5rem,1.8rem+2.4vw,4rem)] font-bold leading-none tracking-[-0.04em] text-ink tabular">
                  <CountUp value={figure.value} format={figure.format} />
                </dd>
              </Reveal>
            ))}
          </dl>
        ) : (
          <div aria-hidden className="mt-14 grid gap-px overflow-hidden rounded-3xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((key) => (
              <div key={key} className="bg-surface p-10">
                <div className="shimmer h-14 w-36 rounded-xl" />
                <div className="shimmer mt-4 h-4 w-32 rounded-full" />
              </div>
            ))}
          </div>
        )}
      </Container>
    </section>
  )
}

export function DepartmentsSection({ departments }) {
  const names = Array.isArray(departments) ? departments.filter((d) => d && d.is_active !== false && d.name) : []
  if (names.length === 0) return null
  const half = Math.ceil(names.length / 2)
  const rows = names.length >= 6 ? [names.slice(0, half), names.slice(half)] : [names]

  return (
    <section aria-labelledby="departments-title" className="overflow-x-clip border-y border-line bg-surface py-20 sm:py-24">
      <Container>
        <Reveal as="h2" id="departments-title" className="text-center text-[13px] font-semibold uppercase tracking-[0.16em] text-ink-3">
          Every report reaches one of these departments
        </Reveal>
      </Container>
      <div className="dept-fade mt-10 flex flex-col gap-3">
        {rows.map((row, rowIndex) => (
          <Marquee
            key={rowIndex}
            label={rows.length > 1 ? `Departments, row ${rowIndex + 1}` : 'Departments'}
            speed={rowIndex === 0 ? 38 : 30}
            reverse={rowIndex === 1}
            gap="0.75rem"
            buttonClassName="mr-[max(1rem,calc((100vw-80rem)/2+1.5rem))]"
          >
            {row.map((department) => (
              <span
                key={department.id ?? department.name}
                className="flex items-center gap-3 whitespace-nowrap rounded-full border border-line bg-bg py-3 pl-3 pr-6 text-[15px] font-semibold text-ink"
              >
                <span aria-hidden className="grid size-7 place-items-center rounded-full bg-primary-soft font-display text-xs font-bold text-primary-ink">
                  {department.name.trim().charAt(0).toUpperCase()}
                </span>
                {department.name}
              </span>
            ))}
          </Marquee>
        ))}
      </div>
    </section>
  )
}

export function CtaSection({ onTry, onTryIntent }) {
  const { isAuthenticated, role, homePath } = useAuth()
  const canReport = !isAuthenticated || role === 'citizen'
  return (
    <section aria-labelledby="cta-title" className="py-24 sm:py-32">
      <Container>
        <div className="scheme-night relative isolate overflow-hidden rounded-[32px] px-6 py-20 text-center sm:px-12 sm:py-28">
          <StreetPhoto shot="calm" theme="dark" sizes="(min-width: 1280px) 80rem, 100vw" className="-z-10" />
          <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-b from-black/30 via-black/55 to-black/80" />
          <Reveal as="h2" id="cta-title" className="mx-auto max-w-3xl text-balance font-display text-[clamp(2.25rem,1.4rem+3.4vw,4.5rem)] font-bold leading-[1.02] tracking-[-0.04em] text-white">
            Your street. Fixed.
          </Reveal>
          <Reveal as="p" delay={0.08} className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-white/80">
            See a problem? Report it in a minute and follow it until it is fixed.
          </Reveal>
          <Reveal delay={0.16} className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
            {canReport ? (
              <Button size="lg" variant="accent" to="/citizen/report" leftIcon={MapPinPlus}>
                Report an issue
              </Button>
            ) : (
              <Button size="lg" variant="accent" to={homePath} rightIcon={ArrowRight}>
                Open your dashboard
              </Button>
            )}
            <Button size="lg" variant="outline" onClick={onTry} onPointerEnter={onTryIntent} onFocus={onTryIntent} className="border-white/30 bg-white/10 text-white backdrop-blur-sm hover:bg-white/20">
              Try the AI with a photo
            </Button>
          </Reveal>
        </div>
      </Container>
    </section>
  )
}
