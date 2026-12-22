import { expect, test } from '@playwright/test'
import { languages } from '../src/i18n'
import { makeDiagnostic } from '../src/i18n/diagnostics'

test('all dictionaries cover every message and preserve diagnostic parameters', () => {
  const source = languages.ru.messages
  for (const { messages } of Object.values(languages)) {
    expect(messages.months).toHaveLength(12)
    expect(messages.shortMonths).toHaveLength(12)
    expect(Object.keys(messages).sort()).toEqual(Object.keys(source).sort())
    for (const [key, text] of Object.entries(source.server)) {
      const template = messages.server[key as keyof typeof source.server]
      expect(template.split('{}').length, key).toBe(text.split('{}').length)
    }
  }
  expect(source.metricsCount(21, 'one')).toBe('21 показатель')
})

test('nested warnings keep filenames and unknown messages intact', () => {
  const translate = makeDiagnostic('en')
  const warning = 'Слой 2, common/Мой мод.txt:15: незакрытая скобка, файл пропущен.'
  expect(translate(warning)).toBe('Layer 2, common/Мой мод.txt:15 contains an unclosed brace. File skipped.')
  expect(translate('error in Мой мод')).toBe('error in Мой мод')
  expect(makeDiagnostic('ru')(warning)).toBe(warning)
})
