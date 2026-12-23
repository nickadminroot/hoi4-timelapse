import { expect, test } from '@playwright/test'
import { empty, type Front, type Replay, type Snapshot, type Stack } from '../src/data'
import { frontSummary, type FrontSpec } from '../movie/fronts'

const repo = {
  atlas: { width: 1000 },
  series: {},
  codes: ['', 'AAA', 'BBB'],
  prov: [[], [1, 20, 40], [2, 60, 80], [3, 100, 120], [4, 140, 160], [5, 990, 40]],
} as unknown as Replay
const spec: FrontSpec = {
  title: 'Both sectors',
  tracks: [10, 11, 10],
  sides: [
    { label: 'First', tag: 'AAA', near: [20, 40] },
    { label: 'Second', tag: 'BBB', near: [60, 80] },
  ],
}
function front(id: number, track: number, a: string, b: string, pa: number, pb: number): Front {
  return {
    id,
    track,
    a,
    b,
    length: 10,
    edges: [[id, pa, pb]],
    totals: {
      [a]: { ...empty, soldiers: 300, tanks: 4, field_artillery: 10, planes: 80 },
      [b]: { ...empty, soldiers: 100, tanks: 0, field_artillery: 2, planes: 20 },
    },
  }
}
function snapshot(fronts: Front[], side = 'AAA', stacks: Stack[] = [], run = 1) {
  return {
    stamp: { run },
    data: { nations: { AAA: [side], BBB: ['BBB'] }, stacks },
    tracks: new Map(fronts.map((f) => [f.track, f])),
    controller: Uint32Array.of(0, 1, 2, 1, 2, 1),
  } as unknown as Snapshot
}
function summary(left: Snapshot, right = left, t = 0, selection = spec) {
  return frontSummary(repo, { left, right, t, clock: 0 }, selection)
}

test('combine selected tracks once in film order, excluding other theatres and other opponents', () => {
  const s = snapshot(
    [
      front(8, 10, 'AAA', 'BBB', 1, 2),
      front(3, 11, 'BBB', 'AAA', 4, 3),
      front(1, 12, 'AAA', 'BBB', 1, 2),
      front(2, 13, 'AAA', 'CCC', 1, 2),
    ],
    'AAA',
    [
      // Air, army and reserves are already accounted for by Snapshot.regroup.
      [3, 'AAA', 'AAA', 8, 0, 0, 0, 0, 0, 1, 80, 0, 0, 0],
      [1, 'XXX', 'AAA', 8, 1, 300, 400, 4, 10, 0, 0, 0, 0, 1],
      [1, 'AAA', 'AAA', 0, 1, 100, 400, 4, 10, 0, 0, 0, 0, 5000],
    ],
  )
  expect(summary(s, s, 0, { ...spec, tracks: [...spec.tracks, 13] })).toMatchObject({
    title: spec.title,
    sides: [
      {
        tag: 'AAA',
        label: 'First',
        x: 20,
        y: 40,
        men: 400,
        values: { tanks: 4, field_artillery: 12, planes: 100 },
      },
      {
        tag: 'BBB',
        label: 'Second',
        x: 60,
        y: 80,
        men: 400,
        values: { tanks: 4, field_artillery: 12, planes: 100 },
      },
    ],
  })
})

test('the film comparison follows the matched camp for both a representative and explicit codes', () => {
  const s = snapshot([front(1, 10, 'F:B', 'F:A', 2, 1)], 'F:A')
  const selection: FrontSpec = { ...spec, sides: [spec.sides[0], { ...spec.sides[1], codes: ['F:B'] }] }
  expect(summary(s, s, 0, selection)?.sides).toMatchObject([
    { tag: 'AAA', camp: 'F:A' },
    { tag: 'BBB', camp: 'F:B' },
  ])
  expect(summary(snapshot([front(1, 10, 'AAA', 'BBB', 1, 2)]))?.sides[1].camp).toBeUndefined()
})

test('aggregate before interpolating a split, local renumbering and coalition change', () => {
  const a = snapshot([front(1, 10, 'AAA', 'BBB', 1, 2)])
  const b = snapshot([front(3, 10, 'BBB', 'F:7', 4, 3), front(1, 11, 'F:7', 'BBB', 3, 4)], 'F:7')
  expect(summary(a, b, 0.25)?.sides[0]).toMatchObject({
    x: 40,
    y: 60,
    men: 325,
    values: { tanks: 4, field_artillery: 10.5, planes: 85 },
  })
  expect(summary(a, b, 0.25)?.sides[1]).toMatchObject({
    x: 80,
    y: 100,
    men: 175,
    values: { tanks: 1, field_artillery: 4.5, planes: 40 },
  })
  expect(summary(a, b, 1)).toEqual(summary(b))
  expect(summary(a)?.sides[0].men).toBe(300)
  expect(summary(a, snapshot([...b.tracks.values()], 'F:7', [], 2), 0.5)).toEqual(summary(a))
})

test('distinguish zero, incomplete equipment, absent sides and unmeasured intervals', () => {
  const f = front(1, 10, 'AAA', 'BBB', 1, 2)
  const a = snapshot([f]),
    absent = snapshot([])
  expect(summary(absent, a, 0.5)).toBeNull()
  expect(summary(a, absent, 0.5)).toEqual(summary(a))
  expect(summary(a, absent, 1)).toBeNull()
  const g = front(2, 11, 'AAA', 'BBB', 3, 4)
  Reflect.deleteProperty(g.totals.AAA, 'planes')
  const b = snapshot([f, g])
  expect(summary(b)?.sides[0].values.planes).toBeNull()
  expect(summary(a, b, 0.5)?.sides[0].values.planes).toBeNull()
  expect(summary(a, b, 0)?.sides[0].values.planes).toBe(80)
  expect(summary(b)?.sides[1].values.tanks).toBe(0)
  delete g.totals.BBB
  expect(summary(b)).toBeNull()
})

test('explicit aliases can include multiple combat sides, never an ambiguous match', () => {
  const a = snapshot([front(1, 10, 'AAA', 'BBB', 1, 2), front(2, 11, 'CCC', 'BBB', 3, 2)])
  const selection: FrontSpec = {
    ...spec,
    sides: [{ ...spec.sides[0], codes: ['AAA', 'CCC'] }, spec.sides[1]],
  }
  expect(summary(a, a, 0, selection)?.sides[0].men).toBe(600)
  selection.sides[1] = selection.sides[0] = { ...spec.sides[0], codes: ['AAA', 'BBB', 'CCC'] }
  expect(summary(a, a, 0, selection)).toBeNull()
})

test('default anchor follows deployed troops, ignores planes and enemy soil, and crosses the seam locally', () => {
  const a = snapshot([front(1, 10, 'AAA', 'BBB', 1, 2)], 'AAA', [
    [3, 'XXX', 'AAA', 1, 1, 200, 200, 0, 0, 0, 0, 0, 0, 50],
    [2, 'AAA', 'AAA', 1, 1, 100, 100, 0, 0, 0, 0, 0, 0, 20],
    [1, 'AAA', 'AAA', 1, 0, 0, 0, 0, 0, 1, 80, 0, 0, 0],
  ])
  expect(
    summary(a, a, 0, { ...spec, sides: [{ tag: 'AAA', label: 'First' }, spec.sides[1]] })?.sides[0].x,
  ).toBe(100)
  const b = snapshot([front(2, 10, 'AAA', 'BBB', 5, 2)])
  expect(summary(a, b, 0.5)?.sides[0].x).toBe(5)
  expect(summary(a, b, 0.9)?.sides[0].x).toBe(993)
  expect(summary(b, a, 0.5)?.sides[0].x).toBe(5)
})

test('a third party only joins the sum after the corresponding coalition forms', () => {
  const common = front(4, 10, 'AAA', 'BBB', 1, 2)
  const before = snapshot([common, front(1, 11, 'AAA', 'CCC', 1, 4)])
  const after = snapshot([front(7, 10, 'F:9', 'AAA', 2, 1), front(3, 11, 'F:9', 'AAA', 4, 3)])
  const selection: FrontSpec = {
    ...spec,
    sides: [spec.sides[0], { ...spec.sides[1], codes: ['BBB', 'F:9'] }],
  }
  expect(summary(before, after, 0, selection)?.sides.map((s) => s.men)).toEqual([300, 100])
  expect(summary(before, after, 1, selection)?.sides.map((s) => s.men)).toEqual([200, 600])
  expect(summary(before, after, 0.5, selection)?.sides.map((s) => s.men)).toEqual([250, 350])
})

test('combine shared regions once, weight ratios by battalions and take the latest ten fights', () => {
  const a = front(1, 10, 'AAA', 'BBB', 1, 2),
    b = front(2, 11, 'AAA', 'BBB', 3, 4)
  a.regionStats = { AAA: [[7, 90, 3]] }
  b.regionStats = {
    AAA: [
      [7, 90, 3],
      [8, 60, 1],
    ],
  }
  a.recentLosses = { AAA: Array.from({ length: 10 }, (_, i) => [i, i]) }
  b.recentLosses = { AAA: [[15, 55]] }
  Object.assign(a.totals.AAA, {
    air_power: 90,
    planes_lost: 3,
    hardness_sum: 1,
    line_battalions: 2,
    front_losses: 45,
  })
  Object.assign(b.totals.AAA, {
    air_power: 150,
    planes_lost: 4,
    hardness_sum: 2,
    line_battalions: 8,
    front_losses: 55,
  })
  const r = {
    ...repo,
    series: {
      groundKeys: ['hardness_sum', 'line_battalions'],
      frontKeys: ['front_losses', 'loss_per_battle', 'air_power', 'planes_lost'],
    },
  } as Replay
  const left = snapshot([a, b])
  const selected = {
    ...spec,
    primary: 'front_losses',
    rows: ['hardness', 'planes_lost', 'air_power'],
    chart: 'loss_per_battle',
  }
  const sample = () => frontSummary(r, { left, right: left, t: 0, clock: 0 }, selected)?.sides[0].values
  expect(sample()).toMatchObject({
    hardness: 30,
    front_losses: 100,
    loss_per_battle: 10,
    air_power: 150,
    planes_lost: 4,
  })
  Reflect.deleteProperty(b.totals.AAA, 'planes_lost')
  b.regionStats.AAA[1][2] = null
  expect(sample()?.planes_lost).toBeNull()
})

test('retain losses but no troops from a closed sector, never borrow the future or another run', () => {
  const f = front(1, 10, 'AAA', 'BBB', 1, 2),
    g = front(3, 11, 'BBB', 'AAA', 4, 3)
  f.totals.AAA.loss_aircraft = 7
  g.totals.AAA.loss_aircraft = 3
  f.totals.AAA.front_losses = 30
  g.totals.AAA.front_losses = 80
  g.totals.BBB.front_losses = 40
  const r = {
    ...repo,
    series: {
      frontKeys: ['front_losses', 'loss_ground_ic', 'loss_aircraft'],
      fronts: { 11: { a: 'BBB', b: 'AAA', points: [[2, 10, g.totals]] } },
    },
    meta: { frames: [{ run: 1 }, { run: 1 }] },
  } as unknown as Replay
  const read = (i: number, run = 1) => {
    const left = Object.assign(snapshot([f], 'AAA', [], run), { i })
    return frontSummary(r, { left, right: left, clock: i, t: 0 }, { ...spec, tracks: [10, 11, 11] })?.sides[0]
  }
  expect(read(0)?.values.front_losses).toEqual(30)
  expect(read(2)).toMatchObject({ men: 300, values: { front_losses: 110, loss_aircraft: 10 } })
  expect(read(2, 2)?.values.front_losses).toEqual(30)
})

test('studio names the whole coalition and front unless the author supplies a label', () => {
  const left = snapshot([front(1, 10, 'F:A', 'BBB', 1, 2)], 'F:A')
  const r = { ...repo, name: (code: string) => 'Side ' + code, title: () => 'North' } as Replay
  const result = frontSummary(
    r,
    { left, right: left, t: 0, clock: 0 },
    { tracks: [10], sides: [{ tag: 'AAA' }, spec.sides[1]] },
  )
  expect(result).toMatchObject({ title: 'North', sides: [{ label: 'Side F:A' }, { label: 'Second' }] })
})

test('combined supply sums demand first, respects local swaps, missing coverage and forks', () => {
  const a = front(2, 10, 'AAA', 'BBB', 1, 2),
    b = front(3, 11, 'BBB', 'AAA', 4, 3)
  const data = { ...repo, series: { supply: [] } } as unknown as Replay
  const at = (left: Snapshot, right = left, t = 0) =>
    frontSummary(data, { left, right, t, clock: 0 }, spec)?.sides.map((s) => s.values.supply_ratio)
  Object.assign(a.totals.AAA, { divisions: 1, supply_need: 1, supply_met: 1 })
  Object.assign(b.totals.AAA, { divisions: 1, supply_need: 3, supply_met: 0 })
  const first = snapshot([a]),
    both = snapshot([a, b])
  expect(at(both)).toEqual([25, null])
  expect(at(first, both, 0.5)).toEqual([40, null])
  expect(at(first, snapshot([b], 'AAA', [], 2), 0.5)).toEqual([100, null])
  b.totals.AAA.supply_gap = 1
  expect(at(both)).toEqual([null, null])
})
