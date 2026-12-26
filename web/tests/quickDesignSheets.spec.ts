import { expect, test } from '@playwright/test'
import { designSection, designSheets, designWindow, selectedSeries } from '../movie/designPage'
import type { PageArt } from '../movie/pageArt'
import type { DesignData, DesignKind, DesignSeries, DesignStage } from '../src/designData'
import { dateLabel, fmt } from '../src/data'

function family(id: string, kind: DesignKind, count: number): DesignSeries {
  const stages = Array.from({ length: count }, (_, i): DesignStage => {
    const date = `1941-03-${String(i + 1).padStart(2, '0')} 12:00`
    return {
      name: `${id}-${i + 1}`,
      revision: i + 1,
      model: i,
      creator: null,
      first: i,
      last: i,
      from: date,
      to: date,
      line: [],
      support: [],
      modules: [],
      combat: 5,
      shared: i ? 2 : null,
      battles: 301 + i,
      effects: { frame: i, battle: { army_attack_factor: 0.15 } },
      formation: {
        frame: i,
        divisions: 5,
        date,
        grid: {
          line: { width: 1, height: 1, cells: [{ x: 0, y: 0, type: 'foot', label: 'Infantry' }] },
          support: { width: 1, height: 1, cells: [] },
          regimental: null,
        },
        stats: {
          width: 2,
          hp: 25,
          manpower: 9000 + i,
          supply: 0.2,
          people: null,
          strength: null,
          organisation: null,
          softAttack: 14,
          hardAttack: 2,
          airAttack: 0,
          defense: 4,
          breakthrough: 5,
          ic: null,
        },
      },
      slots: [
        { slot: 'main', slotLabel: 'Main', type: 'gun', label: 'Cannon', row: 0, col: 0, required: true },
      ],
      stats: [{ key: 'range', label: 'Дальность', value: 500 + i, source: 'base', unit: '' }],
      ic: 722,
      produced: 52,
      converted: 0,
      estimatedProduction: false,
      factories: 10,
      hulls: null,
    }
  })
  return { id, title: id, kind, tag: 'AA', side: null, stages, battles: 1234, produced: 5678 }
}

// Capture translated drawing operations without requiring Chromium or game assets in CI.
function renderer(series: DesignSeries[], quick = true) {
  const designs: DesignData = { series, picks: series.map((s) => s.id), quick }
  const text: { value: string; x: number; y: number }[] = [],
    icons: string[] = []
  let x = 0,
    y = 0
  function label(value: string, dx: number, dy: number) {
    text.push({ value, x: x + dx, y: y + dy })
  }
  const art = {
    stats: { designs, sides: { 'F:A': { flags: {} } } },
    repo: { labels: { countries: { AA: 'A' } } },
    flag() {},
    headingText: label,
    label,
    small: label,
    line() {},
    bar() {},
    layer(_: number, dx: number, dy: number, draw: () => void) {
      x += dx
      y += dy
      draw()
      x -= dx
      y -= dy
    },
    images: {
      has: () => true,
      get: (key: string) => ({ key, naturalWidth: 10, naturalHeight: 10 }),
    },
    c: {
      createLinearGradient: () => ({ addColorStop() {} }),
      fillRect() {},
      drawImage: ({ key }: { key: string }) => icons.push(key),
      measureText: () => ({ width: 120 }),
    },
  } as unknown as PageArt
  return { art, designs, text, icons, sheets: (ids?: string[]) => designSheets(art, ids, 'Конструкторы') }
}

test('long families continue in chronological order with every grid, date, stat and battle count', async () => {
  const division = family('line', 'division', 25)
  const { sheets, text, icons } = renderer([division])
  const pages = sheets()
  expect(pages.map((p) => p.key)).toEqual(['designs-division', 'designs-division-2', 'designs-division-3'])
  expect(pages.map((p) => p.height)).toEqual([4320, 4320, 1080])
  for (const page of pages) await page.draw()
  const values = text.map((t) => t.value)
  expect(values.filter((v) => v.startsWith('line-'))).toEqual(division.stages.map((d) => d.name))
  expect(values.filter((v) => v.endsWith('.1941'))).toEqual(
    division.stages.map((d) => dateLabel(d.from, 'numbers')),
  )
  expect(values.filter((v) => v === 'Личный состав')).toHaveLength(9)
  expect(values.filter((v) => v === 'Бои · ' + fmt(1234))).toHaveLength(9)
  expect(values).toContain('Продолжение · 13–15 из 25')
  expect(values).toContain('Продолжение · 25 из 25')
  expect(values.filter((v) => v.startsWith('Армия'))).toHaveLength(25)
  expect(values.filter((v) => v === 'Сменили состав')).toHaveLength(24)
  expect(values.filter((v) => v === 'Дивизии в боях')).toHaveLength(25)
  for (const d of division.stages) {
    expect(values).toContain(fmt(d.battles))
    expect(values).toContain(fmt(d.formation!.stats.manpower))
  }
  expect(icons.filter((v) => v === 'designer/unit:foot')).toHaveLength(50) // Grid and roster
})

test('quick sheets separate kinds and pair single models with independent tables and output', async () => {
  const tank = family('D', 'tank', 4)
  tank.stages[0].estimatedProduction = true
  const { sheets, text, icons } = renderer([
    family('A', 'tank', 1),
    family('B', 'air', 13),
    family('C', 'tank', 1),
    tank,
  ])
  const pages = sheets()
  expect(pages.map((p) => p.key)).toEqual(['designs-tank', 'designs-air', 'designs-air-2'])
  expect(pages[0].height).toBe(3 * 1080)
  await pages[0].draw()
  const titles = text.filter((t) => t.value.startsWith('A · '))
  expect(titles.map((t) => t.value)).toEqual(['A · A', 'A · C', 'A · D', 'A · D'])
  expect(titles[0].y).toBe(titles[1].y)
  expect(titles[1].x - titles[0].x).toBe(1920)
  const values = text.map((t) => t.value)
  expect(values.filter((v) => v === `Выпуск · ${fmt(5678)} шт.`)).toHaveLength(4)
  expect(values.filter((v) => v === 'Оценка по сейвам')).toHaveLength(2)
  expect(values.filter((v) => v === 'Дальность')).toHaveLength(4)
  expect(values.filter((v) => v === '52')).toHaveLength(6)
  expect(values.filter((v) => v === '722')).toHaveLength(6)
  expect(values).toContain('503')
  expect(values).not.toContain('Бои')
  expect(icons.filter((v) => v === 'designer/module:aa:gun')).toHaveLength(6)
  expect(sheets(['C', 'A'])[0]).toMatchObject({ width: 3840, height: 1080 })
})

test('quick empty picks omit sheets and legacy print and video retain their limits', async () => {
  const long = family('long', 'division', 4)
  const quick = renderer([long])
  expect(quick.sheets([])).toEqual([])
  expect(renderer([]).sheets()).toEqual([])
  expect(() => designSection(quick.art)).toThrow(/series long/)
  expect(() => selectedSeries(quick.designs, ['long', 'long'])).toThrow(/Duplicate/)
  expect(() => renderer([long], false).sheets()).toThrow(/series long/)
  const legacy = renderer([family('A', 'division', 1), family('B', 'air', 1)], false)
  expect(legacy.sheets([]).map((p) => p.key)).toEqual(['designs'])
  const pages = legacy.sheets()
  expect(pages).toHaveLength(1)
  expect(pages[0]).toMatchObject({ key: 'designs-division', width: 1920, height: 2160 })
  await pages[0].draw()
  expect(legacy.text.some((t) => /Бои|Выпуск/.test(t.value))).toBe(false)
})

test('unassigned designs have a country label without the original F:A side', async () => {
  const { art, sheets, text } = renderer([family('line', 'division', 1)])
  art.stats.sides = { 'F:M3': art.stats.sides['F:A'] }
  const [sheet] = sheets()
  await sheet.draw()
  expect(sheet.title).toContain('A')
  expect(text.some(({ value }) => value.includes('line-1'))).toBe(true)
})

test('quick video retains every revision and up to two predecessors inside the three columns', () => {
  const series = family('line', 'division', 7)
  const { art } = renderer([series])
  expect(designSection(art, ['line'], true).seconds).toBe(27)
  expect(() => designSection(renderer([series], false).art, ['line'], true)).toThrow(/series line/)
  for (const [i, model] of series.stages.entries()) {
    const { part, index } = designWindow(series, i)
    expect(part.stages).toHaveLength(3)
    expect(part.stages[index]).toBe(model)
    if (i > 0) expect(part.stages[index - 1]).toBe(series.stages[i - 1])
    if (i > 1) expect(part.stages[index - 2]).toBe(series.stages[i - 2])
  }
  expect(series.stages).toHaveLength(7)
})
