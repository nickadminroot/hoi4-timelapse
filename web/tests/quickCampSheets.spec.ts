import { expect, test } from '@playwright/test'
import { campSheets, campTotals } from '../movie/campPage'
import { Finale } from '../movie/finale'
import type { Totals, Side } from '../movie/finaleData'
import type { PageArt } from '../movie/pageArt'
import type { Plan } from '../movie/scene'
import type { Replay } from '../src/data'

function report(): Totals['sides'][string] {
  return {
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
  }
}

test('multi summary takes all IC and directed losses, independent of the country shortlist', () => {
  const row = report()
  row.visible = ['A']
  row.equipment = { tanks: { heavy: 13, light: 7 }, air: { fighter: 40 }, general: { other: 140 } }
  row.lost = { A: { B: 12, C: 4 }, D: { C: 7 } }
  row.inflicted = { D: { B: 41 }, A: { C: 6 } }
  expect(campTotals(row)).toEqual({ output: 200, tanks: 20, air: 40, lost: 23, inflicted: 47 })
})

test('continued sheets keep the group order, shared scales and whole-report totals', async () => {
  const sides = Array.from({ length: 25 }, (_, i): Side => `F:M${i + 2}`)
  const names = Object.fromEntries(sides.map((side) => [side, `Leader ${side}`]))
  const rows = Object.fromEntries(sides.map((side) => [side, report()]))
  rows['F:M2'].equipment = { tanks: { light: 100 } }
  rows['F:M26'].equipment = { air: { cas: 300 } }
  rows['F:M2'].lost = { A: { B: 10 } }
  rows['F:M26'].inflicted = { B: { A: 20 } }
  const labels: string[] = [],
    flags: string[] = [],
    widths: number[] = []
  const art = {
    stats: { sides: rows },
    names,
    accent: Object.fromEntries(sides.map((side) => [side, '#123456'])),
    repo: { meta: { factions: Object.fromEntries(sides.map((side) => [side, { leader: side }])) } },
    flag(tag: string) {
      flags.push(tag)
    },
    headingText() {},
    glyph() {},
    small() {},
    line() {},
    label(text: string) {
      labels.push(text)
    },
    bar(_x: number, _y: number, w: number, h: number, color: string) {
      expect(Number.isFinite(w)).toBe(true)
      if (color === '#123456' && h === 6) widths.push(w)
    },
  } as unknown as PageArt
  const sheets = campSheets(art, sides, 'Camps')
  expect(sheets.map((s) => s.key)).toEqual(['camps', 'camps-2', 'camps-3'])
  expect(sheets.flatMap((s) => s.camps)).toEqual(Object.values(names))
  expect(sheets[2].camps).toEqual(['Leader F:M26'])
  for (const sheet of sheets) await sheet.draw()
  expect(labels.filter((s) => s.startsWith('Leader '))).toEqual(Object.values(names))
  expect(flags).toEqual(sides)
  expect(labels.filter((s) => s === '400')).toHaveLength(3)
  expect(labels.filter((s) => s === '25%')).toHaveLength(3)
  expect(labels.filter((s) => s === '75%')).toHaveLength(3)
  expect(labels.filter((s) => s === '—')).toHaveLength(46)
  expect(widths[0]).toBeCloseTo(302 / 3)
  expect(widths[1]).toBe(102)
  expect(widths.at(-1)).toBe(204)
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
