/**
 * Interface text helper. The interface is English only (the Hindi / Telugu interface and its language picker
 * were removed); `t('Text {name}', { name })` fills `{placeholders}` and returns the text. Citizens can still
 * type or dictate a complaint in any language (VoiceInput, speechLanguages.js).
 */
export function translate(text, vars) {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match))
}
