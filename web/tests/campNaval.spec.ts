import { expect, test } from '@playwright/test'
import { Finale } from '../movie/finale'
import type { Side, Totals } from '../movie/finaleData'
import type { NavalData, NavalMetric } from '../movie/navalData'
import { campNavalSheets, navalSection } from '../movie/navalPage'
import type { Plan } from '../movie/scene'
import type { Replay } from '../src/data'

function metric(fields: Partial<NavalMetric> = {}): NavalMetric {
  return {
    value: null,
    estimated: false,
    lower: false,
    classes: {},
    countries: {},
    byCountry: {},
    annual: {},
    ...fields,
  }
}

function fleet(): NavalData[Side] {
  return {
    output: metric(),
    owned: metric(),
    lost: metric(),
    convoyOwned: metric(),
    convoyLost: metric(),
    repairs: metric(),
    refits: metric(),
  }
}

function renderer(n: number) {
  const sides = Array.from({ length: n }, (_, i): Side => `F:M${i + 1}`)
  const naval: NavalData = Object.fromEntries(sides.map((s) => [s, fleet()]))
  const legend = Object.fromEntries(sides.map((s) => [s, `Лагерь ${s}`]))
  const empty: Totals['sides'][string] = {
    flags: {},
    output: {},
    inflicted: {},
    lost: {},
    equipment: {},
    production: {},
    producers: {},
    casualties: {},
    aircraft: null,
    airGaps: [],
    deliveries: [],
    battles: [],
  }
  const frames = [1939, 1940].map((year) => ({ date: `${year}-01-01 00:00`, hours: (year + 5000) * 8760 }))
  const movie = new Finale(
    {} as CanvasRenderingContext2D,
    { meta: { frames } } as Replay,
    {
      scene: { from: 1, to: 2, legend },
      finale: [
        ...sides.map((side) => ({ side, title: side })),
        { compare: 'camps', title: 'Лагеря' },
        { compare: 'naval', title: 'Флот' },
      ],
    } as Plan,
    { naval, sides: Object.fromEntries(sides.map((s) => [s, empty])), years: [1939], ends: [2], partial: [] },
    new Map(),
    undefined,
    (side) => `#${(16 * (sides.indexOf(side) + 1)).toString(16)}8899`,
  )
  const labels: { text: string; x: number; y: number; size: number; left: number; right: number }[] = []
  const bars: { x: number; y: number; width: number; height: number; color: string }[] = []
  const flags: [string, Side][] = []
  movie.label = (text, x, y, size, _weight, align, _color, max = 0) => {
    const left = align === 'right' ? x - max : x
    labels.push({ text, x, y, size, left, right: left + max })
  }
  movie.bar = (x, y, width, height, color) => bars.push({ x, y: y + height / 2, width, height, color })
  movie.glyph = movie.line = movie.comparisonTitle = () => {}
  movie.country = (tag, side) => flags.push([tag, side])
  movie.layer = (alpha, _x, _y, draw) => {
    if (alpha > 0) draw()
  }
  const row = (name: string) => {
    const y = labels.find((l) => l.text === name)!.y
    return {
      text: labels
        .filter((l) => l.y === y)
        .map((l) => l.text)
        .slice(1),
      bars: bars.filter((b) => b.y === y && sides.some((side) => movie.accent[side] === b.color)),
    }
  }
  function chapter(index: number) {
    movie.chapter(index)
    return movie.sheets(() => {
      throw Error('Unexpected front')
    })
  }
  return { movie, sides, naval, labels, bars, flags, row, chapter }
}

test('four camps share one naval sheet, with IC-ranked classes, separate convoys and compact empty camps', async () => {
  const { movie, sides, naval, labels, bars, row, chapter } = renderer(4)
  const [a, b, c, d] = sides.map((s) => naval[s])
  a.output = metric({
    value: 500,
    units: 31,
    classes: { convoy: 100, carrier: 400 },
    classUnits: { convoy: { units: 30 }, carrier: { units: 1 } },
  })
  a.owned = metric({
    value: 100,
    units: 6,
    classes: { destroyer: 100 },
    classUnits: { destroyer: { units: 6 } },
  })
  a.convoyOwned = metric({ value: 50, units: 14 })
  b.output = metric({
    value: 200,
    units: 3,
    classes: { carrier: 200 },
    classUnits: { carrier: { units: 3 } },
  })
  b.lost = metric({ value: null, units: 9, unpriced: 9, classUnits: { submarine: { units: 9 } } })
  b.convoyLost = metric({ value: 20, units: 8 })
  c.output = metric({ value: 50, unitsLower: true, classes: { carrier: 50 } })
  d.owned = metric({ value: 0, units: 0, classUnits: {} })
  movie.names[sides[3]] = 'Очень длинное название четвёртого лагеря'
  const sheets = chapter(sides.length + 1)
  expect(sheets.map((s) => s.key)).toEqual(['naval'])
  const sheet = sheets[0]
  await sheet.draw()
  expect(row('Итоги').text).toEqual(sides.map((s) => movie.names[s]))
  expect(labels.filter((l) => l.text === movie.names[sides[3]])).toHaveLength(1)
  expect(row('Корабли к концу партии').text).toEqual(['6 шт.', '—', '—', '0 шт.'])
  expect(row('Потери кораблей').text).toEqual(['—', '9 шт.', '—', '—'])
  expect(row('Конвои к концу партии').text[0]).toBe('14 шт.')
  expect(row('Потери конвоев').text[1]).toBe('8 шт.')
  expect(row('На конвои').text[0]).toBe('20%')
  expect(row('Авианосцы').text).toEqual(['1 шт.', '3 шт.', '—'])
  expect(row('Конвои').text).toEqual(['30 шт.', '0 шт.', '—'])
  expect(row('Эсминцы').text).toEqual(['6 шт.'])
  expect(row('Подводные лодки')).toEqual({ text: ['9 шт.'], bars: [] })
  expect(row('Авианосцы').bars.map((b) => b.color)).toEqual(sides.slice(0, 3).map((s) => movie.accent[s]))
  const widths = row('Авианосцы').bars.map((b) => b.width)
  expect(widths[0]).toBeCloseTo(widths[1] * 2)
  expect(widths[0]).toBeCloseTo(row('Конвои').bars[0].width * 4)
  expect(labels.findIndex((l) => l.text === 'Авианосцы')).toBeLessThan(
    labels.findIndex((l) => l.text === 'Конвои'),
  )
  for (const l of labels) {
    expect(l.left >= 0 && l.right <= sheet.width && l.y + l.size / 2 <= sheet.height).toBe(true)
    expect(labels.some((p) => p !== l && p.y === l.y && l.left < p.right && p.left < l.right)).toBe(false)
    expect(bars.some((p) => p.y === l.y && l.left < p.x + p.width && p.x < l.right)).toBe(false)
  }
})

test('continuations retain the selected order and a single scale across pages', async () => {
  const { movie, sides, naval, labels, bars, row } = renderer(11)
  const selection = sides.slice(1).reverse()
  for (const [i, s] of selection.entries()) {
    const value = 40 * (i + 1)
    naval[s].output = metric({
      value,
      units: 1,
      classes: { cruiser: value },
      classUnits: { cruiser: { units: 1 } },
    })
    naval[s].repairs = metric({ value })
  }
  const sheets = campNavalSheets(movie, selection, 'Флот')
  expect(sheets.map((s) => s.key)).toEqual(['naval', 'naval-2', 'naval-3'])
  const names: string[] = [],
    widths: number[] = []
  for (const sheet of sheets) {
    labels.length = bars.length = 0
    await sheet.draw()
    names.push(...row('Итоги').text)
    expect(row('Ремонт').text[0]).toBe('50%')
    widths.push(...row('Крейсеры').bars.map((b) => b.width))
  }
  expect(names).toEqual(selection.map((s) => movie.names[s]))
  expect(widths).toHaveLength(10)
  for (const [i, w] of widths.entries()) expect(w).toBeCloseTo(widths[0] * (i + 1))
})

test('a single camp report draws its shipyards from the selected multi-camp ledger', async () => {
  const { naval, labels, flags, chapter } = renderer(3)
  naval['F:M1'].owned = metric({ value: 5, units: 2, countries: { AAA: 5 } })
  naval['F:M3'].owned = metric({
    value: 15,
    units: 17,
    countries: { ZZZ: 15 },
    countryUnits: { ZZZ: { units: 17 } },
  })
  const [sheet] = chapter(2)
  expect(sheet.key).toBe('camp-m3')
  await sheet.draw()
  expect(flags).toEqual([['ZZZ', 'F:M3']])
  expect(labels.filter((l) => l.text === '17')).toHaveLength(2)
})

test('a full class list stays inside the sheet and empty fleets need only the totals', async () => {
  const { movie, sides, naval, labels, row } = renderer(4)
  const keys = [
    'carrier',
    'battleship',
    'battle_cruiser',
    'heavy_cruiser',
    'light_cruiser',
    'cruiser',
    'destroyer',
    'submarine',
    'other',
  ]
  for (const side of sides) {
    for (const k of ['output', 'owned', 'lost'] as const) {
      const kinds = k === 'output' ? [...keys, 'convoy'] : keys
      naval[side][k] = metric({
        units: kinds.length,
        value: kinds.length * 300,
        unitsEstimated: true,
        classes: Object.fromEntries(kinds.map((key) => [key, 300])),
        classUnits: Object.fromEntries(kinds.map((key) => [key, { units: 1 }])),
      })
    }
  }
  const [full] = campNavalSheets(movie, sides, 'Флот')
  await full.draw()
  expect(full.height).toBeGreaterThan(full.width)
  expect(labels.filter((l) => l.text === '1 шт.')).toHaveLength((keys.length * 3 + 1) * 4)
  expect(Math.max(...labels.map((l) => l.y + l.size / 2))).toBeLessThan(full.height)
  labels.length = 0
  for (const side of sides) naval[side] = fleet()
  naval[sides[0]].lost = metric({ units: 0, value: 0, classUnits: {} })
  const [empty] = campNavalSheets(movie, sides, 'Флот')
  await empty.draw()
  expect(empty.height).toBeLessThan(full.height / 3)
  expect(row('Потери кораблей').text).toEqual(['0 шт.', '—', '—', '—'])
  expect(labels.filter((l) => l.text.startsWith('Лагерь '))).toHaveLength(4)
})

test('the paired movie and settled panel keep their existing ship counts and IC shares', () => {
  const { movie, naval, labels, bars } = renderer(2)
  for (const key of ['F:A', 'F:B'] as const) {
    const side = key === 'F:A' ? 'F:M1' : 'F:M2'
    movie.accent[key] = movie.accent[side]
    naval[key] = naval[side]
    naval[key].output = metric({
      value: 500,
      units: 16,
      classes: { convoy: 100, battleship: 400 },
      classUnits: { convoy: { units: 15 }, battleship: { units: 1 } },
    })
  }
  const chapter = navalSection(movie)
  expect(chapter.panels).toHaveLength(3)
  chapter.panels![0]()
  const frame = labels.splice(0),
    geometry = bars.splice(0)
  expect(frame.map((l) => l.text)).toEqual(expect.arrayContaining(['1', '15', '80%', '20%']))
  chapter.draw(6)
  expect(labels).toEqual(frame)
  expect(bars).toEqual(geometry)
})

test('alliance film uses the same three columns on the summary, production, fleet and loss screens', () => {
  const { movie, sides, naval, labels } = renderer(3)
  for (const [i, side] of sides.entries())
    for (const key of ['output', 'owned', 'lost'] as const)
      naval[side][key] = metric({
        value: 400 + i,
        units: 21 + i,
        classes: { carrier: 400 + i },
        classUnits: { carrier: { units: 21 + i } },
      })
  movie.headingText = () => {}
  const section = navalSection(movie, sides)
  expect(section.seconds).toBe(40)
  for (const time of [7, 17, 27, 37]) {
    labels.length = 0
    section.draw(time)
    const values = labels.map((l) => l.text)
    for (const [i, side] of sides.entries()) {
      expect(values).toContain(movie.names[side])
      expect(values).toContain(String(21 + i))
    }
    expect(labels.filter(({ x, y }) => x < 0 || x > 1920 || y < 0 || y > 1080)).toEqual([])
  }
})
