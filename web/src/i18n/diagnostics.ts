import { language, languages, type Language } from './index'
import { ru } from './ru'

// Published profiles contain rendered Russian strings. Match whole messages
// only, preserving paths, mod names and unknown errors from external tools.
type Key = keyof typeof ru.server
export function makeDiagnostic(language: Language) {
  const msg = languages[language].messages
  const exact = new Map<string, string>()
  const patterns: [Key, RegExp][] = []
  if (language !== 'ru') {
    for (const key of Object.keys(ru.server) as Key[]) {
      const source = ru.server[key]
      if (key === 'location') patterns.push([key, /^Слой (\d+), (.+):(\d+)$/])
      else if (!source.includes('{}')) exact.set(source, msg.server[key])
      else {
        const parts = source.split('{}').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        patterns.push([key, new RegExp(`^${parts.join('(.*?)')}$`, 's')])
      }
    }
  }
  return function diagnostic(text: string): string {
    if (language === 'ru') return text
    const direct = exact.get(text)
    if (direct) return direct
    for (const [key, pattern] of patterns) {
      const match = pattern.exec(text)
      if (!match) continue
      let i = 0
      return msg.server[key].replaceAll('{}', () => {
        const part = match[++i]
        // Only translate nested diagnostics and field labels, never user input.
        if (key === 'layer' || key === 'read' || (i === 1 && part.startsWith('Слой ') && key !== 'location'))
          return diagnostic(part)
        if ((i === 1 && (key === 'missingPath' || key === 'invalidPath')) || (i === 2 && key === 'skip'))
          return exact.get(part) ?? part
        return part
      })
    }
    return text
  }
}
export const diagnostic = makeDiagnostic(language)
