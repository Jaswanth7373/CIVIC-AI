/**
 * Opening block of the inner public pages (About, Features, How it works, Contact): the page title (h1), a lead
 * paragraph, optional extra content and an aside. It also sets the browser tab title ("About CivicAI | CivicAI"),
 * like PageHeader does for the dashboard screens. Quiet on purpose: one title, one sentence, a hairline below.
 *
 * Props: title (string or node), documentTitle, lead, aside, className, children (rendered under the lead, e.g. a
 * call to action). `icon` and `scene` belonged to the old gantry-sign intro and are accepted but unused.
 */
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { cn } from '@/utils/cn'
import { Container, PAGE_TITLE_CLASS } from './Section'

// eslint-disable-next-line no-unused-vars
export function PageIntro({ title, documentTitle, lead, aside, icon, scene, className, children }) {
  useDocumentTitle(documentTitle ?? (typeof title === 'string' ? title : undefined))

  return (
    <header className={cn('border-b border-line bg-bg', className)}>
      <Container className="grid gap-10 pb-12 pt-12 sm:pb-16 sm:pt-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-end lg:gap-16 lg:pb-20 lg:pt-20">
        <div className="min-w-0 max-w-3xl">
          <h1 className={cn(PAGE_TITLE_CLASS, 'text-ink')}>{title}</h1>
          {lead ? <p className="lead-fluid mt-5 max-w-[44rem] text-ink-2">{lead}</p> : null}
          {children}
        </div>
        {aside ? <div className="min-w-0">{aside}</div> : null}
      </Container>
    </header>
  )
}

export default PageIntro
