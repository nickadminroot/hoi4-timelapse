import { expect, test } from '@playwright/test'
import { campSheets } from '../movie/campPage'
import { comparisonSides, Finale } from '../movie/finale'
import type { Totals, Side } from '../movie/finaleData'
import type { PageArt } from '../movie/pageArt'
import type { Plan } from '../movie/scene'
import type { Replay } from '../src/data'

function report(): Totals['sides'][string] {
  return {
    flags: {},
    output: {},
    deliveries: [],
    inflicted: {},
    lost: {},
    equipment: {},
    production: {},
    producers: {},
    casualties: {},
    aircraft: null,
    airGaps: [],
  }
}

test('the movie comparison follows the authored side chapters even with other wars on the map', () => {
  const four: Side[] = ['F:M3', 'F:M2', 'F:M12', 'F:M1']
  const series = [...four, 'F:M4']
  const parts = four.map((side) => ({ side, title: side, seconds: 16 }))
  const plan = {
    scene: { legend: Object.fromEntries(series.map((k) => [k, k])) },
    finale: [{ compare: 'camps' }, ...parts, { compare: 'industry' }, parts[0]],
  } as Plan
  expect(comparisonSides(plan)).toEqual(four)
  expect(comparisonSides({ ...plan, finale: parts })).toBeUndefined()
  const alone = { ...plan, quick: true, finale: plan.finale!.slice(0, 1) }
  expect(comparisonSides(alone)).toBeUndefined()
  expect(comparisonSides(alone, four)).toEqual(four)
  expect(comparisonSides(plan, ['F:M8'])).toEqual(four)
})

test('alliance output follows the game clock and includes every producer and equipment type', async () => {
  const sides: Side[] = ['F:M1', 'F:M2']
  const first = report(),
    second = report()
  first.visible = ['A']
  first.deliveries = [
    [1, 'A', 'tanks', 'heavy', 20, 1, 0],
    [2, 'B', 'air', 'fighter', 80, 2, 0],
  ]
  second.deliveries = [[1, 'C', 'general', 'other', 60, 350, 0]]
  first.lost = { A: { B: 999 } }
  const labels: string[] = []
  const art = chartArt(sides, { 'F:M1': first, 'F:M2': second }, labels)
  let time = 4.45
  const [sheet] = campSheets(art, sides, 'Camps', { from: 2, to: 4 }, () => time)
  await sheet.draw()
  expect(labels).toEqual(expect.arrayContaining(['20', '60', '80', '25%', '75%']))
  expect(labels).not.toContain('999')
  labels.length = 0
  time = 10
  await sheet.draw()
  expect(labels).toEqual(expect.arrayContaining(['100', '60', '160']))
  expect(labels).not.toContain('999')
})

function chartArt(sides: Side[], rows: Totals['sides'], labels: string[]) {
  const noop = () => {}
  return {
    c: new Proxy({}, { get: () => noop }),
    stats: { sides: rows },
    names: Object.fromEntries(sides.map((side) => [side, `Leader ${side}`])),
    accent: Object.fromEntries(sides.map((side) => [side, '#123456'])),
    repo: {
      meta: { frames: [0, 12, 24, 36].map((hours) => ({ hours: 6936 * 8760 + hours })), factions: {} },
    },
    headingText: noop,
    small: noop,
    line: noop,
    bar: noop,
    label(text: string) {
      labels.push(text)
    },
  } as unknown as PageArt
}

test('continued sheets retain the full IC total and pool off-page alliances', async () => {
  const sides = Array.from({ length: 25 }, (_, i): Side => `F:M${i + 2}`)
  const rows = Object.fromEntries(sides.map((side) => [side, report()]))
  rows['F:M2'].deliveries = [[1, 'A', 'tanks', 'light', 100, 1, 0]]
  rows['F:M26'].deliveries = [[1, 'B', 'air', 'cas', 300, 2, 0]]
  const labels: string[] = []
  const sheets = campSheets(chartArt(sides, rows, labels), sides, 'Camps', { from: 1, to: 2 })
  expect(sheets.map((s) => s.key)).toEqual(['camps', 'camps-2', 'camps-3'])
  expect(sheets.flatMap((s) => s.camps)).toEqual(sides.map((side) => `Leader ${side}`))
  for (const sheet of sheets) {
    const start = labels.length
    await sheet.draw()
    expect(labels.slice(start)).toContain('400')
  }
  expect(labels.filter((s) => s === '25%')).toHaveLength(2)
  expect(labels.filter((s) => s === '75%')).toHaveLength(2)
})

test('each camp gets its own sheet key including double-digit codes and the existing pair', () => {
  const keys: Side[] = ['F:M2', 'F:M13', 'F:A', 'F:B']
  const movie = new Finale(
    {} as CanvasRenderingContext2D,
    { meta: { frames: [{ date: '1940-01-01 00:00' }, { date: '1941-01-01 00:00' }] } } as Replay,
    {
      scene: { from: 1, to: 2, legend: Object.fromEntries(keys.map((k) => [k, k])) },
      finale: keys.map((side) => ({ side, title: side })),
    } as Plan,
    { sides: Object.fromEntries(keys.map((k) => [k, report()])), years: [1940], ends: [2], partial: [] },
    new Map(),
    undefined,
    () => '#336699',
  )
  const sheets = keys.map((_, i) => {
    movie.chapter(i)
    return movie.sheets(() => {
      throw Error('Unexpected front sheet')
    })[0].key
  })
  expect(sheets).toEqual(['camp-m2', 'camp-m13', 'camp-a', 'camp-b'])
})
