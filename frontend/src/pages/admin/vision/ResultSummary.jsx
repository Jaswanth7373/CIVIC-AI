/**
 * ResultSummary - the right panel: detected domains, object counts, damage analysis, safety notes, the suggested
 * department and severity, the AI interpretation and what a person still has to check. Everything shown comes
 * from the stored report; nothing is computed or guessed here.
 */
import { AlertTriangle, Building2, Layers, ShieldAlert } from 'lucide-react'
import { Alert, Badge, Card, CardBody, CardHeader } from '@/components/ui'
import { STATUS, domainColour, percent, score } from './visionUtils'

function Section({ title, children }) {
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-3">{title}</h3>
      {children}
    </div>
  )
}

export function ResultSummary({ analysis }) {
  const report = analysis.report
  const damage = report.damage
  const severity = report.severity_suggestion
  const department = report.department
  return (
    <Card>
      <CardHeader title="Analysis" icon={Layers} description={report.primary_domain_label ?? 'No civic domain identified'} />
      <CardBody className="space-y-5">
        <Section title="Domains">
          <ul className="space-y-1.5">
            {report.domains.slice(0, 5).map((domain) => (
              <li key={domain.key} className="flex items-center gap-2 text-sm">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: domainColour(domain.key) }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-ink">
                  {domain.label}
                  {domain.key === report.primary_domain && <span className="ml-1 text-ink-3">(primary)</span>}
                </span>
                <span className="tabular-nums text-ink-3" title="Scene probability x 0.6 + best detection x 0.4">
                  {score(domain.score)}
                </span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Objects">
          <p className="text-sm text-ink-2">
            {report.object_count} identified{report.unidentified_count ? `, ${report.unidentified_count} unidentified` : ''}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(report.status_counts ?? {}).map(([status, count]) => (
              <Badge key={status} tone={STATUS[status]?.tone} size="sm">
                {count} {STATUS[status]?.label.toLowerCase() ?? status}
              </Badge>
            ))}
          </div>
          <ul className="space-y-1 text-sm">
            {report.counts.slice(0, 8).map((row) => (
              <li key={row.key} className="flex justify-between gap-2">
                <span className="truncate text-ink">{row.label}</span>
                <span className="tabular-nums text-ink-3">{row.count}</span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Damage">
          {damage.count === 0 ? (
            <p className="text-sm text-ink-2">No visible damage identified.</p>
          ) : (
            <>
              <ul className="space-y-1 text-sm">
                {damage.types.map((type) => (
                  <li key={type.key} className="flex justify-between gap-2">
                    <span className="truncate text-ink">{type.count} x {type.label}</span>
                    <span className="tabular-nums text-ink-3">{percent(type.area_ratio, 1)} of image</span>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-ink-2">
                Damaged area {percent(damage.damaged_area_ratio, 1)} of the image
                {damage.water_coverage_ratio > 0 && `; visible water ${percent(damage.water_coverage_ratio)}`}.
              </p>
            </>
          )}
        </Section>

        {damage.safety.length > 0 && (
          <Alert tone={damage.safety.some((note) => note.urgent_inspection) ? 'danger' : 'warning'} icon={ShieldAlert} title="Needs qualified inspection">
            <ul className="list-disc space-y-1 pl-4">
              {damage.safety.map((note) => (
                <li key={note.key}>{note.note}</li>
              ))}
            </ul>
          </Alert>
        )}

        {department && (
          <Section title="Suggested routing">
            <p className="flex items-start gap-2 text-sm text-ink">
              <Building2 className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden="true" />
              <span>
                {department.department_name ?? department.department_hint}
                {department.category_name && <span className="block text-ink-3">Category: {department.category_name}</span>}
              </span>
            </p>
          </Section>
        )}

        {severity && (
          <Section title="Severity suggestion">
            <p className="text-sm text-ink">
              <span className="font-semibold capitalize">{severity.severity}</span>
              {severity.score != null && <span className="text-ink-3"> ({Math.round(severity.score)}/100)</span>}
            </p>
            <p className="text-xs text-ink-3">{severity.basis}.</p>
          </Section>
        )}

        <Section title="Interpretation">
          <ul className="space-y-1 text-sm text-ink-2">
            {report.interpretation.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Section>

        {report.human_review.length > 0 && (
          <Section title="For a person to check">
            <ul className="space-y-1 text-sm text-ink-2">
              {report.human_review.map((line) => (
                <li key={line} className="flex gap-2">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-ink-3" aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </CardBody>
    </Card>
  )
}
