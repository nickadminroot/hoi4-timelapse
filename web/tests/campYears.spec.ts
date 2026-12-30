import { expect, test } from '@playwright/test'
import { campYearSheets } from '../movie/campYears'
import { outputYears, type Side, type Totals } from '../movie/finaleData'
import type { NavalMetric } from '../movie/navalData'
import { tr, type PageArt } from '../movie/pageArt'
import type { Scene } from '../movie/scene'
import { msg } from '../src/i18n'

const units = tr('шт.', 'units')
const scene: Scene = { from: 2, to: 4, seconds: 20, view: [0, 0, 1], title: 'Annual', legend: {} }
const frames = ['1938-01-01', '1940-03-03', '1940-12-30', '1941-08-01', '1942-05-02'].map((d) => ({
  date: d + ' 00:00',
}))
const record = (value: number | null, units: number | null) => ({
  1940: { value, units, lower: false, unitsLower: false },
})
function report(n: number): Totals['sides'][string] {
  return {
    flags: {},
    output: {},
    inflicted: {},
    lost: {},
    equipment: {},
    producers: {},
    casualties: { [`TAG${n}`]: { 1940: n * 10 } },
    production: { tanks: { 1940: n * 100 } },
    productionTypes: { tanks: { light: { 1940: n * 100 } } },
    units: {
      production: { tanks: { 1940: 10 - n } },
      productionTypes: { tanks: { light: { 1940: 10 - n } } },
      equipment: {},
      output: {},
      detail: { production: {}, equipment: {}, output: {} },
    },
    aircraft: {},
    aircraftIC: {},
    airGaps: [],
    groundLosses: { tanks: record(n * 50, 1), general: record(0, 0) },
    groundLossTypes: { tanks: { light: record(n * 50, 1) }, general: {} },
  }
}
function fleet(key: string, value: number, units: number): NavalMetric {
  const row = {
    value,
    units,
    lower: false,
    estimated: false,
    classes: { [key]: value },
    classUnits: { [key]: { units } },
    countries: {},
  }
  return { ...row, byCountry: {}, annual: { 1940: row } }
}

// Capture the same settled drawing commands used for PNGs, without a movie,
// actual saves, installed flags or a browser-specific font measurement.
function fixture(count: number) {
  const sides = Array.from({ length: count }, (_, i): Side => `F:M${i + 7}`)
  const stats: Totals = {
    years: [1940, 1941],
    partial: [1940, 1941],
    ends: [3, 4],
    sides: Object.fromEntries(sides.map((s, i) => [s, report(i + 1)])),
  }
  const names = Object.fromEntries(sides.map((s) => [s, `Camp ${s}`]))
  const accent = Object.fromEntries(sides.map((s, i) => [s, `#34567${i}`]))
  const labels: string[] = [],
    glyphs: string[] = [],
    marks: string[] = [],
    rules: number[] = [],
    flags: string[] = []
  const bars: { x: number; y: number; w: number; h: number; color: string }[] = []
  const icons: { x: number; y: number }[] = [],
    numbers: { x: number; y: number; text: string }[] = []
  const a = {
    c: { measureText: (text: string) => ({ width: text.length * 10 }) },
    stats,
    names,
    accent,
    repo: { meta: { frames } },
    headingText() {},
    small() {},
    line(_x: number, _y: number, _x2: number, _y2: number, color: string, width: number) {
      if (color === '#203642') rules.push(width)
    },
    flag(tag: string, side: Side) {
      return `${tag}/${side}`
    },
    flagMark(image: string) {
      flags.push(image)
    },
    glyph(key: string, x: number, y: number, _size: number, _color: string, lost?: boolean) {
      if (lost) marks.push(key)
      if (y > 300) icons.push({ x, y })
      glyphs.push(key)
    },
    label(text: string, x: number, y: number) {
      if (!Number.isFinite(x + y)) throw Error(`Invalid position for ${text}`)
      if (y > 300) numbers.push({ x, y, text })
      labels.push(text)
    },
    bar(x: number, y: number, w: number, h: number, color: string) {
      if (!Number.isFinite(x + y + w + h)) throw Error('Invalid bar geometry')
      if (w > 64 && !['#22354008', '#9c32220b'].includes(color)) bars.push({ x, y, w, h, color })
    },
  } as unknown as PageArt
  function sheets() {
    return campYearSheets(a, sides, scene.title, scene)
  }
  async function draw(key: string) {
    rules.length = marks.length = labels.length = glyphs.length = flags.length = bars.length = 0
    icons.length = numbers.length = 0
    const sheet = sheets().find((s) => s.key === key)!
    await sheet.draw()
    if (key !== 'casualties') {
      expect(labels.filter((s) => s.includes(units))).toHaveLength(1)
      expect(labels.some((s) => /\d\s*(шт\.|units|IC)/.test(s))).toBe(false)
    }
    expect(bars.every(({ x, y, h }) => x > 0 && x < sheet.width && y + h > 0 && y + h < sheet.height)).toBe(
      true,
    )
  }
  return {
    stats,
    sides,
    names,
    accent,
    sheets,
    draw,
    labels,
    glyphs,
    icons,
    numbers,
    bars,
    flags,
    marks,
    rules,
  }
}

test('six annual sheets preserve the selected scene, camp order, IC geometry and unit labels', async () => {
  const f = fixture(4)
  f.sides.reverse()
  expect(f.sheets().map((s) => s.key)).toEqual([
    'production',
    'aircraft-production',
    'tank-production',
    'equipment-production',
    'naval-production',
    'casualties',
  ])
  expect(f.sheets()[0].title).toBe(msg.movieProduction)
  await f.draw('tank-production')
  expect(f.labels.filter((s) => s.startsWith('Camp '))).toEqual(f.sides.map((s) => f.names[s]))
  for (const tick of outputYears(f.stats, frames[1].date, frames[3].date))
    expect(f.labels.filter((s) => s === tick)).toHaveLength(2)
  const [fourth, loss, balance, third] = f.bars
  expect(f.bars).toHaveLength(12)
  expect(fourth.color).toBe(f.accent[f.sides[0]])
  expect(fourth.x).toBeLessThan(third.x)
  expect(fourth.h / third.h).toBeCloseTo(4 / 3)
  expect(fourth.h).toBeLessThan(0)
  expect(fourth.h / loss.h).toBeCloseTo(-2)
  expect(balance.h).toBeCloseTo(-loss.h)
  expect(f.labels).toEqual(expect.arrayContaining(['6', '+5', '0', '—']))
  expect(f.glyphs).toContain('light')
  expect(f.marks).toEqual(Array(4).fill('light'))
  expect(f.rules).toEqual([6])
  expect(loss.y - fourth.y).toBe(12)
  await f.draw('production')
  expect(f.labels).toEqual(expect.arrayContaining(['IC', '400', '200', '+200', '6', '+5']))
  expect(f.glyphs).toContain('tanks')
})

test('IC-only aid keeps the sender’s tank icon and count in both receipts and balance', async () => {
  const f = fixture(4)
  const [from, to] = f.sides
  f.stats.lendLease = {
    flows: [
      {
        from,
        to,
        frame: 3,
        year: 1940,
        source: 'diplomacy',
        group: 'unknown',
        type: 'unknown',
        units: null,
        ic: 17,
      },
    ],
    losses: [],
    significant: false,
  }
  await f
    .sheets()
    .find((s) => s.key === 'production')!
    .draw()
  const sender = f.bars[0]
  const x = sender.x + sender.w / 2
  const labels = f.numbers.filter((label) => label.x === x)
  expect(labels.map((n) => n.text)).toEqual(expect.arrayContaining(['83', '9', '+33', '+8', '−17 IC']))
  for (const count of ['9', '+8']) {
    const y = labels.find((label) => label.text === count)!.y
    expect(f.icons.some((icon) => icon.x === x && y > icon.y + 17 && y < icon.y + 30)).toBe(true)
  }
  expect(f.glyphs).toContain('unknown')
  expect(f.labels).toContain('+17 IC')
})

test('seven years and three camps keep icons above figures, including small callouts', async () => {
  const f = fixture(3)
  f.stats.years = [1936, 1937, 1938, 1939, 1940, 1941, 1942]
  f.stats.ends = f.stats.years.map(() => 3)
  f.stats.partial = []
  const side = f.stats.sides[f.sides[2]]
  side.production.tanks[1940] = 30000
  side.productionTypes!.tanks = { light: { 1940: 29997 }, heavy: { 1940: 1 }, flame: { 1940: 2 } }
  side.units!.productionTypes!.tanks = { light: { 1940: 4 }, heavy: { 1940: 1 }, flame: { 1940: 2 } }
  for (const sheet of f.sheets()) expect(sheet.width).toBeLessThan(2800)
  await f.draw('tank-production')
  expect(f.bars.length).toBeGreaterThan(9)
  expect(f.bars.every(({ w }) => w <= 105)).toBe(true)
  expect(f.icons).toHaveLength(f.bars.length)
  for (const icon of f.icons) {
    expect(f.numbers.some(({ x, y }) => x === icon.x && y > icon.y + 17 && y < icon.y + 30)).toBe(true)
  }
})

test('continuations use one scale, preserve small components and show every camp once', async () => {
  const f = fixture(9)
  f.stats.sides[f.sides[8]] = report(1)
  f.stats.sides[f.sides[8]].production.tanks[1940] = 100000
  f.stats.sides[f.sides[8]].productionTypes!.tanks.light[1940] = 100000
  const sheets = f.sheets()
  expect(sheets).toHaveLength(18)
  expect(new Set(sheets.map((s) => s.key)).size).toBe(18)
  const labels: string[] = [],
    heights: number[] = []
  for (const key of ['tank-production', 'tank-production-2', 'tank-production-3']) {
    await f.draw(key)
    labels.push(...f.labels.filter((s) => s.startsWith('Camp ')))
    heights.push(f.bars[0].h)
    expect(f.glyphs.filter((g) => g === 'light')).toHaveLength(1 + f.bars.length)
  }
  expect(labels).toEqual(Object.values(f.names))
  expect(heights[1] / heights[0]).toBeCloseTo(5)
  expect(heights[2] / heights[0]).toBeCloseTo(1000)
})

test('naval balance separates IC gains and deficits, with signed counts and no final stocks', async () => {
  const f = fixture(1)
  const stock = fleet('carrier', 9000, 99)
  f.stats.naval = {
    [f.sides[0]]: {
      output: fleet('submarine', 120, 1),
      lost: fleet('submarine', 45, 2),
      convoyLost: fleet('convoy', 30, 3),
      owned: stock,
      convoyOwned: stock,
      refits: stock,
      repairs: stock,
    },
  }
  await f.draw('naval-production')
  expect(f.glyphs).toEqual(expect.arrayContaining(['submarine', 'convoy']))
  expect(f.glyphs).not.toContain('capitalShip')
  expect(f.labels).toEqual(expect.arrayContaining(['1', '5', '−4', '−1', '−3', tr('морской IC', 'naval IC')]))
  expect(f.bars).toHaveLength(5)
  expect(f.bars[3].h / f.bars[0].h).toBeCloseTo(75 / 120)
  expect(f.bars[4].h / f.bars[0].h).toBeCloseTo(-30 / 120)
})

test('casualties use country flags and distinguish a recorded zero from an uncovered year', async () => {
  const f = fixture(4)
  f.stats.sides[f.sides[0]].casualties = {}
  f.stats.ends[1] = null
  await f.draw('casualties')
  expect(f.marks).toEqual([])
  expect(f.rules).toEqual([])
  expect(f.flags).toEqual(['TAG2/F:M8', 'TAG3/F:M9', 'TAG4/F:M10'])
  expect(f.labels).toContain(tr('чел.', 'people'))
  expect(f.labels.filter((s) => s === '0')).toHaveLength(2) // axis and one observed zero
  expect(f.labels.filter((s) => s === '—')).toHaveLength(5)
  expect(f.labels.some((s) => s.includes(units))).toBe(false)
  expect(f.bars.map((b) => b.color)).toEqual(f.sides.slice(1).map((s) => f.accent[s]))
})

test('aircraft roles and mod equipment keep their own counts, unknown prices leave a gap', async () => {
  const f = fixture(4)
  const last = f.stats.sides[f.sides[3]]
  last.production.air = { 1940: 90 }
  last.productionTypes!.air = { heavy_fighter: { 1940: 90 } }
  last.units!.production.air = { 1940: 3 }
  last.units!.productionTypes!.air = { heavy_fighter: { 1940: 3 } }
  last.aircraft = { fighter: { 1940: 2 } }
  last.aircraftIC = { fighter: { 1940: 60 } }
  last.airLossTypes = { heavy_fighter: record(60, 2) }
  const first = f.stats.sides[f.sides[0]]
  first.aircraft = { fighter: { 1940: 23 } }
  first.aircraftICGaps = [1940]
  await f.draw('aircraft-production')
  expect(f.glyphs).toContain('heavy_fighter')
  expect(f.marks).toEqual(['heavy_fighter'])
  expect(f.glyphs).not.toContain('fighter')
  expect(f.labels).toContain('+1')
  expect(f.bars).toHaveLength(3)
  expect(f.bars[0].color).toBe(f.accent[f.sides[3]])
  expect(f.bars[0].h / f.bars[1].h).toBeCloseTo(-1.5)

  last.production.general = { 1940: 240 }
  last.productionTypes!.general = { mod_type: { 1940: 240 } }
  last.units!.production.general = { 1940: 73 }
  last.units!.productionTypes!.general = { mod_type: { 1940: 73 } }
  await f.draw('equipment-production')
  expect(f.glyphs).toContain('other')
  expect(f.labels).toEqual(expect.arrayContaining(['73', '+73']))
  expect(f.bars).toHaveLength(2)
})
