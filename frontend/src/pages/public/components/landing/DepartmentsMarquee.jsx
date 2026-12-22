/**
 * Beat 6 - the desks a report can reach: the real department names (GET /api/departments/, public), in an endless
 * row with a pause button (Marquee; a static wrapped row with reduced motion). Renders nothing while loading, on
 * an error or when there are no departments.
 *
 * Props: departments (DepartmentOut[] | null).
 */
import { Marquee } from '@/components/motion'
import { Container } from '../Section'

export function DepartmentsMarquee({ departments }) {
  const names = Array.isArray(departments)
    ? departments.filter((department) => department && department.is_active !== false && department.name)
    : []
  if (names.length === 0) return null

  return (
    <section aria-labelledby="departments-title" className="relative overflow-x-clip border-t border-line bg-surface py-20 sm:py-24">
      <Container>
        <h2 id="departments-title" className="eyebrow">
          Every report reaches one of these desks
        </h2>
      </Container>
      <Marquee label="Departments" speed={42} gap="3.5rem" className="mt-10" buttonClassName="mr-[max(1rem,calc((100vw-80rem)/2+1.5rem))]">
        {names.map((department) => (
          <span key={department.id ?? department.name} className="flex items-center gap-[3.5rem] whitespace-nowrap font-display text-[clamp(2rem,1.2rem+3vw,4.25rem)] font-black tracking-[-0.03em] text-ink">
            {department.name}
            <span aria-hidden className="inline-block size-3 rounded-full bg-marking-500" />
          </span>
        ))}
      </Marquee>
    </section>
  )
}

export default DepartmentsMarquee
