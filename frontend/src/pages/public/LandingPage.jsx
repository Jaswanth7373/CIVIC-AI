/**
 * Landing page (public, "/"). Content diet (redesign phase 5): four parts and the footer.
 * 1. Hero: the 3D Indian street, the title, the subtitle and two calls to action (HeroSection).
 * 2. How CivicAI works: the scroll story, five steps of one sentence each beside the 3D street (HowSection).
 * 3. Trust: three live figures from the database and one call to action (TrustStrip).
 * 4. Try the AI with a photo: the public demo (POST /api/ai/demo/, nothing stored), opened on request.
 * The detail that used to fill eight more sections lives on /how-it-works.
 */
import { Suspense, lazy, useState } from 'react'
import { ScrollProgress } from '@/components/motion/ScrollProgress'
import { useApi } from '@/hooks/useApi'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { analyticsService } from '@/services/analyticsService'
import { categoryService } from '@/services/categoryService'
import '@/styles/landing.css'
import { HeroSection } from './components/landing/HeroSection'
import { HowSection } from './components/landing/HowSection'
import { TrustStrip } from './components/landing/TrustStrip'
import { MUTED_TEXT_AA } from './components/contrast'

// The demo dialog (photo upload, AI result view) is not part of the first screen: it loads when the visitor shows
// intent (pointer over, focus on or touch of the "Try the AI" link) and opens once it is there. Keeping it out of
// the page chunk saves about 25 KB (compressed) on a phone's first load.
const loadTryDemo = () => import('./components/landing/TryDemoModal')
const TryDemoModal = lazy(loadTryDemo)

export default function LandingPage() {
  useDocumentTitle('')
  const stats = useApi(() => analyticsService.publicStats(), [])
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
      <HowSection />
      <TrustStrip stats={stats.data} loading={stats.loading} error={stats.error} />
      {tryUsed ? (
        <Suspense fallback={null}>
          <TryDemoModal open={tryOpen} onClose={() => setTryOpen(false)} categories={categories.data ?? null} />
        </Suspense>
      ) : null}
    </div>
  )
}
