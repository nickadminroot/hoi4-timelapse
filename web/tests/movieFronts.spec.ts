import { expect, test } from '@playwright/test'
import { empty, type Front, type Replay, type Snapshot, type Stack } from '../src/data'
import { frontSummary, type FrontSpec } from '../movie/fronts'

const repo = {
  atlas: { width: 1000 },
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
  expect(summary(s, s, 0, { ...spec, tracks: [...spec.tracks, 13] })).toEqual({
    title: spec.title,
    sides: [
      { tag: 'AAA', label: 'First', x: 20, y: 40, men: 400, tanks: 4, guns: 12, planes: 100 },
      { tag: 'BBB', label: 'Second', x: 60, y: 80, men: 400, tanks: 4, guns: 12, planes: 100 },
    ],
  })
})

test('aggregate before interpolating a split, local renumbering and coalition change', () => {
  const a = snapshot([front(1, 10, 'AAA', 'BBB', 1, 2)])
  const b = snapshot([front(3, 10, 'BBB', 'F:7', 4, 3), front(1, 11, 'F:7', 'BBB', 3, 4)], 'F:7')
  expect(summary(a, b, 0.25)?.sides[0]).toMatchObject({
    x: 40,
    y: 60,
    men: 325,
    tanks: 4,
    guns: 10.5,
    planes: 85,
  })
  expect(summary(a, b, 0.25)?.sides[1]).toMatchObject({
    x: 80,
    y: 100,
    men: 175,
    tanks: 1,
    guns: 4.5,
    planes: 40,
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
  expect(summary(b)?.sides[0].planes).toBeNull()
  expect(summary(a, b, 0.5)?.sides[0].planes).toBeNull()
  expect(summary(a, b, 0)?.sides[0].planes).toBe(80)
  expect(summary(b)?.sides[1].tanks).toBe(0)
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
