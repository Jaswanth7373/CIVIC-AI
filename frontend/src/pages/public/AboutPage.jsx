/**
 * About CivicAI (public), told as a short editorial story: the opening (what CivicAI is), the project (a working
 * final-year project, in two columns with a sticky chapter label), a night band on how honest the AI labels are
 * (the sentence lights up as it is read), what it is built with, and the credits - every photo with its licence,
 * and where the 3D comes from. The problem table, the objectives and the architecture diagram live in
 * docs/ARCHITECTURE.md and docs/REQUIREMENTS.md.
 *
 * Deep links: #project and #credits (the footer links to /about#credits).
 */
import { RevealText, ScrubText } from '@/components/motion'
import { MUTED_TEXT_AA } from './components/contrast'
import { PageIntro } from './components/PageIntro'
import { PhotoCredits } from './components/PhotoCredits'
import { Container } from './components/Section'
import '@/styles/public.css'

const STACK = ['React', 'Django REST Framework', 'MySQL', 'Computer vision', 'Language models', 'Fusion', 'Installable web app']

/** A chapter label that stays beside its section on large screens. */
function Chapter({ index, label }) {
  return (
    <p className="eyebrow flex items-center gap-3 lg:sticky lg:top-[calc(var(--public-header-h)+2rem)]">
      <span className="text-ink">{index}</span>
      <span aria-hidden className="h-px w-10 bg-line-strong" />
      <span>{label}</span>
    </p>
  )
}

export default function AboutPage() {
  return (
    <div className={MUTED_TEXT_AA}>
      <PageIntro
        title="About CivicAI"
        index="02"
        eyebrow="About"
        objects={['fallen_tree', 'streetlight', 'garbage']}
        lead="CivicAI is a civic complaint platform that gives the sorting work to AI: what the problem is, how urgent it is, whether it was already reported and who should fix it. People make the final calls."
      />

      <section id="project" aria-labelledby="project-title" className="scroll-mt-20 bg-bg">
        <Container className="grid gap-8 py-20 sm:py-24 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-16 lg:py-32">
          <div>
            <Chapter index="01" label="The project" />
          </div>
          <div className="min-w-0">
            <RevealText as="h2" id="project-title" text="A final-year project, built to really work" className="display-xl max-w-[18ch] text-ink" />
            <div className="mt-10 grid gap-8 text-[17px] leading-relaxed text-ink-2 md:grid-cols-2">
              <p>
                CivicAI is a B.Tech Computer Science and Engineering final-year project. It is a working system rather than a
                mock-up: complaints, photos, AI predictions, assignments and feedback are stored in the database, and every
                number on the dashboards is calculated from them.
              </p>
              <p>
                When the AI runs its lightweight demo techniques instead of trained deep-learning models, every result says so
                with a Demo AI Mode label. AI results support decisions; officers and administrators can always override them.
              </p>
            </div>
          </div>
        </Container>

        {/* The honesty statement, as a night band: the sentence lights up word by word as it crosses the window. */}
        <div className="scheme-night grain bg-[image:var(--grad-dusk)]">
          <Container className="py-24 sm:py-32 lg:py-40">
            <p className="eyebrow">Honest by design</p>
            <ScrubText
              text="AI results support decisions. Officers and administrators can always override them."
              className="mt-8 max-w-[22ch] font-display text-[clamp(2.25rem,1rem+4.6vw,5.5rem)] font-bold leading-[0.98] tracking-[-0.035em] text-ink"
            />
          </Container>
        </div>

        <Container className="grid gap-8 py-16 sm:py-20 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-16">
          <div>
            <Chapter index="02" label="Built with" />
          </div>
          <div className="min-w-0">
            <p className="max-w-3xl text-[17px] leading-relaxed text-ink-2">
              Built with React, Django REST Framework, MySQL and a plain-Python AI engine (computer vision, language and
              fusion models), with an installable web app for phones.
            </p>
            <ul aria-hidden="true" className="mt-8 flex flex-wrap gap-2">
              {STACK.map((item) => (
                <li key={item} className="rounded-full border border-line-strong px-4 py-1.5 text-sm font-semibold text-ink">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </section>

      <section id="credits" aria-labelledby="credits-title" className="scroll-mt-20 border-t border-line bg-surface">
        <Container className="grid gap-8 py-20 sm:py-24 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-16 lg:py-28">
          <div>
            <Chapter index="03" label="Credits" />
          </div>
          <div className="min-w-0">
            <RevealText as="h2" id="credits-title" text="Credits" className="display-xl text-ink" />
            <p className="mt-5 max-w-3xl text-[17px] leading-relaxed text-ink-2">
              Every photograph here is a real photo, used under the licence shown. Nothing is AI-generated; photos are only
              cropped, resized and colour-graded. The 3D street is modelled in code by the project (no downloaded models).
            </p>
            <div className="mt-10">
              <PhotoCredits />
            </div>
            <p className="mt-8 max-w-3xl text-sm leading-relaxed text-ink-2">
              Street film on the home page: "Motijhil Road - Lalbagh - Murshidabad" by Biswarup Ganguly,{' '}
              <a href="https://creativecommons.org/licenses/by/3.0" className="link-draw text-ink" target="_blank" rel="noreferrer">
                CC BY 3.0
              </a>
              , via{' '}
              <a
                href="https://commons.wikimedia.org/wiki/File:Motijhil_Road_-_Lalbagh_-_Murshidabad_2017-03-28_5846.webm"
                className="link-draw text-ink"
                target="_blank"
                rel="noreferrer"
              >
                Wikimedia Commons
              </a>
              . Trimmed, slowed, colour-graded, looped and the sound removed.
            </p>
          </div>
        </Container>
      </section>
    </div>
  )
}
