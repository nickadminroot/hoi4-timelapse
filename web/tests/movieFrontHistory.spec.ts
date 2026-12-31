import { test, expect } from '@playwright/test'
import { contactCounts } from '../movie/frontContacts'
import type { Incident } from '../movie/staticFrontData'
import type { Deployments } from '../movie/theatreForces'
import type { Snapshot } from '../src/data'
import { fronts } from '../movie/finaleData'
import { amount, drawFrontPage, lossTotal, type FrontFrame } from '../movie/frontPage'
import { drawSummary } from '../movie/staticFrontSummary'
import { msg } from '../src/i18n'
import type { Scene } from '../movie/scene'
import {
  finish,
  frontHistories,
  historyAt,
  participants,
  secondsPerFront,
  theatre,
  type FrontCounts,
  type FrontStock,
} from '../movie/frontHistory'
import type { Counts, Replay, Track } from '../src/data'

const scene = { from: 1, to: 5 }
// Deliberately omit unrecorded counters to model sparse historical saves.
const side = (losses = 0, extra: Record<string, number> = {}) =>
  ({ front_losses: losses, ...extra }) as unknown as Counts
const track = (...points: Track['points']): Track => ({ a: 'F:A', b: 'F:B', points })
const line = (n: number, a: Counts, b: Counts): Track['points'][number] => [n, 10, { 'F:B': b, 'F:A': a }]
const repo = (fronts: Record<number, Track>, spans?: NonNullable<Replay['plan']>['spans']) =>
  ({
    clock: [0, 24, 72, 168, 192, 240],
    meta: { frames: [1, 1, 1, 1, 1, 2].map((run) => ({ run })) },
    series: { fronts },
    plan: spans && { spans, anchor: 'AA', actors: Object.keys(spans), conflicts: [] },
  }) as Replay

test('pick large fronts by peak simultaneous forces and by cumulative human and ground IC losses', () => {
  const troops = (soldiers: number) => side(0, { soldiers })
  const r = repo({
    1: track(line(5, side(970), side(10))),
    2: track([2, 2, { X: side(10), Y: side() }]),
    3: track(line(3, side(5, { loss_air_ic: 2000 }), side())),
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
      week_air_ic: n / 10,
      week_aircraft: n * 5,
    })
  const r = repo(
    {
      1: track(
        line(2, west(10), side(0)),
        line(4, west(30), side(1, { week_unpriced_ground_ic: 2, week_ground_ic: 25 })),
      ),
    },
    { AA: [[1, 5, 'F:A']], BB: [[1, 5, 'F:B']] },
  )
  const rows = frontHistories(r, { from: 2, to: 4 }, undefined, {
    1: { 2: { BB: [0, 1], AA: [10, 0] }, 4: { AA: [50, 0], BB: [25, 5] } },
  })
  const start = historyAt(rows, 0)
  expect(start.values.week_casualties[0].value).toBe(10)
  expect(start.values.front_losses[0].value).toBe(0)
  expect(start.values.issued_ic[1].value).toBeNull()
  const middle = historyAt(rows, (finish + 0.85) / 2)
  expect(middle.values.issued_ic[0].value).toBeCloseTo(30)
  expect(middle.values.issued_ic[0].sign).toBe('≈')
  expect(middle.values.issued_ic[1].value).toBeNull()
  expect(middle.values.str_damage[0].value).toBeCloseTo(5)
  expect(middle.values.org_damage[0].value).toBeCloseTo(10)
  expect(middle.values.week_air_ic[0].value).toBeCloseTo(2)
  expect(middle.row.maxima).toMatchObject({
    soldiers: 300,
    week_casualties: 30,
    week_ground_ic: 60,
    week_air_ic: 3,
  })
  const end = historyAt(rows, finish)
  expect(end.values.issued_ic[1]).toEqual({ value: 25, sign: '≥' })
  expect(end.values.week_ground_ic[1]).toEqual({ value: 25, sign: '≥' })
  expect(end.values.tanks[0].value).toBeNull()
})

test('front prices follow the original side and interpolate independently of the number in service', () => {
  const a = side(1, { field_artillery: 12, tanks: 8, planes: 6 })
  const b = side(3, { field_artillery: 8, tanks: 12, planes: 9 })
  const r = repo({ 1: track(line(1, a, b), line(2, a, b)) }, { AA: [[1, 2, 'F:A']], BB: [[1, 2, 'F:B']] })
  const rows = frontHistories(r, scene, [[1, 'West']], {
    1: {
      1: { BB: [900, 0, 60, 0, 180, 0, 90, 0], AA: [700, 0, 90, 0, 240, 0, 60, 0] },
      2: { AA: [800, 1, 30, 1, 480, 0, 0, 6], BB: [900, 0] },
    },
  })
  const first = historyAt(rows, 0).values
  expect(first.field_artillery_ic.map((v) => v.value)).toEqual([90, 60])
  expect(first.tanks_ic.map((v) => v.value)).toEqual([240, 180])
  expect(first.planes_ic.map((v) => v.value)).toEqual([60, 90])
  const mid = historyAt(rows, (finish + 0.85) / 2).values
  expect(mid.tanks_ic[0].value).toBeCloseTo(360)
  expect(mid.tanks_ic[1].value).toBeNull()
  expect(mid.planes_ic[0].value).toBeNull()
  expect(mid.tanks[0].value).toBe(8)
  expect(mid.field_artillery_ic[0].sign).toBe('≥')
  const end = historyAt(rows, finish).values
  expect(end.planes[0].value).toBe(6)
  expect(end.planes_ic[0].value).toBeNull()
  expect(end.issued_ic[1].value).toBe(900)
  for (const key of ['field_artillery', 'tanks', 'planes']) {
    expect(end[key][1].value).toBe(b[key])
    expect(end[key + '_ic'][1].value).toBeNull()
  }
})

test('unpriced aircraft and missing air IC are kept distinct from observed zero losses', () => {
  const before = side(0, { loss_unpriced_air_ic: 1, loss_aircraft: 1 })
  const priced = side(2, {
    loss_air_ic: 90,
    loss_unpriced_air_ic: 1,
    week_air_ic: 90,
    week_unpriced_air_ic: 1,
  })
  const partial = side(3, { loss_air_ic: 120, loss_unpriced_air_ic: 2, week_unpriced_air_ic: 1 })
  const old = side(1, { week_aircraft: 80, loss_aircraft: 100 })
  const r = repo({ 1: track(line(1, before, old), line(2, priced, old), line(3, partial, old)) })
  const [start, mid, last] = frontHistories(r, scene, [[1, 'Front']])[0].samples
  expect(start.values.loss_air_ic[0].value).toBe(0)
  expect(mid.values.loss_air_ic[0]).toEqual({ value: 90, sign: '' })
  expect(mid.values.week_air_ic[0]).toEqual({ value: 90, sign: '≥' })
  expect(last.values.loss_air_ic[0]).toEqual({ value: 120, sign: '≥' })
  expect(last.values.week_air_ic.map((v) => v.value)).toEqual([null, null])
  expect(last.values.loss_air_ic[1].value).toBeNull()
})

test('a cut subtracts its left endpoint once and keeps a closed line at its last real save', () => {
  const tally = (n: number) =>
    side(n, { front_battles: n, loss_ground_ic: n * 2, loss_air_ic: n / 2, estimated_losses: 5 })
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
  expect(rows[0].samples[0].values.front_losses[1].value).toBe(50)
  const end = historyAt(rows, secondsPerFront + finish + 1)
  expect(end.hour).toBe(168)
  expect(end.battles).toBe(30)
  expect(end.codes).toEqual(['F:A', 'F:B'])
  expect(
    [end.values.front_losses, end.values.loss_ground_ic, end.values.loss_air_ic].map((pair) =>
      pair.map((r) => r.value),
    ),
  ).toEqual([
    [30, 14],
    [60, 28],
    [15, 7],
  ])
  expect(end.values.front_losses[0].sign).toBe('')
  const halfwayTime = secondsPerFront + (0.85 + finish) / 2
  const halfway = historyAt(rows, halfwayTime)
  expect(halfway.hour).toBeCloseTo(96)
  expect(halfway.values.front_losses[0].value).toBeCloseTo(25.5)
  expect(historyAt(rows, secondsPerFront + finish)).toMatchObject({ hour: 168, values: end.values, fade: 1 })
  expect(historyAt(rows, halfwayTime)).toEqual(halfway)
})

test('renamed sides retain their counters, missing prices and gaps never become observed zeros', () => {
  const before = side(9, { estimated_losses: 3, air_gaps: 1, loss_air_ic: 5, loss_unpriced_ground_ic: 4 })
  const after = side(20, {
    estimated_losses: 8,
    air_gaps: 1,
    loss_air_ic: 8,
    loss_unpriced_ground_ic: 7,
    loss_ground_ic: 6,
  })
  const b = side(3, { loss_ground_ic: 0, loss_logistics_ic: 0, loss_air_ic: 0 })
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
            loss_air_ic: 0,
          }),
          Z: after,
        },
      ],
      [3, 1, { Z: side(100, { loss_unpriced_ground_ic: 5, air_gaps: 2, loss_air_ic: 12 }), Y: side(10) }],
    ),
  })
  const [start, middle, end] = frontHistories(r, scene, [[2, 'local']])[0].samples
  expect(start.values.loss_ground_ic[0].value).toBe(0)
  expect(middle.codes).toEqual(['Z', 'Y'])
  expect([
    middle.values.front_losses[0],
    middle.values.loss_ground_ic[0],
    middle.values.loss_air_ic[0],
  ]).toEqual([
    { value: 11, sign: '≈' },
    { value: 6, sign: '≥' },
    { value: 3, sign: '' },
  ])
  expect(middle.values.loss_ground_ic[1]).toEqual({ value: 3, sign: '≥' })
  expect(middle.values.loss_air_ic[1].value).toBeNull()
  expect(end.values.loss_ground_ic.map((p) => p.value)).toEqual([null, null])
  expect(end.values.loss_air_ic[0]).toEqual({ value: 7, sign: '≥' })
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
  expect(theatre({ ...geo, frontLines: {} }, row, [[0, 1, 2]]).title).toBe('West')
})

test('show major contributors by soldier-hours on the actual side and respect the distance cutoff', () => {
  const r = repo(
    { 1: track(...[2, 3, 4].map((i) => line(i, side(50), side(20)))) },
    {
      A: [
        [1, 2, 'F:A'],
        [3, 4, 'F:B'],
      ],
    },
  )
  r.radius = 1000
  r.series.postings = [
    [0, 5, 'X', 'A', 0, 1, 999, 1, 1000, 0, 0, 0],
    [2, 4, 'Y', 'F:A', 0, 1, 0, 1, 500, 0, 0, 0],
    [3, 5, 'Z', 'F:A', 0, 1, 0, 1, 2000, 0, 0, 0],
    [1, 3, 'FAR', 'F:A', 0, 1, 1001, 1, 90000, 0, 0, 0],
    [1, 3, 'OTHER', 'F:A', 0, 3, 0, 1, 90000, 0, 0, 0],
    [1, 3, 'SMALL', 'F:B', 0, 1, 0, 1, 1, 0, 0, 0],
  ]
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
      loss_air_ic: n / 2,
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
  expect(
    [end.values.front_losses, end.values.loss_ground_ic, end.values.loss_air_ic].map((pair) =>
      pair.map((r) => r.value),
    ),
  ).toEqual([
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
    [0, 5, 'A', 'F:A', 0, 1, 0, 1, 100, 0, 0, 0],
    [0, 5, 'BOT', 'F:B', 0, 1, 0, 1, 10000, 0, 0, 0],
    [0, 5, 'C', 'F:B', 0, 1, 0, 1, 100, 0, 0, 0],
    [0, 5, 'B', 'F:B', 0, 1, 0, 1, 100, 0, 0, 0],
  ]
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

// Run both canvas layouts against the same history and record the actual marks.
function marks(draw: (c: CanvasRenderingContext2D) => void) {
  const labels: { text: string; y: number; x: number; width: number }[] = [],
    bars: { y: number; width: number }[] = [],
    lines: number[][] = []
  class Path {
    ys: number[] = []
    moveTo(_x: number, y: number) {
      this.ys.push(y)
    }
    lineTo = this.moveTo
    closePath() {}
  }
  const c = new Proxy(
    {
      measureText: () => ({ width: 20 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      fillText: (text: string, x: number, y: number, width: number) => labels.push({ text, x, y, width }),
      fillRect: (_x: number, y: number, width: number) => bars.push({ y, width }),
      stroke: (path?: Path) => path?.ys.length && lines.push(path.ys),
    },
    { get: (obj, key) => Reflect.get(obj, key) ?? (() => {}) },
  ) as unknown as CanvasRenderingContext2D
  const original = globalThis.Path2D
  Reflect.set(globalThis, 'Path2D', Path)
  try {
    draw(c)
  } finally {
    if (original) globalThis.Path2D = original
    else Reflect.deleteProperty(globalThis, 'Path2D')
  }
  return {
    lines,
    labels,
    text: (y: number) => labels.filter((a) => a.y === y).map((a) => a.text),
    widths: (y: number) => bars.filter((a) => a.y === y).map((a) => Math.round(a.width)),
  }
}

test('contact counts and incident totals reserve separate space above the theatre map', () => {
  const r = repo({ 1: track(line(1, side(), side()), line(2, side(), side())) })
  r.meta.frames.forEach((f, i) => (f.hours = r.clock[i]))
  r.date = () => '1940-01-01 00:00'
  const frame: FrontFrame = {
    page: historyAt(frontHistories(r, scene, [[1, 'Front']]), finish),
    title: 'Front',
    map: {} as HTMLCanvasElement,
    sides: ['#aa0000', '#0000aa'].map((color) => ({ name: color, color, flags: [] })),
    contacts: { line: [329, 444], rings: 37, cutOff: 23, overruns: 6, losses: 40 },
  }
  const { labels } = marks((c) => drawFrontPage(c, r, frame))
  const count = labels.find((l) => l.text === '444')!
  const totals = labels.find((l) => l.text.includes('37') && l.text.includes('23'))!
  const overruns = labels.find((l) => l.text.includes(msg.overruns))!
  const journal = labels.find((l) => l.text.includes('40') && l.y === overruns.y)!
  expect(count.y).toBe(totals.y)
  expect(overruns.y - count.y).toBeGreaterThanOrEqual(24)
  for (const [left, right] of [[count, totals], [overruns, journal]])
    expect(right.x - right.width - (left.x + left.width)).toBeGreaterThanOrEqual(12)
})

test('film and PNG price ground stock and losses in IC but keep aircraft and type counts', () => {
  const army = (tanks: number, ic: number) =>
    side(0, {
      tanks,
      loss_aircraft: ic ? tanks : 0,
      week_aircraft: tanks,
      loss_air_ic: ic,
      week_air_ic: ic,
      loss_ground_ic: 43 + ic * 3,
      week_ground_ic: ic * 2,
    })
  const r = repo({ 1: track(line(1, army(2, 0), army(8, 0)), line(2, army(2, 90), army(8, 30))) })
  r.meta.frames.forEach((f, i) => (f.hours = r.clock[i]))
  r.date = () => '1940-01-01 00:00'
  const stock: FrontStock = {
    1: {
      1: { 'F:A': [800, 0, 0, 0, 40, 0, 0, 0], 'F:B': [800, 0, 0, 0, 40, 0, 0, 0] },
      2: { 'F:A': [800, 0, 0, 0, 120, 0, 0, 0], 'F:B': [800, 0, 0, 0, 40, 0, 0, 0] },
    },
  }
  const units: FrontCounts = {
    1: {
      1: { 'F:A': [12, 31, 0], 'F:B': [20, 2, 0] },
      2: { 'F:A': [14, 46, 7], 'F:B': [24, 33, 19] },
    },
  }
  const render = () => {
    const frame: FrontFrame = {
      page: historyAt(
        frontHistories(r, scene, [[1, 'Front']], stock, undefined, false, undefined, units),
        finish,
      ),
      title: 'Front',
      map: {} as HTMLCanvasElement,
      sides: ['#aa0000', '#0000aa'].map((color) => ({ name: color, color, flags: [] })),
    }
    return {
      film: marks((c) => drawFrontPage(c, r, frame)),
      png: marks((c) => drawSummary(c, r, frame, [], [], () => '1940')),
    }
  }
  const { film, png } = render()
  // At the last save 2 tanks cost 3 times as much as 8. The time average is 2:1.
  expect(film.text(369)).toEqual(['×3', '2', '8'])
  expect(film.widths(355)).toEqual([-207, -207, 207, 69])
  expect(film.text(283)).toEqual(['800', '800'])
  expect(png.text(252)).toEqual(['800', '800'])
  expect(png.text(400)).toEqual(['2', '8'])
  expect(png.widths(417)).toEqual([138, -69, 2])
  expect(png.lines).toContainEqual([408, 408, 376])
  const air = msg.aircraft + ' · ' + msg.lossesUnits
  expect(film.text(692)).toContain(air)
  expect(film.text(700)).toEqual(['2', '8'])
  // Stock, weekly debits and period deltas deliberately disagree with the piece counts.
  expect(film.text(638)).toContain(msg.equipmentIc)
  expect(film.text(646).slice(-2)).toEqual(['180', '60'])
  expect(film.widths(711)).toEqual([56, 167, 3])
  expect(film.text(819)).toEqual(expect.arrayContaining([msg.equipmentIc, '270', '90', air, '2', '8']))
  expect(png.text(863)).toContain(air)
  expect(png.text(869)).toEqual(['2', '8'])
  expect(png.text(787)).toContain(msg.equipmentIc)
  expect(png.text(793)).toEqual(['270', '90'])
  expect(png.text(1017)).toEqual(expect.arrayContaining([msg.equipmentIc, air]))
  expect(png.text(1016)).toEqual(expect.arrayContaining(['270', '90', '2', '8']))

  expect(png.text(1261)).toContain('3 ∶ 1')
  expect(png.text(1261).filter((s) => s === 'по IC')).toHaveLength(2)
  expect(film.text(1019).filter((s) => s === 'по IC')).toHaveLength(2)
  const west = r.series.fronts[1].points[1][2]['F:A']
  delete west.loss_ground_ic
  delete west.week_ground_ic
  const gap = render()
  expect(gap.film.text(646).slice(-2)).toEqual(['—', '60'])
  expect(gap.film.text(819).slice(4, 6)).toEqual(['—', '90'])
  expect(gap.png.text(793)).toEqual(['—', '90'])
  expect(gap.png.text(1016).slice(2, 4)).toEqual(['—', '90'])
  delete units[1][2]
  expect(render().png.text(1016).slice(2, 4)).toEqual(['—', '90'])
  for (const n of [1, 2]) stock[1][n] = { 'F:A': [800, 0], 'F:B': [800, 0] }
  const legacy = render()
  expect(legacy.film.text(369)).toEqual(['2', '8'])
  expect(legacy.film.widths(355)).toEqual([-207, 207]) // only the neutral background
  expect(legacy.png.text(400)).toEqual(['2', '8'])
  expect(legacy.png.widths(417)).toEqual([])
  expect(legacy.png.lines.some((ys) => ys.some((y) => y >= 376 && y <= 424))).toBe(false)
})

test('loss labels keep small debits and omit accuracy signs in both layouts', () => {
  expect(lossTotal({ value: 24353.8, sign: '≈' })).toBe('24 354')
  expect(lossTotal({ value: 24353.8, sign: '≥' })).toBe('24 353')
  expect(amount({ value: 0.0002, sign: '≈' })).toBe('0,0002')
  expect(amount({ value: 0.0000002, sign: '≥' })).toBe('—')
})

test('one film page counts only simultaneous forces and carries closed ledgers through the week', () => {
  const a = (soldiers: number, loss: number, need: number, met: number) =>
    side(loss, {
      soldiers,
      front_battles: loss,
      loss_ground_ic: loss * 10,
      supply_need: need,
      supply_met: met,
    })
  const r = repo({
    1: track(line(2, a(80, 3, 1, 0), side(2)), line(3, a(10, 5, 1, 1), side(3))),
    2: track(
      line(3, a(30, 7, 3, 1), side(5)),
      line(4, a(50, 9, 1, 1), side(6)),
      line(5, a(40, 12, 1, 1), side(9)),
    ),
  })
  const [row] = frontHistories(
    r,
    scene,
    [[[2, 1], 'Campaign']],
    {
      1: { 3: { 'F:A': [11, 0] } },
      2: { 3: { 'F:A': [14, 2] } },
    },
    undefined,
    false,
    {
      1: { 2: { 'F:A': [100, 50] }, 3: { 'F:A': [2, 1] } },
      2: { 3: { 'F:A': [6, 4] }, 4: { 'F:A': [8, 2] }, 5: { 'F:A': [10, 1] } },
    },
  )
  expect(row).toMatchObject({ first: 2, last: 5, title: 'Campaign', active: true, peakMen: [80, 0] })
  expect(row.samples.map((s) => s.tracks)).toEqual([[1], [2, 1], [2], [2]])
  const overlap = row.samples[1]
  expect(overlap.values.soldiers[0].value).toBe(40)
  expect(overlap.values.issued_ic[0]).toEqual({ value: 25, sign: '≥' })
  expect(overlap.values.supply_ratio[0].value).toBe(50)
  expect(row.samples[2].values.soldiers[0].value).toBe(50)
  expect(row.samples[2].values.org_damage[0].value).toBe(116)
  const end = historyAt([row], finish)
  expect(end.battles).toBe(17)
  expect(end.values.front_losses.map((v) => v.value)).toEqual([17, 12])
  expect(end.values.week_casualties[0].value).toBe(14)
  expect(end.values.week_ground_ic[0].value).toBe(140)
  expect(end.values.org_damage[0].value).toBe(26)
})

test('a group clips each line before summing and skips dates when none was selected', () => {
  const r = repo({
    1: track(line(1, side(100), side()), line(2, side(104), side()), line(3, side(600), side())),
    2: track(line(4, side(100), side()), line(5, side(106), side())),
  })
  const p = (n: number) => [{ from: n, to: n, players: ['AA', 'BB'] }]
  const periods = { 1: p(2), 2: p(5) }
  const [row] = frontHistories(r, scene, [[[1, 2], 'Joined']], undefined, periods)
  expect(row.hours).toEqual([24, 192])
  expect(row.playHours).toEqual([0, 24])
  expect(historyAt([row], 4).hour).toBe(24)
  expect(historyAt([row], finish).values.front_losses[0].value).toBe(10)
  expect(historyAt([row], finish).values.week_casualties[0].value).toBe(6)
  expect(
    frontHistories(r, scene, [[[1, 2], 'Joined']], undefined, periods, true).map((z) => z.track),
  ).toEqual([1, 2])
  expect(() =>
    frontHistories(r, scene, [
      [[1, 2], 'Joined'],
      [2, 'Again'],
    ]),
  ).toThrow(/duplicate/)
  expect(() => frontHistories(r, scene, [[[], 'Empty']])).toThrow(/Empty/)
})

test('a group aligns opposite slot orders, combines flags and frames the paths of both lines', () => {
  const r = repo({
    1: track([2, 1, { A: side(30), B: side(2) }]),
    2: track([2, 1, { B: side(4), A: side(1) }]),
    3: track([2, 1, { A: side(0), C: side(0) }]),
  })
  const [row] = frontHistories(r, scene, [[[1, 2], 'Theatre']])
  expect(row.samples[0].values.front_losses.map((v) => v.value)).toEqual([31, 6])
  expect(() => frontHistories(r, scene, [[[1, 3], 'Wrong']])).toThrow(/Incompatible/)
  const units = {
    radius: 1000,
    clock: r.clock,
    series: {
      postings: [
        [1, 2, 'AA', 'A', 0, 1, 0, 0, 100],
        [1, 2, 'BB', 'B', 0, 2, 0, 0, 80],
      ],
    },
    atlas: { width: 1000, height: 500 },
    labels: { states: {} },
    prov: [null, [1, 100, 250, 1], [2, 150, 250, 1], [3, 300, 250, 2], [4, 350, 250, 2]],
    frontLines: { 1: [[2, [[1, 1, 2]]]], 2: [[2, [[1, 3, 4]]]] },
  } as unknown as Replay
  expect(participants(units, row).map((group) => group.map((v) => v.tag))).toEqual([['AA'], ['BB']])
  expect(theatre(units, row, []).view[0]).toBe(225)
})

test('armour and gun labels follow the same revision inventory as the IC bars', () => {
  const narrow = side(0, { tanks: 4, field_artillery: 7 })
  const r = repo({ 1: track(line(2, narrow, side())) })
  const [row] = frontHistories(r, scene, [[1, 'Front']], {
    1: { 2: { 'F:A': [200, 1, 20, 0, 150, 1, 0, 0, 5, 12] } },
  })
  const { values } = historyAt([row], finish)
  expect(values.tanks[0].value).toBe(12)
  expect(values.tanks_ic[0]).toEqual({ value: 150, sign: '≥' })
  expect(values.field_artillery[0].value).toBe(5)
  expect(values.field_artillery_ic[0].value).toBe(20)
  expect(narrow.tanks).toBe(4)
})

test('theatre has its own dates, changing reserves and a continuous ledger between short lines', () => {
  const a = (soldiers: number) => ({
    soldiers,
    divisions: 1,
    supply_need: 100,
    supply_met: 50,
    supply_gap: 0,
    tags: { AA: soldiers },
    stock: [10, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3],
  })
  const pair = (men: number) => ({ 'F:A': a(men), 'F:B': a(40) })
  const deployments = Object.fromEntries(
    [1, 2, 3, 4, 5].map((n) => [
      n,
      {
        areas: { 7: pair(n * 100) },
        lines: n === 2 ? { 7: pair(7) } : n === 4 ? { 8: pair(8), 9: pair(9) } : {},
      },
    ]),
  ) as Deployments
  const fighting = (n: number) => line(n, side(n, { front_battles: 1 }), side(0, { front_battles: 1 }))
  const r = repo({ 7: track(fighting(2)), 8: track(fighting(4)), 9: track(fighting(4)) })
  const area = { tracks: [7, 8, 9], regions: [3], from: 1, to: 5 }
  const rows = frontHistories(
    r,
    scene,
    [[area, 'Coast']],
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    deployments,
  )
  const row = rows[0]
  expect(row.hours).toEqual([0, 24, 72, 168, 192])
  expect(row.playHours).toEqual(row.hours)
  expect(row.active).toBe(true)
  expect(row.samples.map((s) => s.tracks)).toEqual([[], [7], [], [8, 9], []])
  expect(row.samples.map((s) => s.values.soldiers[0].value)).toEqual([100, 207, 300, 417, 500])
  expect(row.samples.map((s) => s.values.tanks[0].value)).toEqual([1, 2, 1, 3, 1])
  expect(row.samples.map((s) => s.values.divisions[0].value)).toEqual([1, 2, 1, 3, 1])
  expect(row.samples.map((s) => s.values.front_losses[0].value)).toEqual([0, 2, 2, 10, 10])
  expect(row.samples.map((s) => s.values.week_casualties[0].value)).toEqual([0, 2, 2, 10, 8])
  expect(row.samples.map((s) => s.battles)).toEqual([0, 1, 1, 3, 3])
  expect(() => frontHistories(r, scene, [[area, 'Coast']])).toThrow(/Missing deployment/)
  // A visible line closes before the parser retires its id. Its assigned
  // troops stay in the theatre without adding any hidden battles.
  deployments[3].lines[7] = deployments[2].lines[7]
  const filtered = frontHistories(
    r,
    scene,
    [[area, 'Coast']],
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    deployments,
  )[0]
  expect(filtered.samples[2].values.soldiers[0].value).toBe(307)
  expect(filtered.samples[2].tracks).toEqual([])
  expect(filtered.samples[2].battles).toBe(1)
})

test('the contact counter includes each border stack once across adjacent sections and hides closed lines', () => {
  const snap = {
    tracks: new Map([
      [
        7,
        {
          id: 50,
          edges: [
            [10, 1, 2],
            [11, 1, 3],
          ],
        },
      ],
      [8, { id: 51, edges: [[12, 1, 4]] }],
    ]),
    data: {
      stacks: [
        [1, 'AA', 'A', 50, 3],
        [2, 'BB', 'B', 50, 5],
        [4, 'BB', 'B', 51, 1],
        [5, 'AA', 'A', 50, 90],
        [2, 'BB', 'B', 52, 17],
      ],
    },
  } as unknown as Snapshot
  expect(contactCounts(snap, [7, 8], ['A', 'B'], [], 1).line).toEqual([3, 6])
  expect(contactCounts(snap, [], ['A', 'B'], [], 1).line).toBeNull()
})

test('contact figures survive a closed line and count a later encirclement only when it forms', () => {
  const snap = { tracks: new Map() } as unknown as Snapshot
  const events = [
    { start: 2, type: 'land' },
    { start: 3, type: 'ring', ringStart: 5 },
    { start: 5, type: 'overrun' },
    { start: 5, type: 'loss', lost: 4 },
  ] as Incident[]
  const at = (frame: number) => contactCounts(snap, [], ['A', 'B'], events, frame)
  expect(at(1)).toEqual({ line: null, rings: 0, cutOff: 0, overruns: 0, losses: 0 })
  expect(at(4)).toEqual({ line: null, rings: 0, cutOff: 2, overruns: 0, losses: 0 })
  expect(at(5)).toEqual({ line: null, rings: 1, cutOff: 1, overruns: 1, losses: 4 })
})
