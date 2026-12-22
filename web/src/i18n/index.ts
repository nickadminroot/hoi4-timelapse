import { ru } from './ru'
import { en } from './en'

// Static tables, map drawing and React all use one language for the life of the page.
export const languages = {
  ru: { name: 'Русский', locale: 'ru-RU', messages: ru },
  en: { name: 'English', locale: 'en-GB', messages: en },
}
export type Language = keyof typeof languages
const key = 'chronos:language'
function supported(value: string | null): value is Language {
  return !!value && Object.hasOwn(languages, value)
}
function current(): Language {
  if (typeof window === 'undefined') return 'ru'
  const override = new URLSearchParams(location.search).get('lang')
  if (supported(override)) return override
  try {
    const saved = localStorage.getItem(key)
    if (supported(saved)) return saved
  } catch {
    /* Storage may be disabled. */
  }
  return 'ru'
}
export const language = current()
export const { locale, messages: msg } = languages[language]
export const plural = new Intl.PluralRules(locale)
export const decimal =
  new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === 'decimal')?.value ?? '.'

export function changeLanguage(next: string) {
  if (!supported(next) || next === language) return
  const url = new URL(location.href)
  try {
    localStorage.setItem(key, next)
    url.searchParams.delete('lang')
  } catch {
    url.searchParams.set('lang', next)
  }
  history.replaceState(history.state, '', url)
  location.reload()
}
