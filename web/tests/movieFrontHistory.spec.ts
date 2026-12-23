import { test, expect } from '@playwright/test'
import { frontHistories, historyAt, participants, secondsPerFront, theatre } from '../movie/frontHistory'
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

test('select earlier and ongoing fronts from the whole interval, including a short mobilisation and independent wars', () => {
  const troops = (soldiers: number) => side(0, { soldiers })
  const r = repo({
    1: track(line(5, side(970, { soldiers: 1000 }), side(10, { soldiers: 1000 }))),
    2: track([2, 2, { X: side(10), Y: side() }]),
    3: track(line(3, side(5, { loss_aircraft: 1 }), side())),
    4: track(line(4, side(1, { loss_ground_ic: 800 }), side())),
    5: track(line(2, side(1, { front_battles: 10 }), side(1, { front_battles: 10 }))),
    6: track(line(3, troops(20), troops(0)), line(4, troops(0), troops(0))),
    7: track(line(4, troops(50), troops(70))),
    8: track(line(3, side(1, { soldiers: 100000 }), side(1, { soldiers: 49 }))),
    9: track(line(6, side(999999), side(999999))),
  })
  const rows = frontHistories(r, scene)
  expect(rows.map((r) => r.track)).toEqual([5, 2, 3, 6, 7, 4, 1])
  expect(rows.filter((r) => r.active).map((r) => r.track)).toEqual([1])
  expect(rows[1].samples[0].codes).toEqual(['X', 'Y'])
  expect(historyAt(rows, secondsPerFront).hour).toBe(24)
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
  const end = historyAt(rows, 17)
  expect(end.hour).toBe(168)
  expect(end.battles).toBe(30)
  expect(end.codes).toEqual(['F:A', 'F:B'])
  expect(end.losses.map((pair) => pair.map((r) => r.value))).toEqual([
    [30, 14],
    [60, 28],
    [15, 7],
  ])
  expect(end.losses[0][0].sign).toBe('')
  const halfway = historyAt(rows, secondsPerFront + 3.475)
  expect(halfway.hour).toBeCloseTo(96)
  expect(halfway.losses[0][0].value).toBeCloseTo(25.5)
  expect(historyAt(rows, 16)).toMatchObject({ hour: 168, losses: end.losses, fade: 1 })
  expect(historyAt(rows, secondsPerFront + 3.475)).toEqual(halfway)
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
  expect(view[2]).toBeGreaterThan(3)
  expect(view[2]).toBeLessThan(4)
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
