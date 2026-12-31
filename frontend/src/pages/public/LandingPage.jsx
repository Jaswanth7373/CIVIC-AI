/**
 * Landing page (public, "/"), laid out after the Linen design "Civic Tech Hero Animation", then the site footer
 * (PublicLayout). The wording the requirements fix (docs/REQUIREMENTS.md section 10) is kept word for word.
 * 0. Hero: the copy and calls to action beside an animated city diorama (CivicHero).
 * 1. How CivicAI Works: four steps joined by dotted connectors (CivicSteps).
 * 2. Who it is for: the citizen, officer and administrator desks (CivicDesks).
 * 3. Inside the AI: a phone reading a pothole, and the six things the AI checks (CivicAiChecks).
 * 4. Live numbers from the database (StatsSection) - nothing when the request fails.
 * 5. The departments a report can reach (DepartmentsSection) - nothing when there are none.
 * 6. Your street. Fixed.: the closing call to action over a sunrise street (CivicFinale).
 * Try the AI with a photo: the public demo (POST /api/ai/demo/, nothing stored), opened on request or by the
 * link /#try-ai.
 */
import { Suspense, lazy, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ScrollProgress } from '@/components/motion'
import { useApi } from '@/hooks/useApi'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { analyticsService } from '@/services/analyticsService'
import { categoryService } from '@/services/categoryService'
import { departmentService } from '@/services/departmentService'
import '@/styles/landing.css'
import '@/styles/civic.css'
import { CivicAiChecks } from './components/civic/CivicAiChecks'
import { CivicDesks } from './components/civic/CivicDesks'
import { CivicFinale } from './components/civic/CivicFinale'
import { CivicHero } from './components/civic/CivicHero'
import { CivicSteps } from './components/civic/CivicSteps'
import { DepartmentsSection, StatsSection } from './components/home/ProofSections'
import { MUTED_TEXT_AA } from './components/contrast'
import { cn } from '@/utils/cn'

// The demo dialog (photo upload, AI result view) is not part of the first screen: it loads when the visitor shows
// intent (pointer over, focus on or touch of a "Try the AI" button) and opens once it is there. Keeping it out of
// the page chunk saves about 25 KB (compressed) on a phone's first load.
const loadTryDemo = () => import('./components/landing/TryDemoModal')
const TryDemoModal = lazy(loadTryDemo)

export default function LandingPage() {
  useDocumentTitle('')
  const { hash } = useLocation()
  const navigate = useNavigate()
  const stats = useApi(() => analyticsService.publicStats(), [])
  const departments = useApi(() => departmentService.list(), [])
  const [tryOpen, setTryOpen] = useState(false)
  const [tryUsed, setTryUsed] = useState(false)
  // The category list names the demo's results; fetched only once the visitor opens it.
  const categories = useApi(() => categoryService.list(), [], { immediate: false })

  const openTry = () => {
    if (!categories.data && !categories.loading) categories.refetch()
    setTryUsed(true)
    setTryOpen(true)
  }

  // Closing drops "#try-ai" again, so the footer link opens the demo a second time.
  const closeTry = () => {
    setTryOpen(false)
    if (hash === '#try-ai') navigate({ hash: '' }, { replace: true, preventScrollReset: true })
  }

  // "/#try-ai" (the footer's "Try the AI" link) opens the demo straight away.
  useEffect(() => {
    if (hash === '#try-ai') openTry()
    // openTry only sets state; running it again on every render is not wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash])

  return (
    <div className={cn('civic-page', MUTED_TEXT_AA)}>
      <ScrollProgress />
      <CivicHero onTryOwn={openTry} onTryIntent={loadTryDemo} />
      <CivicSteps onTry={openTry} onTryIntent={loadTryDemo} />
      <CivicDesks />
      <CivicAiChecks onTry={openTry} onTryIntent={loadTryDemo} />
      <StatsSection stats={stats.data} loading={stats.loading} error={stats.error} />
      <DepartmentsSection departments={departments.error ? null : departments.data} />
      <CivicFinale onTry={openTry} onTryIntent={loadTryDemo} />
      {tryUsed ? (
        <Suspense fallback={null}>
          <TryDemoModal open={tryOpen} onClose={closeTry} categories={categories.data ?? null} />
        </Suspense>
      ) : null}
    </div>
  )
}
