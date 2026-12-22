/**
 * Opening scene of the inner public pages (How it works, About, Contact): an editorial header. An eyebrow index
 * ("01 / How it works"), the page title (the page's one h1) set very large with its words rising out of a mask, a
 * lead paragraph, optional extra content (a call to action) and optional decorative art on the right: the street's
 * own category objects (pre-rendered stills, no WebGL) drifting on parallax layers over a giant outlined index
 * numeral and a lane line drawn in code. It also sets the browser tab title ("About CivicAI | CivicAI"), like
 * PageHeader does for the dashboard screens.
 *
 * Reduced motion and the pre-rendered first paint: the plain heading, the art in place.
 *
 * Props: title (string), documentTitle, index ('01'), eyebrow (label after the index), lead, objects (category kinds
 * for the art, up to three), aside (content in the art's place), className, children (rendered under the lead).
 */
import { Parallax, RevealText } from '@/components/motion'
import { CategoryObject } from '@/components/three/CategoryObject'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { cn } from '@/utils/cn'
import { Container } from './Section'

/** Where each object of the art sits, how big it is and how far it drifts (far layers lag more). */
const ART_SLOTS = [
  { className: 'left-[8%] top-[18%]', size: 208, speed: 0.12 },
  { className: 'right-[4%] top-[4%]', size: 132, speed: 0.24 },
  { className: 'bottom-[2%] right-[18%]', size: 112, speed: -0.08 },
]

function IntroArt({ index, objects }) {
  return (
    <div aria-hidden="true" className="pub-intro-art relative hidden h-[22rem] lg:block xl:h-[24rem]">
      <span className="pub-intro-numeral absolute -right-2 -top-10 select-none">{index}</span>
      <svg className="absolute inset-x-0 bottom-10 h-24 w-full text-marking-500" viewBox="0 0 400 96" fill="none" preserveAspectRatio="none">
        <path d="M0 80 C 120 80, 160 20, 400 16" stroke="currentColor" strokeWidth="3" strokeDasharray="18 14" strokeLinecap="round" opacity="0.7" />
        <path d="M0 92 C 130 92, 180 34, 400 30" stroke="var(--c-line-strong)" strokeWidth="1" />
      </svg>
      {objects.slice(0, ART_SLOTS.length).map((kind, slot) => (
        <Parallax key={kind} speed={ART_SLOTS[slot].speed} className={cn('absolute', ART_SLOTS[slot].className)}>
          <CategoryObject kind={kind} size={ART_SLOTS[slot].size} bob={slot === 0} />
        </Parallax>
      ))}
    </div>
  )
}

export function PageIntro({ title, documentTitle, index, eyebrow, lead, objects, aside, className, children }) {
  useDocumentTitle(documentTitle ?? (typeof title === 'string' ? title : undefined))
  const side = aside ?? (objects?.length ? <IntroArt index={index} objects={objects} /> : null)

  return (
    <header className={cn('pub-intro relative overflow-clip border-b border-line bg-bg', className)}>
      <Container className="relative grid gap-10 pb-14 pt-14 sm:pb-20 sm:pt-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-end lg:gap-12 lg:pb-24 lg:pt-24 xl:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]">
        <div className="min-w-0">
          {eyebrow ? (
            <p className="eyebrow flex items-center gap-3">
              {index ? <span className="text-ink">{index}</span> : null}
              {index ? <span aria-hidden className="h-px w-10 bg-line-strong" /> : null}
              <span>{eyebrow}</span>
            </p>
          ) : null}
          {typeof title === 'string' ? (
            <RevealText as="h1" text={title} stagger={0.06} className="pub-intro-title mt-6 text-ink" wordClassName="pb-[0.08em]" />
          ) : (
            <h1 className="pub-intro-title mt-6 text-ink">{title}</h1>
          )}
          {lead ? <p className="lead-fluid mt-8 max-w-[42rem] text-ink-2">{lead}</p> : null}
          {children}
        </div>
        {side ? <div className="min-w-0">{side}</div> : null}
      </Container>
    </header>
  )
}

export default PageIntro
