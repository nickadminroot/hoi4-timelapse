import { test, expect } from '@playwright/test'
import { fronts } from '../movie/finaleData'
import type { Scene } from '../movie/scene'
import {
  finish,
  frontHistories,
  historyAt,
  participants,
  secondsPerFront,
  theatre,
} from '../movie/frontHistory'
import type { Counts, Replay, Track } from '../src/data'

const scene = { from: 1, to: 5 }
const side = (losses = 0, extra: Record<string, number> = {}) =>
  ({ front_losses: losses, ...extra }) as Counts
const track = (...points: Track['points']): Track => ({ a: 'F:A', b: 'F:B', points })
const line = (n: number, a: Counts, b: Counts): Track['points'][number] => [n, 10, { 'F:B': b, 'F:A': a }]
const repo = (fronts: Record<number, Track>) =>
  ({
    clock: [0, 24, 72, 168, 192, 240],
    meta: { frames: [1, 1, 1, 1, 1, 2].map((run) => ({ run })) },
    series: { fronts },
  }) as Replay

test('pick large fronts by peak simultaneous forces and by cumulative human and ground IC losses', () => {
  const troops = (soldiers: number) => side(0, { soldiers })
  const r = repo({
    1: track(line(5, side(970), side(10))),
    2: track([2, 2, { X: side(10), Y: side() }]),
    3: track(line(3, side(5, { loss_aircraft: 2000 }), side())),
    4: track(line(4, side(1, { loss_ground_ic: 800 }), side())),
    5: track(line(2, side(1, { front_battles: 100 }), side(1, { front_battles: 100 }))),
    6: track(line(3, troops(3000), troops(0)), line(4, troops(0), troops(3000))),
    7: track(line(4, troops(2500), troops(2500))),
    8: track(line(3, troops(99951), troops(49)), line(4, troops(10), troops(30))),
    9: track(line(6, side(999999), side(999999))),
  })
  const rows = frontHistories(r, scene, undefined, { 2: { 2: { X: [500, 0], Y: [400, 0] } } })
  // A large IC commitment qualifies even in a short independent war. Front 7
  // is exactly at 5% of the peak. Separate peaks on 6 must never be added.
  expect(rows.map((r) => r.track)).toEqual([2, 7, 8, 4, 1])
  expect(rows.filter((r) => r.active).map((r) => r.track)).toEqual([1])
  expect(rows[0].samples[0].codes).toEqual(['X', 'Y'])
  expect(rows[2].peakMen).toEqual([99951, 49])
  expect(historyAt(rows, secondsPerFront).hour).toBe(168)
  expect(frontHistories(r, scene, [[5, 'Small']])[0].title).toBe('Small')
  expect(historyAt(rows, secondsPerFront * rows.length).row.track).toBe(1)
  expect(() => frontHistories(r, { from: 2, to: 6 })).toThrow(/fork/)
  expect(() => frontHistories(r, scene, [[9, 'other']])).toThrow(/front/)
  expect(() =>
    frontHistories(r, scene, [
      [1, 'a'],
      [1, 'b'],
    ]),
  ).toThrow(/duplicate/)
})

test('select at most five per metric with deterministic ties, even when a scene has many small lines', () => {
  const fronts = Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [i + 1, track(line(2, side(100), side()))]),
  )
  expect(frontHistories(repo(fronts), scene).map((r) => r.track)).toEqual([1, 2, 3, 4, 5])
  expect(frontHistories(repo({ 1: track(line(2, side(), side())) }), scene)).toEqual([])
})

test('read the player’s weekly numbers directly, price both armies and interpolate without mixing sides', () => {
  const west = (n: number) =>
    side(n, {
      soldiers: n * 10,
      org_damage: n / 2,
      str_damage: n / 4,
      week_casualties: n,
      week_ground_ic: n * 2,
      week_aircraft: n / 10,
    })
  const r = repo({
    1: track(
      line(2, west(10), side(0)),
      line(4, west(30), side(1, { week_unpriced_ground_ic: 2, week_ground_ic: 25 })),
    ),
  })
  r.plan = { spans: { AA: [[1, 5, 'F:A']], BB: [[1, 5, 'F:B']] } } as Replay['plan']
  const rows = frontHistories(r, { from: 2, to: 4 }, undefined, {
    1: { 2: { BB: [0, 1], AA: [10, 0] }, 4: { AA: [50, 0], BB: [25, 5] } },
  })
  const start = historyAt(rows, 0)
  expect(start.values.week_casualties[0].value).toBe(10)
  expect(start.losses[0][0].value).toBe(0)
  expect(start.values.issued_ic[1].value).toBeNull()
  const middle = historyAt(rows, (finish + 0.85) / 2)
  expect(middle.values.issued_ic[0].value).toBeCloseTo(30)
  expect(middle.values.issued_ic[0].sign).toBe('≈')
  expect(middle.values.issued_ic[1].value).toBeNull()
  expect(middle.values.str_damage[0].value).toBeCloseTo(5)
  expect(middle.values.org_damage[0].value).toBeCloseTo(10)
  expect(middle.values.week_aircraft[0].value).toBeCloseTo(2)
  expect(middle.row.maxima).toMatchObject({
    soldiers: 300,
    week_casualties: 30,
    week_ground_ic: 60,
    week_aircraft: 3,
  })
  const end = historyAt(rows, finish)
  expect(end.values.issued_ic[1]).toEqual({ value: 25, sign: '≥' })
  expect(end.values.week_ground_ic[1]).toEqual({ value: 25, sign: '≥' })
  expect(end.values.tanks[0].value).toBeNull()
})

test('a cut subtracts its left endpoint once and keeps a closed line at its last real save', () => {
  const tally = (n: number) =>
    side(n, { front_battles: n, loss_ground_ic: n * 2, loss_aircraft: n / 2, estimated_losses: 5 })
  const r = repo({
    1: track(
      line(1, tally(4), tally(4)),
      line(2, tally(6), tally(12)),
      line(3, tally(30), tally(18)),
      line(4, tally(36), tally(26)),
    ),
    2: track(line(4, side(100), side(50))),
  })
  const rows = frontHistories(r, { from: 2, to: 5 }, [
    [2, 'South'],
    [1, 'North'],
  ])
  expect(rows.map((d) => d.title)).toEqual(['South', 'North'])
  expect(rows[0].samples[0].losses[0][1].value).toBe(50)
  const end = historyAt(rows, secondsPerFront + finish + 1)
  expect(end.hour).toBe(168)
  expect(end.battles).toBe(30)
  expect(end.codes).toEqual(['F:A', 'F:B'])
  expect(end.losses.map((pair) => pair.map((r) => r.value))).toEqual([
    [30, 14],
    [60, 28],
    [15, 7],
  ])
  expect(end.losses[0][0].sign).toBe('')
  const halfwayTime = secondsPerFront + (0.85 + finish) / 2
  const halfway = historyAt(rows, halfwayTime)
  expect(halfway.hour).toBeCloseTo(96)
  expect(halfway.losses[0][0].value).toBeCloseTo(25.5)
  expect(historyAt(rows, secondsPerFront + finish)).toMatchObject({ hour: 168, losses: end.losses, fade: 1 })
  expect(historyAt(rows, halfwayTime)).toEqual(halfway)
})

test('renamed sides retain their counters, missing prices and gaps never become observed zeros', () => {
  const before = side(9, { estimated_losses: 3, air_gaps: 1, loss_aircraft: 5, loss_unpriced_ground_ic: 4 })
  const after = side(20, {
    estimated_losses: 8,
    air_gaps: 1,
    loss_aircraft: 8,
    loss_unpriced_ground_ic: 7,
    loss_ground_ic: 6,
  })
  const b = side(3, { loss_ground_ic: 0, loss_logistics_ic: 0, loss_aircraft: 0 })
  const r = repo({
    2: track(
      [1, 1, { X: before, Y: b }],
      [
        2,
        1,
        {
          Y: side(6, {
            loss_ground_ic: 3,
            loss_logistics_ic: 3,
            estimated_losses: 1,
            air_gaps: 1,
            loss_aircraft: 0,
          }),
          Z: after,
        },
      ],
      [3, 1, { Z: side(100, { loss_unpriced_ground_ic: 5, air_gaps: 2, loss_aircraft: 12 }), Y: side(10) }],
    ),
  })
  const [start, middle, end] = frontHistories(r, scene, [[2, 'local']])[0].samples
  expect(start.losses[1][0].value).toBe(0)
  expect(middle.codes).toEqual(['Z', 'Y'])
  expect(middle.losses.map((p) => p[0])).toEqual([
    { value: 11, sign: '≈' },
    { value: 6, sign: '≥' },
    { value: 3, sign: '' },
  ])
  expect(middle.losses[1][1]).toEqual({ value: 3, sign: '≥' })
  expect(middle.losses[2][1].value).toBeNull()
  expect(end.losses[1].map((p) => p.value)).toEqual([null, null])
  expect(end.losses[2][0]).toEqual({ value: 7, sign: '≥' })
  expect(end.battles).toBeNull()
})

test('theatre framing uses the inherited shape, wraps across the seam and excludes later moves', () => {
  const r = repo({
    1: track(line(1, side(1), side(5)), line(2, side(5), side(6)), line(3, side(9), side(8))),
  })
  const [row] = frontHistories(r, { from: 2, to: 3 })
  const geo = {
    atlas: { width: 1000, height: 500 },
    prov: [
      [0, 500, 40, 0],
      [1, 930, 200, 1],
      [2, 960, 220, 1],
      [3, 40, 250, 2],
      [4, 70, 220, 3],
    ],
    labels: { states: { 1: 'West', 2: 'East' } },
    frontLines: {
      1: [
        [1, [[10, 1, 2]]],
        [3, [[12, 3, 4]]],
        [4, [[20, 0, 3]]],
      ],
    },
  } as unknown as Replay
  const { view, title } = theatre(geo, row, [])
  expect(title).toBe('West · East')
  expect(view[0]).toBe(0)
  expect(view[1]).toBe(225)
  expect(view[2]).toBeCloseTo((670 - 92) / 140)
  geo.frontLines = {}
  expect(theatre(geo, row, [[0, 1, 2]]).title).toBe('West')
})

test('show major contributors by soldier-hours on the actual side and respect the distance cutoff', () => {
  const r = repo({ 1: track(...[2, 3, 4].map((i) => line(i, side(50), side(20)))) })
  r.radius = 1000
  r.plan = {
    spans: {
      A: [
        [1, 2, 'F:A'],
        [3, 4, 'F:B'],
      ],
    },
  } as Replay['plan']
  r.series.postings = [
    [0, 5, 'X', 'A', 0, 1, 999, 1, 1000],
    [2, 4, 'Y', 'F:A', 0, 1, 0, 1, 500],
    [3, 5, 'Z', 'F:A', 0, 1, 0, 1, 2000],
    [1, 3, 'FAR', 'F:A', 0, 1, 1001, 1, 90000],
    [1, 3, 'OTHER', 'F:A', 0, 3, 0, 1, 90000],
    [1, 3, 'SMALL', 'F:B', 0, 1, 0, 1, 1],
  ] as typeof r.series.postings
  const [row] = frontHistories(r, scene)
  expect(participants(r, row)).toEqual([
    [
      { tag: 'X', first: 24, hours: 48000 },
      { tag: 'Y', first: 72, hours: 48000 },
    ],
    [{ tag: 'X', first: 72, hours: 96000 }],
  ])
})

test('PvP cuts exclude bot days from the table, peaks, totals, weekly metrics, flags and playback', () => {
  const tally = (n: number, estimated = 0) =>
    side(n, {
      front_battles: n,
      estimated_losses: estimated,
      loss_ground_ic: 2 * n,
      loss_aircraft: n / 2,
      week_casualties: 123,
      org_damage: 17,
      soldiers: n === 90 ? 10000 : 50,
    })
  const data = repo({
    1: track(
      line(1, tally(10), tally(13)),
      line(2, tally(20, 2), tally(15)),
      line(3, tally(90, 2), tally(60, 1)),
      line(4, tally(94, 2), tally(67, 1)),
      line(5, tally(99, 2), tally(70, 1)),
    ),
    2: track(line(2, tally(1000000), tally(1))),
  })
  data.clock = [0, 24, 720, 744, 888]
  const periods = {
    1: [
      { from: 2, to: 2, players: ['A', 'B'] },
      { from: 4, to: 5, players: ['A', 'C'] },
    ],
  }
  const rows = frontHistories(data, scene, undefined, undefined, periods)
  expect(rows.map((r) => r.track)).toEqual([1])
  const [row] = rows
  expect(row.peakMen).toEqual([50, 50])
  expect(row.hours).toEqual([24, 744, 888])
  expect(row.samples.map((s) => s.n)).toEqual([2, 4, 5])
  expect(row.samples.map((s) => s.battles)).toEqual([10, 14, 19])
  expect(row.samples.map((s) => s.values.week_casualties[0].value)).toEqual([null, null, 123])
  expect(row.samples.map((s) => s.values.org_damage[0].value)).toEqual([null, null, 17])
  const end = historyAt(rows, finish)
  expect(end.losses.map((pair) => pair.map((r) => r.value))).toEqual([
    [19, 12],
    [38, 24],
    [9.5, 6],
  ])
  expect(fronts(data, scene as Scene, [[1, 'North']], periods)).toEqual([
    { name: 'North', values: [19, 12], estimated: [true, false] },
  ])
  for (let tick = 0; tick <= 120; tick++) {
    const { hour } = historyAt(rows, tick / 10)
    expect(hour === 24 || (hour >= 744 && hour <= 888)).toBeTruthy()
  }
  data.radius = 1000
  data.series.postings = [
    [0, 5, 'A', 'F:A', 0, 1, 0, 1, 100],
    [0, 5, 'BOT', 'F:B', 0, 1, 0, 1, 10000],
    [0, 5, 'C', 'F:B', 0, 1, 0, 1, 100],
    [0, 5, 'B', 'F:B', 0, 1, 0, 1, 100],
  ] as typeof data.series.postings
  expect(participants(data, row).map((group) => group.map((v) => v.tag))).toEqual([['A'], ['B', 'C']])
  expect(() => frontHistories(data, scene, [[2, 'Bot']], undefined, periods)).toThrow(/front/)
  expect(() => fronts(data, scene as Scene, [[2, 'Bot']], periods)).toThrow(/front/)
})

test('supply follows divisions and holds the final cross-section through the pause', () => {
  const stock = (supply_need: number, supply_met: number) =>
    side(0, { divisions: 1, supply_need, supply_met })
  const full = stock(1, 1),
    short = stock(3, 0)
  const r = repo({
    1: track(
      line(1, full, short),
      [2, 10, { 'F:A': short, 'F:B': full }],
      line(3, stock(999, 999), stock(999, 0)),
      line(4, full, short),
      line(5, full, short),
    ),
  })
  const periods = {
    1: [
      { from: 1, to: 2, players: [] },
      { from: 4, to: 5, players: [] },
    ],
  }
  const rows = frontHistories(r, scene, [[1, 'S']], undefined, periods)
  expect(rows[0].samples.map((s) => s.n)).toEqual([1, 2, 4, 5])
  const moving = frontHistories(r, { from: 1, to: 2 }, [[1, 'S']])
  for (const v of historyAt(moving, (finish + 0.85) / 2).values.supply_ratio) expect(v.value).toBeCloseTo(25)
  expect(historyAt(rows, finish).values.supply_ratio.map((v) => v.value)).toEqual([100, 0])
  expect(historyAt(rows, 11).values.supply_ratio.map((v) => v.value)).toEqual([100, 0])
  expect(rows[0].maxima.supply_ratio).toBe(100)
  expect(fronts(r, scene as Scene, [[1, 'S']], periods)[0]).not.toHaveProperty('supply')
  short.supply_gap = 1
  const gaps = frontHistories(r, scene, [[1, 'S']], undefined, periods)
  expect(historyAt(gaps, 11).values.supply_ratio.map((v) => v.value)).toEqual([100, null])
})
