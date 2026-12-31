/**
 * AskComplaints (/admin/ask, /officer/ask) - ask a question about the complaints in plain words.
 *
 * POST /ai/assistant/ `{question}` -> `{answer, evidence: 'enough'|'partial'|'none', citations: [{id, reference,
 * category, area, status, text, found_by}], figures: [{label, count}], links: [{from, to, kind, complaints}],
 * groups: [text], steps: [{step, tool, action, result}], search_methods, search_complete, complaints_searched, processing_time_ms}`.
 *
 * The answer is put together from counted facts and stored complaints (no text generator), so every answer lists the
 * complaints behind it and, on request, the steps that led to it. Officers only get their department's complaints.
 */
import { ArrowUpRight, MessageCircleQuestionMark, Search } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Disclosure } from '@/components/ui/Disclosure'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAuth } from '@/hooks/useAuth'
import { aiService } from '@/services'
import { getErrorMessage } from '@/utils/errors'
import { formatNumber } from '@/utils/format'

const MIN_LENGTH = 3
const MAX_LENGTH = 500

const EXAMPLES = {
  admin: ['Which area has the most garbage complaints?', 'How many complaints are overdue?', 'What are the main problems in the city?'],
  officer: ['Which complaints are overdue?', 'Which area has the most complaints?', 'What are the main problems?'],
}

const EVIDENCE = {
  enough: { tone: 'green', label: 'Backed by matching complaints' },
  partial: { tone: 'orange', label: 'Partly matching complaints' },
  none: { tone: 'neutral', label: 'No matching complaints' },
}

function Figures({ rows }) {
  const top = Math.max(...rows.map((row) => row.count), 1)
  return (
    <ul className="space-y-2" aria-label="Complaints counted">
      {rows.map((row) => (
        <li key={row.label} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm sm:grid-cols-[minmax(0,15rem)_1fr_auto]">
          <span className="truncate text-ink-2">{row.label}</span>
          <span aria-hidden className="h-2 overflow-hidden rounded-full bg-sunken">
            <span className="block h-full rounded-full bg-guide-500" style={{ width: `${(row.count / top) * 100}%` }} />
          </span>
          <span className="font-semibold text-ink tabular">{formatNumber(row.count)}</span>
        </li>
      ))}
    </ul>
  )
}

function Citation({ item, base }) {
  return (
    <li className="border-t border-line py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link
          to={`${base}/complaints/${item.id}`}
          className="inline-flex items-center gap-1 text-sm font-semibold text-primary-ink hover:underline pointer-coarse:min-h-11"
        >
          {item.reference}
          <ArrowUpRight aria-hidden className="size-3.5" />
        </Link>
        <Badge size="sm">{item.category}</Badge>
        <span className="text-xs text-ink-3">{[item.area, item.status].filter(Boolean).join(' · ')}</span>
      </div>
      <p className="mt-1 text-sm text-ink-2">{item.text}</p>
    </li>
  )
}

function Answer({ data, base }) {
  const evidence = EVIDENCE[data.evidence] ?? EVIDENCE.none
  return (
    <Card>
      <CardHeader title="Answer" description={data.question} actions={<Badge tone={evidence.tone}>{evidence.label}</Badge>} />
      <CardBody className="space-y-5">
        <p className="max-w-prose text-base text-ink">{data.answer}</p>
        {data.groups?.length ? (
          <section aria-label="Problems that belong together">
            <h3 className="mb-2 text-sm font-semibold text-ink">Problems that belong together</h3>
            <ul className="space-y-1.5 text-sm text-ink-2">
              {data.groups.map((group) => (
                <li key={group}>{group}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {data.figures?.length ? <Figures rows={data.figures} /> : null}
        {data.citations?.length ? (
          <section aria-label="Complaints behind this answer">
            <h3 className="mb-2 text-sm font-semibold text-ink">Complaints behind this answer</h3>
            <ul>
              {data.citations.map((item) => (
                <Citation key={item.id} item={item} base={base} />
              ))}
            </ul>
          </section>
        ) : null}
        {data.search_complete === false ? (
          <p className="text-xs text-ink-3">New complaints are still being prepared for search. Ask again in a moment for a complete result.</p>
        ) : null}
        <Disclosure title="How this answer was found">
          <ol className="space-y-1.5 text-sm text-ink-2">
            {data.steps?.map((step) => (
              <li key={step.step} className="grid grid-cols-[1.25rem_1fr] gap-2">
                <span className="text-ink-3 tabular">{step.step}</span>
                <span>
                  {step.action}: <span className="font-medium text-ink">{step.result}</span>
                </span>
              </li>
            ))}
          </ol>
          {data.links?.length ? (
            <p className="mt-3 text-sm text-ink-2">
              Often reported together:{' '}
              {data.links.map((link) => `${link.from} and ${link.to} (${formatNumber(link.complaints)})`).join(', ')}
            </p>
          ) : null}
          <p className="mt-3 text-xs text-ink-3">
            {formatNumber(data.complaints_searched)} complaints searched in {formatNumber(data.processing_time_ms)} ms, on this server.
          </p>
        </Disclosure>
      </CardBody>
    </Card>
  )
}

export default function AskComplaints() {
  const { user } = useAuth()
  const role = user?.role === 'admin' ? 'admin' : 'officer'
  const [question, setQuestion] = useState('')
  const [fieldError, setFieldError] = useState(null)
  const [state, setState] = useState({ status: 'idle', data: null, error: null, asked: '' })
  const latest = useRef(0)

  const ask = async (text) => {
    const wanted = text.trim()
    if (wanted.length < MIN_LENGTH) {
      setFieldError('Type a question first.')
      return
    }
    setFieldError(null)
    const request = ++latest.current
    setState({ status: 'loading', data: null, error: null, asked: wanted })
    try {
      const data = await aiService.ask(wanted)
      if (request === latest.current) setState({ status: 'done', data, error: null, asked: wanted })
    } catch (error) {
      if (request === latest.current) setState({ status: 'error', data: null, error, asked: wanted })
    }
  }

  const loading = state.status === 'loading'

  return (
    <>
      <PageHeader
        title="Ask about complaints"
        description={
          role === 'admin'
            ? 'Ask in your own words. Answers come only from the complaints stored in CivicAI.'
            : "Ask in your own words. Answers come only from your department's complaints."
        }
      />
      <div className="space-y-4">
        <Card>
          <CardBody>
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault()
                ask(question)
              }}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <FormField label="Your question" error={fieldError} className="min-w-0 flex-1">
                  <Input
                    value={question}
                    maxLength={MAX_LENGTH}
                    onChange={(event) => {
                      setQuestion(event.target.value)
                      setFieldError(null)
                    }}
                    placeholder="For example: open potholes in Kukatpally this month"
                    autoComplete="off"
                  />
                </FormField>
                <Button type="submit" leftIcon={Search} loading={loading} className="sm:mt-6.5">
                  Ask
                </Button>
              </div>
            </form>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Example questions">
              {EXAMPLES[role].map((example) => (
                <Button
                  key={example}
                  size="sm"
                  variant="outline"
                  disabled={loading}
                  onClick={() => {
                    setQuestion(example)
                    ask(example)
                  }}
                >
                  {example}
                </Button>
              ))}
            </div>
          </CardBody>
        </Card>

        <div aria-live="polite" aria-busy={loading}>
          {loading ? (
            <Card>
              <CardHeader title="Searching the complaints" description={state.asked} />
              <CardBody>
                <Skeleton lines={5} />
              </CardBody>
            </Card>
          ) : state.status === 'error' ? (
            <ErrorState title="The question could not be answered" message={getErrorMessage(state.error)} onRetry={() => ask(state.asked)} />
          ) : state.data ? (
            <Answer data={state.data} base={`/${role}`} />
          ) : (
            <EmptyState
              icon={MessageCircleQuestionMark}
              title="No question yet"
              description="Ask how many, which area, what is similar to a complaint number, or what the main problems are."
            />
          )}
        </div>
      </div>
    </>
  )
}
