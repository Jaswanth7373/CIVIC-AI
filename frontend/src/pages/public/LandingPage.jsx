/**
 * Landing page (public, "/"): a cinematic scroll in eight beats, then the site footer (PublicLayout).
 * 0. Hero: the live 3D street, the giant wordmark, the subtitle and the calls to action (HeroSection).
 * 1. Manifesto: a night band, one statement lit word by word (ManifestoBand).
 * 2. How CivicAI works: the pinned 3D story in five chapters (HowSection).
 * 3. What the AI looks at: an illustrated scan of a sample photo, and the real demo on request (AiLensSection).
 * 4. Three desks: citizen, officer and administrator, side by side as the page scrolls (DesksSection).
 * 5. Live numbers from the database (NumbersSection) - nothing when the request fails.
 * 6. The departments a report can reach, in an endless row (DepartmentsMarquee) - nothing when there are none.
 * 7. Finale: "Your street. Fixed." over the street at night (FinaleSection).
 * Try the AI with a photo: the public demo (POST /api/ai/demo/, nothing stored), opened on request.
 * Phones and reduced motion: nothing is pinned; every beat is an ordinary stacked section.
 */
import { Suspense, lazy, useState } from 'react'
import { ScrollProgress } from '@/components/motion'
import { useApi } from '@/hooks/useApi'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { analyticsService } from '@/services/analyticsService'
import { categoryService } from '@/services/categoryService'
import { departmentService } from '@/services/departmentService'
import '@/styles/landing.css'
import { AiLensSection } from './components/landing/AiLensSection'
import { DepartmentsMarquee } from './components/landing/DepartmentsMarquee'
import { DesksSection } from './components/landing/DesksSection'
import { FinaleSection } from './components/landing/FinaleSection'
import { HeroSection } from './components/landing/HeroSection'
import { HowSection } from './components/landing/HowSection'
import { ManifestoBand } from './components/landing/ManifestoBand'
import { NumbersSection } from './components/landing/NumbersSection'
import { MUTED_TEXT_AA } from './components/contrast'

// The demo dialog (photo upload, AI result view) is not part of the first screen: it loads when the visitor shows
// intent (pointer over, focus on or touch of the "Try the AI" link) and opens once it is there. Keeping it out of
// the page chunk saves about 25 KB (compressed) on a phone's first load.
const loadTryDemo = () => import('./components/landing/TryDemoModal')
const TryDemoModal = lazy(loadTryDemo)

export default function LandingPage() {
  useDocumentTitle('')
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

  return (
    <div className={MUTED_TEXT_AA}>
      <ScrollProgress />
      <HeroSection onTryOwn={openTry} onTryIntent={loadTryDemo} />
      <ManifestoBand />
      <HowSection />
      <AiLensSection onTry={openTry} onTryIntent={loadTryDemo} />
      <DesksSection />
      <NumbersSection stats={stats.data} loading={stats.loading} error={stats.error} />
      <DepartmentsMarquee departments={departments.error ? null : departments.data} />
      <FinaleSection onTry={openTry} onTryIntent={loadTryDemo} />
      {tryUsed ? (
        <Suspense fallback={null}>
          <TryDemoModal open={tryOpen} onClose={() => setTryOpen(false)} categories={categories.data ?? null} />
        </Suspense>
      ) : null}
    </div>
  )
}
