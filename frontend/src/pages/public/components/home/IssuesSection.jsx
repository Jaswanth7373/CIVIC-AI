/**
 * "What you can report": a bento grid of real photographs of the problems CivicAI handles. Each tile zooms its
 * photo slowly on hover, and its label slides up a line of detail. Phones: two columns, the lead tile full width.
 */
import { ArrowUpRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Photo } from '@/components/ui/Photo'
import { cn } from '@/utils/cn'
import { Container } from '../Section'
import { Reveal, SectionHead } from './Reveal'

const ISSUES = [
  { photo: 'pothole-road', title: 'Potholes and broken roads', text: 'Craters, cracks and sunken patches that put riders at risk.', span: 'col-span-2 row-span-2', big: true },
  { photo: 'bins-bilingual', title: 'Garbage', text: 'Overflowing bins and dumped waste.', span: '' },
  { photo: 'drain', title: 'Drainage', text: 'Open, blocked or overflowing drains.', span: '' },
  { photo: 'streetlight-night', title: 'Streetlights', text: 'Dark stretches and broken lamps.', span: '' },
  { photo: 'fallen-tree', title: 'Fallen trees', text: 'Trees and branches blocking the way.', span: '' },
  { photo: 'tanker', title: 'Water supply', text: 'Leaks, low pressure and no supply.', span: 'col-span-2 lg:col-span-2' },
  { photo: 'manhole-covered', title: 'Manholes', text: 'Open or damaged covers on the road.', span: 'col-span-2 lg:col-span-2' },
]

function IssueTile({ issue, index }) {
  return (
    <Reveal
      delay={Math.min(index, 5) * 0.06}
      className={cn('group relative isolate min-h-[11rem] overflow-hidden rounded-2xl bg-sunken sm:min-h-[13rem]', issue.span)}
    >
      <Photo
        id={issue.photo}
        alt=""
        rounded={false}
        sizes={issue.big ? '(min-width: 1024px) 40vw, 100vw' : '(min-width: 1024px) 20vw, 50vw'}
        className="absolute inset-0 -z-10"
        imgClassName="size-full object-cover transition-transform duration-[1.2s] ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.06]"
      />
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
      <div className="flex h-full flex-col justify-end p-5 sm:p-6">
        <h3 className={cn('font-display font-semibold tracking-[-0.02em] text-white', issue.big ? 'text-2xl sm:text-3xl' : 'text-lg')}>
          {issue.title}
        </h3>
        <p className={cn('mt-1.5 max-w-sm text-sm leading-relaxed text-white/80', !issue.big && 'issue-detail')}>{issue.text}</p>
      </div>
    </Reveal>
  )
}

export function IssuesSection() {
  return (
    <section aria-labelledby="issues-title" className="py-24 sm:py-32">
      <Container>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <SectionHead
            id="issues-title"
            eyebrow="What you can report"
            title="Every problem on your street, in one place."
            lead="Take a photo of what is wrong. The AI works out what it is, so you never have to pick the right form or the right office."
          />
          <Reveal delay={0.15}>
            <Link
              to="/citizen/report"
              className="group inline-flex items-center gap-2 text-[15px] font-semibold text-ink underline-offset-4 hover:underline"
            >
              Report an issue
              <ArrowUpRight aria-hidden className="size-4 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
            </Link>
          </Reveal>
        </div>
        <div className="mt-12 grid auto-rows-[minmax(11rem,auto)] grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 lg:auto-rows-[15rem]">
          {ISSUES.map((issue, index) => (
            <IssueTile key={issue.photo} issue={issue} index={index} />
          ))}
        </div>
      </Container>
    </section>
  )
}

export default IssuesSection
