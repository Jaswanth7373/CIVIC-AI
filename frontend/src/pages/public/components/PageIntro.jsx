/**
 * Opening of the inner public pages (How it works, About, Contact), in the landing hero's language: a pill eyebrow,
 * the page title (the page's one h1, its words rising in), a lead paragraph, optional extra content (a call to
 * action) and optional art on the right: a real photograph of an Indian street (StreetPhoto) in a large rounded
 * frame that drifts gently as the page scrolls. It also sets the browser tab title ("About CivicAI | CivicAI"), like
 * PageHeader does for the dashboard screens.
 *
 * Reduced motion and the pre-rendered first paint: the plain heading, the art in place.
 *
 * Props: title (string), documentTitle, index (kept for old call sites; not shown), eyebrow, lead, shot (the photo:
 * a StreetPhoto shot such as 'calm' or 'analyze'), aside (content in the art's place), className, children
 * (rendered under the lead).
 */
import { Parallax, RevealText } from '@/components/motion'
import { StreetPhoto } from '@/components/media/StreetPhoto'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { cn } from '@/utils/cn'
import { MUTED_TEXT_AA } from './contrast'
import { Container } from './Section'

const TITLE = 'text-balance font-display text-[clamp(2.75rem,1.6rem+4.2vw,5.25rem)] font-bold leading-[0.98] tracking-[-0.045em] text-ink'

function IntroArt({ shot }) {
  return (
    <div aria-hidden="true" className="relative hidden h-[24rem] lg:block xl:h-[26rem]">
      <Parallax speed={0.1} className="absolute inset-0" innerClassName="size-full">
        <div className="relative size-full overflow-hidden rounded-[28px] shadow-[var(--elev-floating)] ring-1 ring-line">
          <StreetPhoto shot={shot} sizes="(min-width: 1280px) 30rem, 26rem" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-transparent" />
        </div>
      </Parallax>
    </div>
  )
}

export function PageIntro({ title, documentTitle, eyebrow, lead, shot, aside, className, children }) {
  useDocumentTitle(documentTitle ?? (typeof title === 'string' ? title : undefined))
  const side = aside ?? (shot ? <IntroArt shot={shot} /> : null)

  return (
    <header className={cn('pub-intro relative isolate overflow-clip border-b border-line bg-bg', className)}>
      <Container className="relative grid gap-10 pb-16 pt-12 sm:pb-20 sm:pt-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:items-center lg:gap-16 lg:pb-24 lg:pt-20 xl:grid-cols-[minmax(0,1fr)_minmax(0,32rem)]">
        <div className="min-w-0">
          {eyebrow ? (
            <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink-2">
              <span aria-hidden className="block size-1.5 rounded-full bg-primary" />
              {eyebrow}
            </p>
          ) : null}
          {typeof title === 'string' ? (
            <RevealText as="h1" text={title} stagger={0.05} className={cn(TITLE, 'mt-6')} wordClassName="pb-[0.08em]" />
          ) : (
            <h1 className={cn(TITLE, 'mt-6')}>{title}</h1>
          )}
          {lead ? <p className="mt-6 max-w-[40rem] text-pretty text-[17px] leading-relaxed text-ink-2 sm:text-lg">{lead}</p> : null}
          {children}
        </div>
        {side ? <div className="min-w-0">{side}</div> : null}
      </Container>
    </header>
  )
}

export default PageIntro
