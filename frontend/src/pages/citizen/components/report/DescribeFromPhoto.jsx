/**
 * "Describe from photo": writes a draft description from the photo analysis the wizard already ran
 * (useCategorySuggestion -> POST /api/ai/classify/, on our server; describePhoto.js turns its result into words).
 *
 * - Shown only when a photo was added. While the photo is still being read the button waits; after a failure
 *   it offers to try again.
 * - An empty description is filled; otherwise the draft is added after a blank line. "Undo" restores the
 *   text as it was.
 * - Always labelled as an AI draft to check, and in Demo AI Mode it says the draft may name the wrong problem.
 */
import { RotateCcw, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useI18n } from '@/hooks/useI18n'
import { cn } from '@/utils/cn'
import { describePhoto } from './describePhoto'

export function DescribeFromPhoto({ image, suggestion, categories, description, maxLength, onDescription, className }) {
  const { t } = useI18n()
  const [undo, setUndo] = useState(null)
  const [empty, setEmpty] = useState(false)
  if (!image) return null

  const status = suggestion?.status
  // While only the text is re-read, the hook keeps the answer for the same photo, so the photo's reading stays
  // usable; for a new photo it gives no answer until that photo has been read.
  const result = suggestion?.result?.vision ? suggestion.result : null
  const busy = !result && (status === 'waiting' || status === 'loading')
  const failed = status === 'error'
  const demo = Boolean(result?.is_demo || result?.vision?.is_demo)

  const write = () => {
    const draft = describePhoto(result, categories)
    if (!draft) {
      setEmpty(true)
      return
    }
    setEmpty(false)
    const current = description.trim()
    setUndo(description)
    onDescription((current ? `${current}\n\n${draft}` : draft).slice(0, maxLength))
  }

  const restore = () => {
    onDescription(undo ?? '')
    setUndo(null)
  }

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex flex-wrap items-center gap-2">
        {failed ? (
          <Button type="button" size="sm" variant="outline" leftIcon={RotateCcw} onClick={suggestion.retry}>
            {t('Read the photo again')}
          </Button>
        ) : (
          <Button type="button" size="sm" variant="outline" leftIcon={Sparkles} onClick={write} disabled={busy || !result} loading={busy}>
            {busy ? t('Reading the photo…') : t('Describe from photo')}
          </Button>
        )}
        {undo !== null ? (
          <Button type="button" size="sm" variant="ghost" onClick={restore}>
            {t('Undo')}
          </Button>
        ) : null}
      </div>
      {failed ? (
        <p role="alert" className="text-xs text-hazard-600">
          {t('The photo could not be read just now. Try again, or describe the problem yourself.')}
        </p>
      ) : empty ? (
        <p role="status" className="text-xs text-ink-2">
          {t('The AI found nothing it could describe in this photo. Describe the problem yourself.')}
        </p>
      ) : undo !== null ? (
        <p role="status" className="text-xs text-ink-2">
          {t('Draft written from the photo by the AI. Check it and change anything that is wrong.')}
          {demo ? ` ${t('Demo AI Mode is on, so the draft may name the wrong problem.')}` : ''}
        </p>
      ) : null}
    </div>
  )
}

export default DescribeFromPhoto
