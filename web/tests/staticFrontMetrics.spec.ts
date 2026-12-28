import { expect, test } from '@playwright/test'
import { frontHistories, type FrontCounts, type FrontDamage, type FrontStock } from '../movie/frontHistory'
import { overview } from '../movie/staticFrontMetrics'
import { frontParts } from '../movie/staticFrontStages'
import type { Incident } from '../movie/staticFrontData'
import type { Counts, Replay, Track } from '../src/data'

function report(dates: number[], values: number[], losses: number[], periods = [[1, dates.length]]) {
  const frames = dates.map((hours) => ({ run: 1, hours }))
  // Deliberately compress the playback clock and reverse the order of the
  // combatants. Neither choice should affect the time average or attribution.
  const stock: FrontStock = { 1: {} },
    counts: FrontCounts = { 1: {} },
    hits: FrontDamage = { 1: {} }
  const points: Track['points'] = dates.map((_, i) => {
    const n = i + 1,
      qty = values[i]
    const a: Counts = {
      divisions: 1,
      required: qty,
      wings: 1,
      soldiers: qty,
      tanks: qty / 10,
      field_artillery: qty,
      planes: qty,
      supply_need: n,
      supply_met: i === 0 ? 0 : n,
      front_losses: losses[i],
      loss_ground_ic: losses[i] * 2,
      loss_air_ic: losses[i] * 3,
      loss_aircraft: losses[i] / 10,
      week_casualties: 99999,
      org_damage: 777,
      str_damage: 888,
    }
    const b = { ...a, soldiers: 10, front_losses: 0 }
    stock[1][n] = {
      A: [3 * qty, 0, qty / 5, 0, (qty * n) / 2, 0, (8 - n) * qty, 0],
      B: [400, 0], // Legacy rows have counts but no IC by type.
    }
    counts[1][n] = { A: [qty * 5, losses[i] * 3, 7], B: [0, 0, 0] }
    hits[1][n] = { A: [n, n + 1], B: [n * 10, 0] }
    return [n, 1, i % 2 ? { B: b, A: a } : { A: a, B: b }]
  })
  const repo = {
    clock: dates.map((_, i) => 24 * i),
    meta: { frames },
    series: { fronts: { 1: { points, a: 'A', b: 'B' } } },
  } as unknown as Replay
  const range = periods.map(([from, to]) => ({ from, to, players: ['A', 'B'] }))
  const [row] = frontHistories(
    repo,
    { from: 1, to: dates.length },
    undefined,
    stock,
    { 1: range },
    true,
    hits,
    counts,
  )
  return { row, frames, ...overview(row, frames) }
}

test('static charts weight fielded strength by actual time and supply by demand; both sides share dates', () => {
  const { days, time, series: s, totals, daily } = report([0, 24, 96], [0, 100, 200], [500, 540, 600])
  expect(days).toBe(4)
  expect(time).toEqual([0, 0.25, 1])
  expect(s.soldiers[0].mean.value).toBe(125)
  expect(s.soldiers[1].mean.value).toBe(10)
  expect(s.issued_ic[0].mean).toEqual({ value: 375, sign: '≈' })
  expect(s.issued_units[0].mean.value).toBe(625)
  expect(s.tanks[0].mean.value).toBe(12.5)
  expect(s.planes[0].mean.value).toBe(125)
  expect(s.field_artillery_ic[0].mean.value).toBe(25)
  expect(s.tanks_ic[0].points).toEqual([0, 100, 300])
  expect(s.tanks_ic[0].mean.value).toBe(162.5)
  expect(s.planes_ic[0].mean.value).toBe(675)
  expect(s.tanks[1].mean.value).toBe(12.5)
  expect(s.tanks_ic[1].points).toEqual([null, null, null])
  expect(s.tanks_ic[1].mean.value).toBeNull()
  expect(s.supply_ratio[0].mean.value).toBeCloseTo((100 * 17) / 18)
  expect(s.org_damage[0].mean.value).toBe(1.25)
  expect(s.org_damage[1].mean.value).toBe(12.5)
  expect(s.str_damage[0].mean.value).toBe(1.75)
  expect(s.people[0].mean.value).toBe(25)
  expect(s.people[0].points).toEqual([40, 40, 20])
  expect(totals[0].ledger[0].points).toEqual([0, 40, 100])
  expect(s.air[0].points).toEqual([120, 120, 60])
  expect(s.air[0].mean.value).toBe(75)
  expect(totals[2].ledger[0].points).toEqual([0, 120, 300])
  expect(totals.map((p) => p.labels[0].value)).toEqual([100, 200, 10])
  expect(daily.people[0].value).toBe(25)
  expect(daily.ground[0].value).toBe(50)
  expect(daily.air[0].value).toBe(2.5)
})

test('a gap in prices breaks the cost trace and hides the split while retaining the mean count', () => {
  const { row, frames } = report([0, 24, 48, 72], [10, 20, 30, 40], [0, 0, 0, 0])
  row.samples[2].values.tanks_ic[0].value = null
  const { series } = overview(row, frames)
  expect(series.tanks_ic[0].points).toEqual([5, 20, null, 80])
  expect(series.tanks_ic[0].mean.value).toBeNull()
  expect(series.tanks[0].mean.value).toBe(2.5)
})

test('a gap contributes no time or losses to the selected intervals', () => {
  const {
    days,
    starts,
    series: s,
    totals,
    daily,
  } = report(
    [0, 24, 48, 200, 224],
    [0, 100, 9999, 200, 300],
    [0, 8, 4000, 4007, 4010],
    [
      [1, 2],
      [4, 5],
    ],
  )
  expect(days).toBe(2)
  expect(starts).toEqual([true, false, true, false])
  expect(s.soldiers[0].mean.value).toBe(150)
  expect(s.people[0].mean.value).toBe(9)
  expect(s.org_damage[0].mean.value).toBe(5.5)
  expect(totals[0].ledger[0].points).toEqual([0, 8, 15, 18])
  expect(totals[1].labels[0].value).toBe(36)
  expect(daily.ground[0].value).toBe(18)
  expect(daily.air[0].value).toBeCloseTo(0.9)
})

test('repeat saves add no time and missing counters do not become zero or a seven-day estimate', () => {
  const { series, days, row, frames } = report([0, 24, 24, 72], [100, 100, 400, 400], [0, 5, 9, 17])
  expect(days).toBe(3)
  expect(series.soldiers[0].mean.value).toBe(300)
  expect(series.people[0].points).toEqual([5, 5, null, 6])
  expect(series.people[0].mean.value).toBeCloseTo(17 / 3)
  for (const s of row.samples) {
    delete s.inflicted
    s.values.issued_ic[0].value = null
  }
  const missing = overview(row, frames).series
  expect(missing.org_damage[0].mean.value).toBeNull()
  expect(missing.issued_ic[0].mean.value).toBeNull()
  expect(missing.issued_ic[1].mean.value).toBe(400)
})

test('an individual save has no daily rate', () => {
  const { days, series: s } = report([1], [100], [300])
  expect(days).toBe(0)
  expect(s.soldiers[0].mean.value).toBe(100)
  expect(s.people[0].mean.value).toBeNull()
  expect(s.org_damage[0].mean.value).toBeNull()
})

test('calendar stages keep the full overview and count each interval and incident once', () => {
  const dates = ['1938-11', '1938-12', '1939-01', '1939-06', '1939-07', '1939-08', '1939-09', '1939-10']
  const hours = dates.map((_, i) => i * 24)
  const { row, frames, totals } = report(hours, [3, 7, 5, 2, 9, 10, 6, 2], [0, 20, 27, 36, 50, 76, 90, 101])
  for (const [i, s] of row.samples.entries()) s.battles = i * 2
  const events = [1, 4, 5, 6, 7, 8].flatMap((start) =>
    Array.from({ length: 8 }, () => ({ start, end: start + 2 }) as Incident),
  )
  const date = (n: number) => dates[n - 1] + '-01 00:00'
  const [summary, ...stages] = frontParts(row, events, date)
  expect(summary.row).toBe(row)
  expect(summary.events).toEqual([])
  expect(stages.map((s) => s.row.last)).toEqual([2, 4, 5, 6, 7, 8])
  expect(stages.map((s) => s.offset)).toEqual([0, 8, 16, 24, 32, 40])
  expect(stages.flatMap((s) => s.events)).toEqual(events)
  expect(stages[1].row.peakMen).toEqual([7, 10])
  expect(stages[1].row.samples[0].values.front_losses[0].value).toBe(0)
  expect(stages.map((s) => s.row.samples.at(-1)!.battles)).toEqual([2, 4, 2, 2, 2, 2])
  const views = stages.map((s) => overview(s.row, frames))
  expect(views.reduce((n, v) => n + v.days, 0)).toBe(7)
  for (const [i, total] of totals.entries())
    for (const [j, side] of total.ledger.entries()) {
      expect(views.reduce((n, v) => n + v.totals[i].ledger[j].mean.value!, 0)).toBeCloseTo(side.mean.value!)
      expect(views.reduce((n, v) => n + v.totals[i].labels[j].value!, 0)).toBeCloseTo(total.labels[j].value!)
    }
  expect(views.reduce((n, v) => n + v.series.org_damage[0].mean.value! * v.days, 0)).toBe(35)
  expect(frontParts(row, events.slice(0, 5), date)).toHaveLength(1)
})
