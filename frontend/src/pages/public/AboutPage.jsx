/**
 * About CivicAI (public). Content diet (redesign phase 5): what CivicAI is, that it is a working final-year
 * project and how honest its AI labels are, what it is built with in one line, and the credits - every photo with
 * its licence, and where the 3D comes from. The problem table, the fourteen objectives and the architecture
 * diagram moved out of the page (they are in docs/ARCHITECTURE.md and docs/REQUIREMENTS.md).
 */
import { Info } from 'lucide-react'
import { MUTED_TEXT_AA } from './components/contrast'
import { PageIntro } from './components/PageIntro'
import { PhotoCredits } from './components/PhotoCredits'
import { Section, SectionHeading } from './components/Section'

export default function AboutPage() {
  return (
    <div className={MUTED_TEXT_AA}>
      <PageIntro
        scene="calm"
        icon={Info}
        title="About CivicAI"
        lead="CivicAI is a civic complaint platform that gives the sorting work to AI: what the problem is, how urgent it is, whether it was already reported and who should fix it. People make the final calls."
      />

      <Section id="project" labelledBy="project-title" tone="bg">
        <div className="max-w-3xl">
          <SectionHeading id="project-title" title="A final-year project, built to really work" />
          <p className="mt-4 text-[17px] leading-relaxed text-ink-2">
            CivicAI is a B.Tech Computer Science and Engineering final-year project. It is a working system rather than a
            mock-up: complaints, photos, AI predictions, assignments and feedback are stored in the database, and every
            number on the dashboards is calculated from them.
          </p>
          <p className="mt-4 text-[17px] leading-relaxed text-ink-2">
            When the AI runs its lightweight demo techniques instead of trained deep-learning models, every result says so
            with a Demo AI Mode label. AI results support decisions; officers and administrators can always override them.
          </p>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-3">
            Built with React, Django REST Framework, MySQL and a plain-Python AI engine (computer vision, language and
            fusion models), with an installable web app for phones.
          </p>
        </div>
      </Section>

      <Section id="credits" labelledBy="credits-title" tone="surface">
        <SectionHeading
          id="credits-title"
          title="Credits"
          lead="Every photograph here is a real photo, used under the licence shown. Nothing is AI-generated; photos are only cropped, resized and colour-graded. The 3D street is modelled in code by the project (no downloaded models)."
        />
        <div className="mt-8">
          <PhotoCredits />
        </div>
      </Section>
    </div>
  )
}
