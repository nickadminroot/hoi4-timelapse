import { expect, test } from '@playwright/test'
import { languages } from '../src/i18n'
import { drawRoster, rosterPages, type Roster } from '../movie/roster'
import { column, insetSlots } from '../movie/scene'

const entry = { tag: 'AAA', name: 'Страна', player: 'Player', generals: ['One', 'Two'] }
const page: Roster = { start: 1, end: 7, countries: [entry] }
const inset = { start: 7, until: 9, spec: { slot: 'upperLeft' as const } }

test('credits reserve space next to the sidebar and clear before a theatre appears', () => {
  const [credits] = rosterPages([page], 9, [inset])
  const { x, w } = credits.box
  expect(x - w / 2).toBeGreaterThan(column.x + column.width)
  expect(x + w / 2).toBeLessThan(insetSlots.upperLeft.x + insetSlots.upperLeft.width)
  expect(() => rosterPages([{ ...page, end: 7.1 }], 9, [inset])).toThrow(/overlaps/)
  const lower = { ...inset, start: 0, spec: { slot: 'lowerLeft' as const } }
  expect(rosterPages([page], 9, [lower])).toHaveLength(1)
  expect(() => rosterPages([{ ...page, countries: Array(4).fill(entry) }], 9, [lower])).toThrow(/overlaps/)
  expect(() => rosterPages([{ ...page, countries: Array(8).fill(entry) }], 9, [])).toThrow(/Split/)
})

test('credits reject invalid intervals, blank names, missing roles and overlapping pages', () => {
  for (const [start, end] of [
    [-1, 1],
    [2, 2],
    [2, 10],
    [NaN, 2],
  ])
    expect(() => rosterPages([{ ...page, start, end }], 9, [])).toThrow(/timing/)
  expect(() => rosterPages([page, page], 9, [])).toThrow(/timing/)
  expect(() => rosterPages([{ ...page, countries: [] }], 9, [])).toThrow(/Empty/)
  for (const invalid of [{ name: ' ' }, { player: 'A\nB' }, { generals: [''] }])
    expect(() => rosterPages([{ ...page, countries: [{ ...entry, ...invalid }] }], 9, [])).toThrow(/entry/)
})

test('roster headings distinguish a single coop from several in both languages', () => {
  for (const [code, singular, plural] of [
    ['en', 'COOP', 'COOPS'],
    ['ru', 'ГЕНЕРАЛ', 'ГЕНЕРАЛЫ'],
  ] as const) {
    const { locale, messages } = languages[code]
    const rules = new Intl.PluralRules(locale)
    expect(messages.movieCoops(rules.select(1))).toBe(singular)
    expect(messages.movieCoops(rules.select(2))).toBe(plural)
    expect(messages.movieCoops(rules.select(5))).toBe(plural)
  }
})

test('each country gets its own flag, main player and coops', () => {
  const second = { tag: 'BBB', name: 'Другая', player: 'Player2', generals: ['Three'] }
  const [credits] = rosterPages([{ ...page, countries: [entry, second] }], 9, [])
  const lines: string[] = [],
    flags: string[] = []
  const ctx = new Proxy(
    { globalAlpha: 1 },
    {
      get: (target, key) =>
        key === 'fillText' ? (s: string) => lines.push(s) : (Reflect.get(target, key) ?? (() => {})),
    },
  ) as unknown as CanvasRenderingContext2D
  drawRoster(ctx, credits, 2, (tag) => {
    flags.push(tag)
    return undefined
  })
  expect(flags).toEqual(['AAA', 'BBB'])
  expect(lines).toEqual([
    'Страна',
    'Player',
    'ГЕНЕРАЛЫ',
    'One',
    'Two',
    'Другая',
    'Player2',
    'ГЕНЕРАЛ',
    'Three',
  ])
})

test('two complete teams keep their own headings and fit beside the charts', () => {
  const solo = { ...entry, generals: [] }
  const countries = [entry, entry, { ...solo, player: 'Sample_Player_Longname' }, ...Array(5).fill(solo)]
  const [first, second] = rosterPages(
    [
      { ...page, title: 'Север', countries },
      { start: page.end, end: 9, title: 'Юг', countries: countries.slice().reverse() },
    ],
    9,
    [],
  )
  expect([first.title, second.title]).toEqual(['Север', 'Юг'])
  expect(first.groups).toHaveLength(8)
  expect(first.groups[2].names.join('')).toBe(countries[2].player)
  expect(first.groups[2].names).toHaveLength(2)
  expect(second.groups[5].names).toEqual(first.groups[2].names)
  expect(first.groups[3].y - first.groups[2].y).toBeGreaterThan(first.groups[4].y - first.groups[3].y)
  expect(first.box.h).toBe(second.box.h)
  for (const title of [' ', 'Two\nlines'])
    expect(() => rosterPages([{ ...page, title }], 9, [])).toThrow(/title/)
  const full = Array(12).fill(solo)
  expect(rosterPages([{ ...page, countries: full }], 9, [])).toHaveLength(1)
  expect(() => rosterPages([{ ...page, title: 'Север', countries: full }], 9, [])).toThrow(/Split/)
})

test('a long player handle wraps before the coops without losing its separator', () => {
  const player = 'Player_Second_Surname'
  const [credits] = rosterPages([{ ...page, title: 'Команда', countries: [{ ...entry, player }] }], 9, [])
  const lines: [string, number][] = []
  const ctx = new Proxy(
    { globalAlpha: 1 },
    {
      get: (target, key) =>
        key === 'fillText'
          ? (s: string, _x: number, y: number) => lines.push([s, y])
          : (Reflect.get(target, key) ?? (() => {})),
    },
  ) as unknown as CanvasRenderingContext2D
  drawRoster(ctx, credits, 2, () => undefined)
  expect(lines.map(([text]) => text)).toEqual([
    'Команда',
    'Страна',
    'Player_Second_',
    'Surname',
    'ГЕНЕРАЛЫ',
    'One',
    'Two',
  ])
  const y = lines.map(([, top]) => top)
  expect(y[3] - y[2]).toBe(y[6] - y[5])
  expect(y[4] - y[3]).toBeGreaterThan(y[3] - y[2])
  expect(y[6]).toBeLessThan(credits.box.h)
})
