import { expect, test } from '@playwright/test'
import { fitBarNumber } from '../movie/barNumber'
import { fmt } from '../src/data'
import { msg } from '../src/i18n'

const width = (text: string) => text.length
const fit = (n: number, max: number) => fitBarNumber(fmt(n), max, width)

test('bar labels keep the full integer while it fits, including at the exact edge', () => {
  expect(fit(58103, 6)).toEqual({ text: fmt(58103), scale: 1 })
  expect(fit(2450414, 9)).toEqual({ text: fmt(2450414), scale: 1 })
  expect(fitBarNumber('—', 1, width)).toEqual({ text: '—', scale: 1 })
})

test('narrow bars switch units before shrinking, including during the transition to millions', () => {
  expect(fit(591130, 5)).toEqual({ text: msg.shortThousands('591'), scale: 1 })
  expect(fit(999499, 5)).toEqual({ text: msg.shortThousands('999'), scale: 1 })
  expect(fit(999500, 5)).toEqual({ text: msg.shortMillions('1'), scale: 1 })
  expect(fit(2450414, 5)).toEqual({ text: msg.shortMillions(fmt(2.45, 2)), scale: 1 })
  expect(fit(2450414, 4)).toEqual({ text: msg.shortMillions(fmt(2.5, 1)), scale: 1 })
})

test('balance signs and summary arrows survive abbreviation and only the shortest form can scale', () => {
  const text = `↑ ${fmt(1275000)} ↓ ${fmt(2025000)} Δ −${fmt(750000)}`
  expect(fitBarNumber(text, 22, width)).toEqual({
    text: `↑ ${msg.shortMillions(fmt(1.3, 1))} ↓ ${msg.shortMillions('2')} Δ −${msg.shortThousands('750')}`,
    scale: 1,
  })
  expect(fitBarNumber(text, 23, width)).toEqual({
    text: `↑ ${msg.shortMillions(fmt(1.28, 2))} ↓ ${msg.shortMillions(fmt(2.03, 2))} Δ −${msg.shortThousands('750')}`,
    scale: 1,
  })
  expect(fitBarNumber(`+${fmt(123456)}`, 4, width)).toEqual({
    text: '+' + msg.shortThousands('123'),
    scale: 0.8,
  })
})
