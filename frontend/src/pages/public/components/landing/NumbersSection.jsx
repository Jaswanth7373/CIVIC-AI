/**
 * Beat 5 - live numbers: the platform's own figures from GET /api/analytics/public/ (fetched by LandingPage), large,
 * counting up once when first seen (CountUp, tabular figures). Shimmer placeholders while loading; nothing at all
 * when the request fails or returns nothing - never a made-up figure.
 *
 * Props: stats, loading, error (the public stats request).
 */
import { CountUp, RevealText } from '@/components/motion'
import { formatHours, formatNumber } from '@/utils/format'
import { Container } from '../Section'

const whole = (value) => formatNumber(value)
const percent = (value) => `${formatNumber(value, { digits: 1 })}%`

function Figure({ value, format, label }) {
  return (
    <div className="flex min-w-0 flex-col-reverse justify-end border-t border-line-strong/60 pt-6">
      <dt className="mt-3 text-[15px] leading-snug text-ink-2">{label}</dt>
      <dd className="whitespace-nowrap font-display text-[clamp(2.75rem,1.6rem+3.6vw,5.5rem)] font-black leading-none tracking-[-0.04em] text-ink tabular">
        <CountUp value={value} format={format} />
      </dd>
    </div>
  )
}

export function NumbersSection({ stats, loading, error }) {
  if (error || (!loading && !stats)) return null

  const figures = []
  if (stats) {
    const add = (raw, format, label) => {
      const value = Number(raw)
      if (raw != null && Number.isFinite(value)) figures.push({ value, format, label })
    }
    add(stats.total_complaints, whole, 'complaints reported')
    add(stats.resolved_complaints, whole, 'complaints resolved')
    add(stats.resolution_rate, percent, 'resolution rate')
    add(stats.avg_resolution_hours, formatHours, 'average time to resolve')
    add(stats.departments, whole, 'departments on CivicAI')
    add(stats.active_officers, whole, 'officers at work')
  }
  if (stats && figures.length === 0) return null

  return (
    <section aria-labelledby="numbers-title" className="relative border-t border-line bg-bg">
      <Container className="py-24 sm:py-32">
        <p className="eyebrow">Live from the platform</p>
        <RevealText as="h2" id="numbers-title" className="display-md mt-5 max-w-3xl text-ink" text="Real reports. Real fixes." />
        <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-2">Counted from the CivicAI database right now, not from a brochure.</p>
        {stats ? (
          <dl className="mt-14 grid gap-x-10 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {figures.map((figure) => (
              <Figure key={figure.label} {...figure} />
            ))}
          </dl>
        ) : (
          <div aria-hidden className="mt-14 grid gap-x-10 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((key) => (
              <div key={key} className="border-t border-line-strong/60 pt-6">
                <div className="shimmer h-16 w-40 rounded-xl" />
                <div className="shimmer mt-4 h-4 w-32 rounded-full" />
              </div>
            ))}
          </div>
        )}
      </Container>
    </section>
  )
}

export default NumbersSection
