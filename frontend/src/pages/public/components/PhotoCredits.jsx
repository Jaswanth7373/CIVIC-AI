/**
 * PhotoCredits - the attribution list for every photograph in the app (About page, #credits). The data is
 * generated with the photos (src/data/photos.generated.js), so a new photo cannot ship without its credit.
 * Each entry links to the photo's source page and its licence.
 */
import { PHOTO_CREDITS } from '@/data/photos.generated'

export function PhotoCredits() {
  return (
    <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
      {PHOTO_CREDITS.map((credit) => (
        <li key={credit.id} className="grid gap-1 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline sm:gap-6">
          <div className="min-w-0">
            <a
              href={credit.source_url}
              target="_blank"
              rel="noreferrer noopener"
              className="font-medium text-ink underline-offset-4 hover:underline"
            >
              {credit.title}
            </a>
            <p className="mt-0.5 text-sm text-ink-2">
              {credit.author}
              {credit.place ? ` · ${credit.place}` : ''} · {credit.use}
            </p>
          </div>
          <p className="text-sm text-ink-3">
            <a href={credit.license_url} target="_blank" rel="noreferrer noopener" className="underline-offset-4 hover:underline">
              {credit.license}
            </a>
            {' · '}
            {credit.via}
          </p>
        </li>
      ))}
    </ul>
  )
}

export default PhotoCredits
