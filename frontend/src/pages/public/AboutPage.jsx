/**
 * About CivicAI (public): the opening (what CivicAI is), the project (a working final-year project) with three
 * principles, a dark panel on how honest the AI labels are, what it is built with, and the credits - every photo
 * with its licence. The problem table, the objectives and the architecture diagram live in
 * docs/ARCHITECTURE.md and docs/REQUIREMENTS.md.
 *
 * Deep links: #project and #credits (the footer links to /about#credits).
 */
import { Database, Eye, ShieldCheck } from 'lucide-react'
import { MUTED_TEXT_AA } from './components/contrast'
import { Reveal, SectionHead } from './components/home/Reveal'
import { PageIntro } from './components/PageIntro'
import { PhotoCredits } from './components/PhotoCredits'
import { Container } from './components/Section'
import '@/styles/public.css'

const STACK = ['React', 'Django REST Framework', 'MySQL', 'Computer vision', 'Language models', 'Fusion', 'Installable web app']

const PRINCIPLES = [
  {
    icon: Database,
    title: 'A working system',
    text: 'Complaints, photos, AI predictions, assignments and feedback are stored in the database, and every number on the dashboards is calculated from them.',
  },
  {
    icon: Eye,
    title: 'Honest about the AI',
    text: 'When the AI runs its lightweight demo techniques instead of trained deep-learning models, every result says so with a Demo AI Mode label.',
  },
  {
    icon: ShieldCheck,
    title: 'People decide',
    text: 'AI results support decisions. Officers and administrators can always override them.',
  },
]

export default function AboutPage() {
  return (
    <div className={MUTED_TEXT_AA}>
      <PageIntro
        title="About CivicAI"
        eyebrow="About"
        shot="calm"
        lead="CivicAI is a civic complaint platform that gives the sorting work to AI: what the problem is, how urgent it is, whether it was already reported and who should fix it. People make the final calls."
      />

      <section id="project" aria-labelledby="project-title" className="scroll-mt-20 py-24 sm:py-32">
        <Container>
          <SectionHead
            id="project-title"
            eyebrow="The project"
            title="A final-year project, built to really work."
            lead="CivicAI is a B.Tech Computer Science and Engineering final-year project. It is a working system rather than a mock-up."
          />
          <div className="mt-14 grid gap-4 md:grid-cols-3 lg:gap-6">
            {PRINCIPLES.map((item, index) => {
              const Icon = item.icon
              return (
                <Reveal key={item.title} delay={index * 0.08} className="rounded-3xl border border-line bg-surface p-7 sm:p-8">
                  <span className="grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary-ink">
                    <Icon aria-hidden className="size-5" />
                  </span>
                  <h3 className="mt-6 font-display text-xl font-semibold tracking-[-0.02em] text-ink">{item.title}</h3>
                  <p className="mt-3 text-[15px] leading-relaxed text-ink-2">{item.text}</p>
                </Reveal>
              )
            })}
          </div>
        </Container>
      </section>

      <section aria-labelledby="honest-title" className="pb-24 sm:pb-32">
        <Container>
          <div className="scheme-night relative isolate overflow-hidden rounded-[32px] px-6 py-16 sm:px-12 sm:py-20 lg:px-16 lg:py-24">
            <div aria-hidden className="absolute inset-0 -z-10 bg-[image:var(--grad-dusk)]" />
            <Reveal as="p" className="text-[13px] font-semibold uppercase tracking-[0.16em] text-primary-ink">
              Honest by design
            </Reveal>
            <Reveal as="h2" id="honest-title" delay={0.06} className="mt-6 max-w-[22ch] text-balance font-display text-[clamp(2rem,1.1rem+3.4vw,4.25rem)] font-bold leading-[1.02] tracking-[-0.035em] text-ink">
              AI results support decisions. Officers and administrators can always override them.
            </Reveal>
          </div>
        </Container>
      </section>

      <section aria-labelledby="stack-title" className="border-t border-line bg-surface py-20 sm:py-24">
        <Container className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-16">
          <SectionHead
            id="stack-title"
            eyebrow="Built with"
            title="Proven, open tools."
            lead="React, Django REST Framework, MySQL and a plain-Python AI engine (computer vision, language and fusion models), with an installable web app for phones."
          />
          <Reveal as="ul" delay={0.1} aria-hidden="true" className="flex flex-wrap gap-2.5">
            {STACK.map((item) => (
              <li key={item} className="rounded-full border border-line bg-bg px-5 py-2.5 text-[15px] font-semibold text-ink">
                {item}
              </li>
            ))}
          </Reveal>
        </Container>
      </section>

      <section id="credits" aria-labelledby="credits-title" className="scroll-mt-20 border-t border-line py-24 sm:py-32">
        <Container>
          <SectionHead
            id="credits-title"
            eyebrow="Credits"
            title="Real photographs, credited."
            lead="Every photograph here is a real photo, used under the licence shown; photos are only cropped, resized and colour-graded. The illustrated city scenes on the home page are not photographs: they are AI-generated renders, made with Linen for this project."
          />
          <div className="mt-12">
            <PhotoCredits />
          </div>
        </Container>
      </section>
    </div>
  )
}
