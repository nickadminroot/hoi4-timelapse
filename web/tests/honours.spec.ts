import { expect, test } from '@playwright/test'
import { grouped, rank, register, total } from '../movie/finaleData'
import { honoursPages, type Honours } from '../movie/honours'

function country(i: number, visible = true) {
  return {
    tag: `C${i}`,
    score: i === 1 ? null : 80 + i,
    impact: 1 / 25,
    history: [0.01, 0.03],
    visible,
    player: true,
    gap: false,
    values: {},
    airDelta: 0,
  }
}
const identity = (name: string) => ({ name })

test('independent leaderboards keep every qualifying flag, including missing scores', () => {
  const land = Array.from({ length: 25 }, (_, i) => country(i, i < 23))
  const data: Honours = {
    land: { rows: land, total: {} },
    air: { rows: [{ ...country(24), impact: 1, history: [0, 1] }], total: {} },
    flags: {},
  }
  const pages = honoursPages(data, [1939, 1940], identity)
  const ranks = pages.filter((p) => !p.air && p.mode === 'score')
  expect(ranks).toHaveLength(3)
  expect(ranks.every((p) => p.rows.length <= 10)).toBeTruthy()
  const rows = ranks.flatMap((p) => p.rows)
  expect(new Set(rows.map((r) => r.tag))).toEqual(new Set(land.slice(0, 23).map((r) => r.tag)))
  expect(rows).toHaveLength(23)
  expect(rows[0].tag).toBe('C22')
  expect(rows.at(-1)?.tag).toBe('C1')
  expect(pages.find((p) => p.air && p.mode === 'score')?.rows.map((r) => r.tag)).toEqual(['C24'])
  const sectors = pages[0].rows
  expect(sectors.reduce((n, r) => n + r.impact, 0)).toBeCloseTo(1)
  expect(sectors.at(-1)).toMatchObject({ tag: 'rest', player: false, history: [0.02, 0.06] })
})

test('unavailable aviation remains distinct from an empty filtered result', () => {
  const pages = honoursPages({ land: { rows: [], total: {} }, air: null, flags: {} }, [], identity)
  expect(pages.map((p) => p.mode)).toEqual(['score', 'missing'])
  expect(pages.every((p) => !p.rows.length)).toBeTruthy()
})

test('side totals survive the country filter, including annual detail', () => {
  const output = { A: { 1939: 20 }, B: { 1939: 30, 1940: 40 }, C: { 1940: 10 } }
  const byTag = grouped(output, ['A'])
  expect(byTag).toEqual({ A: { 1939: 20 }, rest: { 1939: 30, 1940: 50 } })
  expect(total(rank(byTag))).toEqual(total(rank(output)))
  expect(
    register({ visible: ['A'], output, lost: {}, inflicted: {}, equipment: {}, flags: {} }).map((r) => r.id),
  ).toEqual(['A'])
})
