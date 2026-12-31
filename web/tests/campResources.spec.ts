import { expect, test } from '@playwright/test'
import { dateLabel } from '../src/data'
import type { EconomyData } from '../movie/economyData'
import type { Side } from '../movie/finaleData'
import { campIndustrySheets, industrySection } from '../movie/industryPage'
import type { PageArt } from '../movie/pageArt'
import { campResourceSheets, resourceCharts } from '../movie/resourcePage'

const codes: Side[] = ['F:M12', 'F:M3', 'F:M8', 'F:M1']
const dates = ['1939-12-31 00:00', '1940-01-01 00:00', '1940-02-03 00:00', '1940-03-04 00:00']
const original = globalThis.Path2D
test.beforeEach(() => {
  Reflect.set(
    globalThis,
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      rect() {}
    },
  )
})
test.afterEach(() => {
  if (original) globalThis.Path2D = original
  else Reflect.deleteProperty(globalThis, 'Path2D')
})

function fixture(sides: Side[], years = [1940]) {
  const label = { ru: 'Сталь', en: 'Steel' }
  const data = {
    first: 2,
    hours: [0, 792, 1488].map((h) => 6940 * 8760 + h),
    resources: { steel: label },
    balances: { oil: { ru: 'Нефть', en: 'Oil' } },
    flows: { steel: label },
    sides: Object.fromEntries(
      sides
        .map((side, i) => [
          side,
          {
            industryYears: years.map((year) => ({
              year,
              hours: 8760,
              civ: { [side]: 100 * (i + 1) },
              mil: { [side]: 50 },
              dock: { [side]: 10 },
            })),
            resources: {
              steel: { missing: [null, 101 + i, 3], peak: { index: 1, tag: `L${i}`, amount: 71 + i } },
            },
            balances: { oil: { missing: i ? [null, 0, 0] : [null, null, null] } },
            flows: { steel: { produced: [null, 12, 201 + i], available: [-40, 301 + i, 10] } },
          },
        ])
        .reverse(),
    ),
  } as unknown as EconomyData
  const names = Object.fromEntries(sides.map((side) => [side, `Camp ${side}`]))
  const accent = Object.fromEntries(sides.map((side, i) => [side, `#34415${i}`]))
  const labels: { text: string; x: number; y: number; size: number; color: string }[] = []
  const bars: { x: number; w: number; h: number; color: string }[] = []
  const flags: { tag: string; x: number; y: number }[] = []
  const leaders: { tag: string; side: Side; y: number }[] = []
  const strokes: string[] = []
  const art = {
    stats: { economy: data, years, partial: [] },
    repo: { meta: { frames: dates.map((date) => ({ date })) } },
    names,
    accent,
    c: {
      beginPath() {},
      rect() {},
      clip() {},
      arc() {},
      save() {},
      restore() {},
      translate() {},
      scale() {},
      fill() {},
      strokeStyle: '',
      stroke(path?: Path2D) {
        if (path) strokes.push(this.strokeStyle)
      },
    },
    headingText() {},
    line() {},
    layer(_alpha: number, _x: number, _y: number, draw: () => void) {
      draw()
    },
    label(text: string, x: number, y: number, size: number, _weight: number, _align: string, color: string) {
      labels.push({ text, x, y, size, color })
    },
    bar(x: number, _y: number, w: number, h: number, color: string) {
      bars.push({ x, w, h, color })
    },
    flag(tag: string, side: Side) {
      return `${side}/${tag}`
    },
    flagMark(tag: string, x: number, y: number) {
      flags.push({ tag, x, y })
    },
    country(tag: string, side: Side, _x: number, y: number) {
      leaders.push({ tag, side, y })
    },
  } as unknown as PageArt
  return { art, data, labels, flags, leaders, bars, strokes }
}

test('seven years of industry fit all four camps and every small country on one sheet', async () => {
  const years = Array.from({ length: 7 }, (_, i) => 1936 + i)
  const { art, data, flags, labels, bars } = fixture(codes, years)
  const tags = Array.from({ length: 28 }, (_, i) => `T${i}`)
  for (const side of codes)
    for (const year of data.sides[side].industryYears) for (const tag of tags) year.civ![tag] = 0.25
  const sheets = campIndustrySheets(art, codes, 'Industry')
  expect(sheets.map((s) => s.key)).toEqual(['industry'])
  const [sheet] = sheets
  await sheet.draw()
  expect(sheet.width).toBeLessThan(4500)
  expect(sheet.height).toBeGreaterThan(2050)
  expect(
    labels
      .filter((l) => l.size === 33)
      .map((l) => l.text)
      .slice(0, 4),
  ).toEqual(['107', '207', '307', '407'])
  expect(labels.filter((l) => l.text === '<1')).toHaveLength(28 * 4 * 7)
  expect(flags).toHaveLength((28 + 3) * 4 * 7)
  const columns = bars.filter((b) => b.w > 50 && b.h > 30)
  for (const side of codes) {
    const minor = flags.filter((f) => f.tag.startsWith(`${side}/T`))
    expect(new Set(minor.map((f) => f.tag))).toEqual(new Set(tags.map((tag) => `${side}/${tag}`)))
    expect(new Set(minor.map((f) => f.x)).size).toBe(7)
    expect(
      minor.every(
        ({ x }) => x > 0 && x + 24 < sheet.width && columns.every((b) => x + 24 <= b.x || x >= b.x + b.w),
      ),
    ).toBe(true)
    const ys = minor.filter((f) => f.x === minor[0].x).map((f) => f.y)
    expect(Math.min(...ys.slice(1).map((y, i) => y - ys[i]))).toBeCloseTo(23, 8)
  }
})

test('three industrial bars per year fit the movie slot with space between years', () => {
  const years = Array.from({ length: 7 }, (_, i) => 1936 + i)
  const sides = codes.slice(0, 3)
  const { art, data, labels, bars } = fixture(sides, years)
  industrySection(art, data, sides).draw(Infinity)
  const columns = bars.filter((b) => b.w > 50)
  expect(columns).toHaveLength(3 * 7 * 3)
  const slot = (1920 - 216) / years.length
  for (const [i, bar] of columns.entries()) {
    const left = 108 + (Math.floor(i / 3) % 7) * slot
    expect(bar.x).toBeGreaterThan(left)
    expect(bar.x + bar.w).toBeLessThan(left + slot)
  }
  expect(labels.map((l) => l.text)).toEqual(expect.arrayContaining(sides.map((s) => art.names[s])))
})

test('damage is hatched inside the country bands with one weighted share per film and print bar', async () => {
  const years = Array.from({ length: 8 }, (_, i) => 1936 + i)
  const { art, data, labels, bars, flags } = fixture(codes, years)
  const year = data.sides[codes[3]].industryYears.at(-1)!
  year.mil = { AAA: 90, BBB: 10 }
  year.damaged_mil = { AAA: 12.5, BBB: 5 }
  year.damaged_dock = { [codes[3]]: 10 }
  // Never infer that an unknown country's contribution was entirely healthy.
  year.damaged_civ = {}
  const section = industrySection(art, data, codes)
  const [sheet] = section.sheets!('Industry')
  for (const print of [false, true]) {
    labels.length = bars.length = flags.length = 0
    if (print) await sheet.draw()
    else section.draw(Infinity)
    const shares = labels.filter((l) => /^\d.*%$/.test(l.text))
    expect(shares.map((l) => l.text)).toEqual(['17,5%', '100%'])
    const total = labels.find((l) => l.x === shares[0].x && l.text === '100')!
    expect(total.y - shares[0].y).toBeGreaterThanOrEqual(23)
    expect(shares[0].size).toBeGreaterThanOrEqual(20)
    const [legend, a, b, dock] = bars.filter((bar) => bar.color === '#ffdda1')
    expect(legend.w).toBe(44)
    const height = print ? 422 : 147
    expect(a.h).toBeCloseTo(height * 0.125)
    expect(b.h).toBeCloseTo((height * 0.1 - 1.65) * 0.5)
    expect(dock.h).toBeCloseTo(height)
    expect(a.x + a.w / 2).toBeCloseTo(total.x)
    if (print) {
      const minor = flags.find((f) => f.tag.endsWith('/BBB'))!
      expect(minor.x).toBeGreaterThan(b.x + b.w)
    }
  }
})

test('the only resource sheet shows each camp’s own production peak', async () => {
  const { art, labels, leaders, strokes } = fixture(codes)
  const sheets = campResourceSheets(art, codes)
  expect(sheets.map((s) => s.key)).toEqual(['resource-amounts'])
  await sheets[0].draw()
  expect(leaders).toEqual([])
  const peaks = labels.filter((l) => l.size === 28)
  expect(peaks.map((l) => l.text)).toEqual(['201', '202', '203', '204'])
  expect(peaks.every((p, i) => p.x < sheets[0].width && (!i || p.x - peaks[i - 1].x > 245))).toBe(true)
  const scale = labels.filter((l) => l.size === 19).map((l) => l.text)
  expect(scale).toEqual(['204', '102', '0'])
  expect(labels.filter((l) => l.text === dateLabel(dates[3], 'short'))).toHaveLength(4)
  expect(strokes).toEqual(codes.map((k) => art.accent[k] + 'ee'))
})

test('seven resources fit four rows on one sheet and one movie screen in production order', async () => {
  const sides = ['F:A', 'F:B'] as Side[]
  const { art, data, labels } = fixture(sides)
  for (let i = 1; i <= 6; i++) {
    const name = `Material ${i}`
    data.flows![name] = { ru: name, en: name }
    for (const side of sides)
      data.sides[side].flows![name] = { produced: [null, i, 0], available: [1000 - i, 0, 0] }
  }
  const { screens, sheets } = resourceCharts(art, data)
  expect(screens).toHaveLength(1)
  const sheet = sheets[0]
  for (const draw of [() => sheet.draw(), () => screens[0](Infinity)]) {
    labels.length = 0
    await draw()
    const titles = labels.filter((l) => l.size === 30)
    expect(titles).toHaveLength(7)
    expect(titles.slice(1).map((l) => l.text)).toEqual([6, 5, 4, 3, 2, 1].map((i) => `Material ${i}`))
    expect(new Set(titles.map((l) => l.y)).size).toBe(4)
    for (const [i, title] of titles.entries()) {
      expect(title.x < sheet.width / 2).toBe(i % 2 === 0)
      if (i % 2) expect(title.y).toBe(titles[i - 1].y)
    }
    // The last chart spans both columns. Its second peak reaches the right margin.
    const last = labels.filter((l) => l.size === 28 && l.y === titles[6].y)
    expect(last).toHaveLength(2)
    expect(last[1].x).toBeGreaterThan(sheet.width * 0.8)
  }
})

test('continuations share scales, keep the original camp order and do not duplicate keys', async () => {
  const sides: Side[] = [...codes, 'F:M25']
  const { art, labels, bars } = fixture(sides)
  const sheets = [...campIndustrySheets(art, sides, 'Industry'), ...campResourceSheets(art, sides)]
  expect(sheets.map((s) => s.key)).toEqual([
    'industry',
    'industry-2',
    'resource-amounts',
    'resource-amounts-2',
  ])
  for (const [i, sheet] of sheets.entries()) {
    labels.length = bars.length = 0
    await sheet.draw()
    const names = labels.filter((l) => l.text.startsWith('Camp '))
    expect(names.map((l) => l.text)).toEqual((i % 2 ? sides.slice(4) : codes).map((k) => art.names[k]))
    if (i < 2) expect(bars.find((b) => b.w > 50)?.h).toBeCloseTo(i ? 422 : 422 / 5)
    else expect(labels.filter((l) => l.size === 19).map((l) => l.text)).toContain('205')
  }
})

test('resource and camp continuations cover every combination exactly once', async () => {
  const sides: Side[] = [...codes, 'F:M19']
  const { art, data, labels } = fixture(sides)
  for (let i = 0; i < 10; i++) {
    const name = `Material ${i}`
    data.flows![name] = { ru: name, en: name }
    for (const side of sides) data.sides[side].flows![name] = data.sides[side].flows!.steel
  }
  const pages = campResourceSheets(art, sides).filter((s) => s.key.startsWith('resource-amounts'))
  expect(pages.map((s) => s.key)).toEqual([
    'resource-amounts',
    'resource-amounts-2',
    'resource-amounts-3',
    'resource-amounts-4',
  ])
  const entries: string[] = []
  for (const sheet of pages) {
    labels.length = 0
    await sheet.draw()
    const camps = labels.filter((l) => l.text.startsWith('Camp '))
    const resources = labels.filter((l) => l.size === 30)
    for (const camp of camps) for (const r of resources) entries.push(`${camp.text}/${r.text}`)
  }
  expect(entries).toHaveLength(55)
  expect(new Set(entries).size).toBe(55)
})

test('paired films and sheets retain their two-camp layouts', async () => {
  const { art, data, labels } = fixture(['F:A', 'F:B'])
  const industry = industrySection(art, data)
  const { screens, sheets } = resourceCharts(art, data)
  const pages = [...industry.sheets!('Industry'), ...sheets]
  expect(pages.map((p) => [p.width, p.height])).toEqual([
    [1920, 2050],
    [1920, 538],
  ])
  expect(screens).toHaveLength(1)
  for (const page of pages) await page.draw()
  const printed = labels.map((l) => l.text)
  labels.length = 0
  industry.draw(Infinity)
  for (const screen of screens) screen(Infinity)
  expect(labels.map((l) => l.text)).toEqual(printed)
})
