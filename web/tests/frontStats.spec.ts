import { expect, test } from '@playwright/test'
import { DEFAULT_OPTIONS, empty, type Series } from '../src/data'
import { counterOptions, frontSize, showStrength, stats } from '../src/frontStats'

test('the map takes the classes from the campaign and validates the requested order', () => {
  const series = { groundKeys: ['light_tanks'], airKeys: ['fighters'] } as Series
  const read = (s: string) => counterOptions(series, new URLSearchParams(s), DEFAULT_OPTIONS)
  expect(
    read('counter=light_tanks&extra=light_tanks,fighters,fighters,cas,divisions,tanks,soldiers'),
  ).toEqual({
    counter: 'light_tanks',
    extra: ['fighters', 'divisions', 'tanks'],
  })
  expect(read('counter=field_spg&extra=-')).toEqual({ counter: 'soldiers', extra: [] })
})

test('interpolate equipment including sparse zeros and calculate staffing from the two totals', () => {
  const o = { ...DEFAULT_OPTIONS, counter: 'fill', extra: ['field_support', 'fighters', 'required'] }
  const a = { ...empty, soldiers: 10, required: 20, field_support: 196 },
    b = { ...empty, soldiers: 80, required: 80, fighters: 66 }
  expect(stats(o, a, b, 0.5).map((v) => v.exact)).toEqual(['90%', '98', '33', '50'])
  expect(stats(o, empty)[0].exact).toBe('—')
})

test('front totals remain independent of the line, province counters and air bases', () => {
  const o = { ...DEFAULT_OPTIONS, contacts: false, army: false, air: false }
  expect(showStrength(o, 2)).toBe(true)
  expect(showStrength({ ...o, strength: false, army: true }, 2)).toBe(false)
  expect(frontSize({ ...o, frontScope: 'selected' }, 250, false, 2)).toBeUndefined()
  expect(frontSize({ ...o, frontScope: 'major' }, 58, false, 2)).toBeUndefined()
  expect(frontSize(o, 58, false, 2)).toBe('small')
  expect(frontSize(o, 250, true, 2)).toBe('large')
})
