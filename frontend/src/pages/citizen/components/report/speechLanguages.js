/**
 * The languages a citizen can dictate a report in (Web Speech API locale codes). English plus ten Indian
 * languages; each name is shown in its own script with the English name after it.
 *
 * Whether a language actually works depends on the browser's speech service (Chrome: Google, Edge: Microsoft).
 * Both list all of these for India, but a browser that does not answers with `language-not-supported`, which
 * VoiceInput reports in plain words.
 */
export const SPEECH_LANGUAGES = Object.freeze([
  { code: 'en-IN', native: 'English', english: 'English (India)' },
  { code: 'hi-IN', native: 'हिन्दी', english: 'Hindi' },
  { code: 'bn-IN', native: 'বাংলা', english: 'Bengali' },
  { code: 'te-IN', native: 'తెలుగు', english: 'Telugu' },
  { code: 'mr-IN', native: 'मराठी', english: 'Marathi' },
  { code: 'ta-IN', native: 'தமிழ்', english: 'Tamil' },
  { code: 'gu-IN', native: 'ગુજરાતી', english: 'Gujarati' },
  { code: 'kn-IN', native: 'ಕನ್ನಡ', english: 'Kannada' },
  { code: 'ml-IN', native: 'മലയാളം', english: 'Malayalam' },
  { code: 'pa-IN', native: 'ਪੰਜਾਬੀ', english: 'Punjabi' },
  { code: 'ur-IN', native: 'اردو', english: 'Urdu' },
])

const STORAGE_KEY = 'civicai:speech-language'

export function isSpeechLanguage(code) {
  return SPEECH_LANGUAGES.some((item) => item.code === code)
}

/** The language picked last time on this device, else the interface language's locale, else English. */
export function initialSpeechLanguage(fallback) {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (isSpeechLanguage(saved)) return saved
  } catch {
    // Storage blocked (private mode, policy): fall through.
  }
  return isSpeechLanguage(fallback) ? fallback : 'en-IN'
}

export function rememberSpeechLanguage(code) {
  try {
    window.localStorage.setItem(STORAGE_KEY, code)
  } catch {
    // Not remembered; the picker still works for this visit.
  }
}
