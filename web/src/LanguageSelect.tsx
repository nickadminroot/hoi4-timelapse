import { Languages } from 'lucide-react'
import { changeLanguage, language, languages, msg } from './i18n'

export function LanguageSelect({ beforeChange, disabled }: { beforeChange: () => void; disabled?: boolean }) {
  return (
    <label className="row language-select">
      <Languages size={16} aria-hidden />
      <select
        value={language}
        aria-label={msg.language}
        disabled={disabled}
        onChange={(e) => {
          beforeChange()
          changeLanguage(e.target.value)
        }}
      >
        {Object.entries(languages).map(([code, { name }]) => (
          <option key={code} value={code} lang={code}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
