import { expect, test } from '@playwright/test'
import { Finale } from '../movie/finale'
import type { Side, Totals } from '../movie/finaleData'
import type { NavalData, NavalMetric } from '../movie/navalData'
import { navalPair } from '../movie/navalPage'
import type { NavalSides, Plan } from '../movie/scene'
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

function renderer(n: number, navalSides?: NavalSides) {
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
    new Proxy({}, { get: () => () => ({ addColorStop() {} }) }) as CanvasRenderingContext2D,
    { meta: { frames, factions: {} } } as Replay,
    {
      scene: { from: 1, to: 2, legend },
      finale: [
        ...sides.map((side) => ({ side, title: side })),
        { compare: 'camps', title: 'Лагеря' },
        { compare: 'naval', title: 'Флот', navalSides },
      ],
    } as Plan,
    { naval, sides: Object.fromEntries(sides.map((s) => [s, empty])), years: [1939], ends: [2], partial: [] },
    new Map(),
    undefined,
    (side) => `#${(16 * (sides.indexOf(side) + 1)).toString(16)}8899`,
  )
  const labels: { text: string; x: number; y: number; size: number; left: number; right: number }[] = []
  const bars: { x: number; y: number; width: number; height: number; color: string }[] = []
  movie.label = (text, x, y, size, _weight, align, _color, max = 0) => {
    const left = align === 'right' ? x - max : x
    labels.push({ text, x, y, size, left, right: left + max })
  }
  movie.bar = (x, y, width, height, color) => bars.push({ x, y: y + height / 2, width, height, color })
  movie.glyph = movie.line = movie.comparisonTitle = () => {}
  movie.layer = (alpha, _x, _y, draw) => {
    if (alpha > 0) draw()
  }
  function chapter(index: number) {
    movie.chapter(index)
    return movie.sheets(() => {
      throw Error('Unexpected front')
    })
  }
  return { movie, sides, naval, labels, bars, chapter }
}

test('the film and quick export share one facing pair and exclude the Comintern from this comparison', async () => {
  const { movie, sides, naval, labels, bars, chapter } = renderer(4)
  const [a, b, c, d] = sides
  movie.names[c] = 'Коминтерн'
  for (const [i, side] of sides.entries()) {
    const value = [100, 200, 900, 20][i]
    naval[side].owned = metric({ value, units: 6, classUnits: { destroyer: { units: 6 } } })
    naval[side].convoyStart = 21
    naval[side].convoyOwned = metric({ value: 400, units: 981 })
    naval[side].convoyLost = metric({ value: 50, units: 15 })
    naval[side].output = metric({ classUnits: { destroyer: { units: 4 }, convoy: { units: 975 } } })
    naval[side].lost = metric({ value: 30, units: 3, classUnits: { destroyer: { units: 3 } } })
    naval[side].fleet = {
      matched: true,
      classes: { destroyer: { start: 5, extra: 0, sunk: 3, liveIC: value, lostIC: 30 } },
      arrivals: {},
    }
  }
  expect(navalPair(movie, sides)).toEqual([a, b])
  expect(navalPair(movie, sides, [d, b])).toEqual([d, b])
  expect(() => navalPair(movie, sides, [a, a])).toThrow(/navalSides/)
  expect(() => navalPair(movie, sides, [a, 'F:ABSENT'])).toThrow(/navalSides/)
  const sheets = chapter(5)
  expect(movie.duration).toBe(18)
  expect(sheets).toHaveLength(1)
  expect(sheets[0]).toMatchObject({
    key: 'naval',
    width: 1920,
    height: 1080,
    camps: [movie.names[a], movie.names[b]],
  })
  const old = globalThis.Path2D
  Reflect.set(globalThis, 'Path2D', class {})
  try {
    await sheets[0].draw()
    const all = labels.splice(0).map((l) => l.text)
    expect(all).toEqual(
      expect.arrayContaining(['Эсминцы', movie.names[a], movie.names[b], '5', '4', '9', '3']),
    )
    expect(all).toEqual(expect.arrayContaining(['Конвои', '975', '996']))
    expect(all).not.toContain('Коминтерн')
    expect(all).not.toContain(movie.names[d])
    const lengths = [a, b].map((side) =>
      Math.abs(bars.find((item) => item.color === movie.accent[side] && item.height === 28)!.width),
    )
    expect(lengths[1]).toBeCloseTo(lengths[0] * 2)
    expect(lengths[0]).toBeCloseTo((245 * 100) / (400 + 50))
    const halves = bars.filter((bar) => bar.height === 31 && bar.y > 798)
    expect(halves.map((bar) => bar.color)).toEqual([movie.accent[a], movie.accent[b]])
    // Both fleets include 450 IC of convoys. The unselected fleets do not affect the scale.
    expect(halves[0].width / halves[1].width).toBeCloseTo((100 + 30 + 450) / (200 + 30 + 450))
    expect(halves[1].x).toBeCloseTo(halves[0].x + halves[0].width)
    expect(all.filter((s) => s === '80 IC')).toHaveLength(2)
    expect(all.indexOf('Конвои')).toBeGreaterThan(all.indexOf('Эсминцы'))
    movie.draw(0.9)
    const legend = 'Длина полосы — оценка стоимости в морском IC'
    expect(all).toContain(legend)
    expect(labels.map((l) => l.text)).toEqual(
      all.map((label) => (label === legend ? 'Длина полосы — стоимость в морском IC' : label)),
    )
  } finally {
    if (old) globalThis.Path2D = old
    else Reflect.deleteProperty(globalThis, 'Path2D')
  }
})

test('per-camp pages keep just annual output and equipment mix even with a naval ledger', () => {
  const { movie, chapter } = renderer(3)
  for (const index of [0, 1, 2]) {
    const sheets = chapter(index)
    expect(movie.duration).toBe(16)
    expect(sheets).toHaveLength(1)
    expect(sheets[0].width * sheets[0].height).toBe(1920 * 1080 * 2)
  }
})

test('a directed fleet comparison has one left fleet and two independent right rows on one IC scale', async () => {
  const selected: NavalSides = ['F:M2', 'F:M1', 'F:M4']
  const { movie, sides, naval, labels, bars, chapter } = renderer(4, selected)
  const [a, b, c, d] = sides
  for (const [i, side] of sides.entries()) {
    const value = [100, 200, 900, 40][i]
    const units = [12, 25, 85, 5][i]
    naval[side].owned = metric({
      value,
      units,
      classes: { destroyer: value },
      classUnits: { destroyer: { units } },
    })
    naval[side].convoyStart = 21
    naval[side].convoyOwned = metric({ value: 400, units: 981 })
    naval[side].convoyLost = metric({ value: 50, units: 15 })
    naval[side].output = metric({ classUnits: { destroyer: { units: 4 }, convoy: { units: 975 } } })
    naval[side].lost = metric({
      value: 20,
      units: 2,
      classes: { destroyer: 20 },
      classUnits: { destroyer: { units: 2 } },
    })
    naval[side].fleet = {
      matched: false,
      classes: { destroyer: { start: units - 2 + (side === d ? 1 : 0), extra: 0 } },
      arrivals: {},
    }
  }
  expect(() => navalPair(movie, sides, [a, b, b])).toThrow(/navalSides/)
  expect(() => navalPair(movie, sides, [a, b, 'F:ABSENT'])).toThrow(/navalSides/)
  const sheets = chapter(5)
  expect(sheets).toHaveLength(1)
  expect(sheets[0].camps).toEqual(selected.map((s) => movie.names[s]))
  const old = globalThis.Path2D
  Reflect.set(globalThis, 'Path2D', class {})
  try {
    await sheets[0].draw()
    const all = labels.map((label) => label.text)
    expect(all).toEqual(expect.arrayContaining(['1\u202f006', '993', '986', 'Разница −1']))
    expect(all).not.toContain(movie.names[c])
    expect(all).toEqual(expect.arrayContaining(['Конвои', '975', '996']))
    const [left, upper, lower] = selected.map((side) =>
      bars.find((bar) => bar.color === movie.accent[side] && bar.height === (side === b ? 28 : 19))!,
    )
    expect(upper.x).toBe(lower.x)
    expect(upper.y).toBeLessThan(left.y)
    expect(lower.y).toBeGreaterThan(left.y)
    expect(upper.width).toBeCloseTo(-left.width / 2)
    expect(lower.width).toBeCloseTo(-left.width / 5)
    const scale = bars.filter((bar) => bar.height === 31 && bar.y > 798)
    const losses = bars.filter((bar) => bar.height === 27 && bar.y > 798)
    expect(scale.map((bar) => bar.color)).toEqual(selected.map((side) => movie.accent[side]))
    const costs = [670, 570, 510]
    const perIC = (1920 - 2 * scale[0].x) / (670 + 570 + 510)
    for (const [i, part] of scale.entries()) {
      expect(part.width).toBeCloseTo(costs[i] * perIC)
      if (i) expect(part.x).toBeCloseTo(scale[i - 1].x + scale[i - 1].width)
      expect(losses[i].width).toBeCloseTo((20 + 50) * perIC)
      expect(losses[i].x).toBeCloseTo(i ? part.x + part.width - losses[i].width : part.x)
    }
    expect(all).not.toContain('70 IC') // too narrow for a label
    labels.length = 0
    bars.length = 0
    movie.draw(0.9)
    expect(bars.filter((b) => b.height === 31 && b.y > 798)).toEqual(scale)
    expect(labels.map((l) => l.text)).toEqual(
      expect.arrayContaining(['1\u202f006', '993', '986', 'Разница −1']),
    )
  } finally {
    if (old) globalThis.Path2D = old
    else Reflect.deleteProperty(globalThis, 'Path2D')
  }
  // This selection belongs to the navy page only.
  expect(chapter(4)[0].camps).toEqual(sides.map((s) => movie.names[s]))
})

test('fleet classes have a fixed order with submarines and convoys last regardless of cost', async () => {
  const { movie, sides, naval, labels, chapter } = renderer(2)
  const classes = {
    carrier: 1,
    battleship: 2,
    heavy_cruiser: 3,
    light_cruiser: 4,
    destroyer: 5,
    submarine: 2000,
    battle_cruiser: 6,
  }
  naval[sides[0]].owned = metric({ classes })
  naval[sides[0]].convoyOwned = metric({ value: 5000, units: 50 })
  const pages = chapter(3)
  const order = [
    'Эсминцы',
    'Лёгкие крейсеры',
    'Тяжёлые крейсеры',
    'Линейные крейсеры',
    'Линкоры',
    'Авианосцы',
    'Подводные лодки',
    'Конвои',
  ]
  const old = globalThis.Path2D
  Reflect.set(globalThis, 'Path2D', class {})
  try {
    for (const draw of [() => movie.draw(0.9), () => pages[0].draw()]) {
      labels.length = 0
      await draw()
      expect(labels.map((item) => item.text).filter((label) => order.includes(label))).toEqual(order)
    }
  } finally {
    if (old) globalThis.Path2D = old
    else Reflect.deleteProperty(globalThis, 'Path2D')
  }
})
