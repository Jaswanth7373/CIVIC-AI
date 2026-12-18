/**
 * Dictate the description (Web Speech API, in the interface language: en-IN / hi-IN / te-IN). The final
 * transcript is appended to the text; nothing is sent anywhere by this app (the browser's speech service does
 * the recognition). Hidden where the browser has no speech recognition (Firefox, some WebViews).
 */
import { Mic, MicOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useI18n } from '@/hooks/useI18n'

function recognitionClass() {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

export function VoiceInput({ onText, className }) {
  const { t, speechLang } = useI18n()
  const [listening, setListening] = useState(false)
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
    const recognition = new Recognition()
    recognition.lang = speechLang
    recognition.interimResults = false
    recognition.continuous = true
    recognition.onresult = (event) => {
      const text = Array.from(event.results)
        .slice(event.resultIndex)
        .filter((result) => result.isFinal)
        .map((result) => result[0]?.transcript ?? '')
        .join(' ')
        .trim()
      if (text) onTextRef.current?.(text)
    }
    recognition.onerror = (event) => {
      setError(event.error === 'not-allowed' ? 'Microphone permission was denied.' : 'Voice input stopped.')
      setListening(false)
    }
    recognition.onend = () => setListening(false)
    recognitionRef.current = recognition
    try {
      recognition.start()
      setListening(true)
    } catch {
      setListening(false)
    }
  }

  const stop = () => recognitionRef.current?.stop()

  return (
    <div className={className}>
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
        <span role="status" className="ml-2 text-xs text-ink-2">
          {t('Listening…')}
        </span>
      ) : null}
      {error ? <span className="ml-2 text-xs text-hazard-600">{error}</span> : null}
    </div>
  )
}

export default VoiceInput
