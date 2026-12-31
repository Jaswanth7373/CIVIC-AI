/**
 * Dictate the description (Web Speech API) in English or one of ten Indian languages (speechLanguages.js).
 *
 * - The citizen picks the language they will speak; it starts as English (India) and the choice is
 *   remembered on this device. Changing it while listening stops the current session.
 * - Words appear live while they are spoken (interim results); each finished phrase is appended to the text
 *   (`onText`), in the language and script it was spoken in.
 * - The browser's own speech service does the recognition (Google in Chrome, Microsoft in Edge): this app sends
 *   no audio anywhere, and the hint under the button says so plainly.
 * - Every failure is explained in words (permission denied, language not supported, no speech, offline...).
 * - Hidden where the browser has no speech recognition (Firefox, some WebViews); typing always works.
 */
import { Mic, MicOff } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useI18n } from '@/hooks/useI18n'
import { cn } from '@/utils/cn'
import { SPEECH_LANGUAGES, initialSpeechLanguage, rememberSpeechLanguage } from './speechLanguages'

function recognitionClass() {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

const ERRORS = {
  'not-allowed': 'Microphone permission was denied. Allow the microphone for this site, or type instead.',
  'service-not-allowed': 'Speech recognition is turned off in this browser. Type instead.',
  'language-not-supported': 'This browser cannot recognise that language. Pick another language, or type instead.',
  'no-speech': 'No speech was heard. Try again, a little closer to the microphone.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs an internet connection. Try again, or type instead.',
}

export function VoiceInput({ onText, className }) {
  const { t, speechLang } = useI18n()
  const selectId = useId()
  const [language, setLanguage] = useState(() => initialSpeechLanguage(speechLang))
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const recognitionRef = useRef(null)
  const onTextRef = useRef(onText)
  useEffect(() => {
    onTextRef.current = onText
  })
  useEffect(() => () => recognitionRef.current?.abort?.(), [])

  const Recognition = recognitionClass()
  if (!Recognition) return null

  const start = () => {
    setError('')
    setInterim('')
    const recognition = new Recognition()
    recognition.lang = language
    recognition.interimResults = true
    recognition.continuous = true
    recognition.maxAlternatives = 1
    recognition.onresult = (event) => {
      const finished = []
      let pending = ''
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        const text = result?.[0]?.transcript ?? ''
        if (result.isFinal) finished.push(text)
        else pending += text
      }
      const final = finished.join(' ').trim()
      if (final) onTextRef.current?.(final)
      setInterim(pending.trim())
    }
    recognition.onerror = (event) => {
      if (event.error !== 'aborted') setError(ERRORS[event.error] ?? 'Voice input stopped.')
      setListening(false)
    }
    recognition.onend = () => {
      setListening(false)
      setInterim('')
    }
    recognitionRef.current = recognition
    try {
      recognition.start()
      setListening(true)
    } catch {
      setListening(false)
      setError('Voice input could not start. Try again.')
    }
  }

  const stop = () => recognitionRef.current?.stop()

  const pickLanguage = (code) => {
    if (listening) recognitionRef.current?.abort?.()
    setLanguage(code)
    setError('')
    rememberSpeechLanguage(code)
  }

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={selectId} className="text-sm font-medium text-ink-2">
          {t('I will speak in')}
        </label>
        {/* System font: the option names use ten scripts, and the web fonts for them would be downloaded just
            to measure this control: Chrome sizes a select by measuring every option in its font. */}
        <select
          id={selectId}
          value={language}
          onChange={(event) => pickLanguage(event.target.value)}
          className="h-9 rounded-full border border-line-strong bg-surface px-3 text-sm text-ink [font-family:system-ui,sans-serif] hover:border-field pointer-coarse:h-11"
        >
          {SPEECH_LANGUAGES.map((item) => (
            <option key={item.code} value={item.code} lang={item.code}>
              {item.native === item.english ? item.native : `${item.native} - ${item.english}`}
            </option>
          ))}
        </select>
        <Button
          type="button"
          size="sm"
          variant={listening ? 'primary' : 'outline'}
          leftIcon={listening ? MicOff : Mic}
          onClick={listening ? stop : start}
          aria-pressed={listening}
        >
          {listening ? t('Stop') : t('Speak')}
        </Button>
        {listening ? (
          <span role="status" className="text-xs text-ink-2">
            {t('Listening…')}
          </span>
        ) : null}
      </div>
      {interim ? (
        <p lang={language} className="rounded-lg bg-surface-2 px-3 py-1.5 text-sm italic text-ink-2" aria-live="polite">
          {interim}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-hazard-600">
          {error}
        </p>
      ) : (
        <p className="text-xs text-ink-3">
          {t("Your browser's speech service turns your words into text. Check the text before you continue.")}
        </p>
      )}
    </div>
  )
}

export default VoiceInput
