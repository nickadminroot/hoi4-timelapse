import { expect, test } from '@playwright/test'
import { frontHistories } from '../movie/frontHistory'
import { incidents, keyPositions, positions, type HistorySource } from '../movie/staticFrontData'
import { extent, projection, shifts, smoothLine, transferred } from '../movie/staticFrontMap'
import { staticFrontSize } from '../movie/staticFront'
import type { Occurrence, Replay } from '../src/data'
import type { Pocket } from '../src/episodes'

function replay(events: Occurrence[] = []) {
  const clock = [0, 12, 37, 97, 99, 148, 201]
  const points = clock.map((_, i) => [i + 1, 100, { A: { soldiers: 400 }, B: { soldiers: 300 } }])
  return {
    clock,
    meta: { frames: clock.map(() => ({ run: 1 })), events },
    series: { fronts: { 3: { points }, 4: { points } } },
    frontLines: {
      3: [
        [1, [[1, 1, 2]]],
        [3, [[2, 2, 3]]],
        [4, [[3, 3, 4]]],
        [7, [[4, 3, 5]]],
      ],
      4: [[1, [[10, 11, 12]]]],
    },
    atlas: {
      width: 100,
      height: 100,
      borders: { 1: [98, 49, 99, 49], 2: [99, 50, 0, 50], 3: [1, 51, 2, 51], 4: [1, 52, 1, 55] },
    },
    prov: {
      1: [1, 98, 48],
      2: [2, 99, 49],
      3: [3, 0, 50],
      4: [4, 1, 51],
      5: [5, 1, 54],
      11: [11, 27, 34],
      12: [12, 27, 35],
    },
  } as unknown as HistorySource
}
function rowOf(repo: HistorySource, from = 1, to = 7) {
  return frontHistories(repo, { from, to }, [[3, 'Test']])[0]
}
function occurrence(ids: number[], n = 1, province = 2) {
  const ep: Pocket = {
    type: 'pocket',
    reason: 'destroyed',
    end: 6,
    lost: ids.length,
    out: 0,
    unknown: 0,
    roster: ids.map((id) => ({ id, first: n, tag: 'ABC', until: 6, status: 'lost' })),
    samples: [{ frame: n, province, count: ids.length, ring: false, people: 800, lost: 0 }],
  }
  return {
    frame: n,
    province,
    kind: 'pocket',
    importance: 1,
    a: 'A',
    b: 'B',
    front: null,
    value: ids.length,
    episode: ep,
  }
}

test('inherits sparse positions at real saves, keeps both ends and never bridges cuts', async () => {
  const repo = replay()
  const row = frontHistories(repo, { from: 2, to: 7 }, [[3, 'Test']], undefined, {
    3: [
      { from: 2, to: 2, players: [] },
      { from: 5, to: 7, players: [] },
    ],
  })[0]
  const all = positions(row, repo)
  expect(all.map((p) => [p.n, p.span, p.edges[0][0]])).toEqual([
    [2, 0, 1],
    [5, 1, 3],
    [6, 1, 3],
    [7, 1, 4],
  ])
  const steps = keyPositions(row, all)
  expect(steps.map((p) => p.n)).toEqual([2, 5, 7])
  expect(steps.map((p) => row.hours[p.i])).toEqual([12, 99, 201])
  await expect(
    shifts(
      repo as Replay,
      row,
      projection(repo as Replay, extent(repo, steps, [])!, 600, 700),
      steps.slice(0, 2),
    ),
  ).resolves.toEqual([])
  expect(staticFrontSize(row, repo)[1]).toBeGreaterThan(1080)
  expect(structuredClone(row).title).toBe('Test')
})

test('dateline bounds and segments stay local, repeated and single saves are valid', () => {
  const repo = replay(),
    row = rowOf(repo),
    steps = positions(row, repo)
  const bounds = extent(repo, steps, [])!
  expect(bounds).toMatchObject({ x: 0, w: 4, h: 6 })
  const map = projection(repo as Replay, bounds, 1000, 800)
  expect(map.segments(2)[0]).toMatchObject({ a: { x: 478 }, b: { x: 500 } })
  expect(keyPositions(row, steps.slice(0, 2)).map((s) => s.n)).toEqual([1, 2])
  expect(keyPositions(row, steps.slice(0, 1)).map((s) => s.n)).toEqual([1])
})

test('arrows need continuous, same-direction territorial change', () => {
  const map = { pixel: ({ x }: { x: number }) => Math.floor(x), view: [0, 0, 1] as [number, number, number] }
  const a = { x: 0, y: 3 },
    b = { x: 200, y: 3 }
  expect(transferred(map, a, b, () => -1)).toBe(true)
  expect(transferred(map, a, b, (id) => (id === 112 ? 0 : 1))).toBe(false)
  expect(transferred(map, a, b, (id) => (id === 150 ? -1 : 1))).toBe(false)
})

test('dates the actual ring, retains a nested group and removes duplicate rosters', () => {
  const group = occurrence([1, 2, 3, 4])
  group.episode.samples.push({ frame: 3, province: 3, count: 3, ring: true, people: 200, lost: 1 })
  const copy = occurrence([4, 1, 2, 3], 3, 3)
  copy.episode.samples[0].ring = true
  const nested = occurrence([1, 2], 3, 3)
  nested.episode.end = 4
  const other = occurrence([7], 1, 11)
  const repo = replay([other, nested, copy, group]),
    row = rowOf(repo)
  const events = incidents(repo, row, positions(row, repo))
  expect(events).toHaveLength(2)
  expect(events[0]).toMatchObject({
    count: 3,
    total: 4,
    lost: 4,
    type: 'ring',
    sample: { frame: 3, province: 3 },
  })
  expect(events[1]).toMatchObject({ parent: 1, count: 2, type: 'land' })
})

test('does not import later losses or forces into an earlier period', () => {
  const group = occurrence([1, 2, 3])
  group.episode.samples.push({ frame: 5, province: 3, count: 8, ring: true, people: 800, lost: 2 })
  const repo = replay([group]),
    row = rowOf(repo, 1, 3)
  expect(incidents(repo, row, positions(row, repo))[0]).toMatchObject({
    reason: 'cut',
    lost: 0,
    count: 3,
    type: 'land',
    remaining: 3,
  })
})

test('between-save detections use the estimated roster and distinguish outcomes', () => {
  const e = occurrence([1, 2, 3, 4], 2)
  Object.assign(e.episode, { reason: 'uncertain', end: 2, lost: 1, out: 2, unknown: 1 })
  e.episode.samples[0].count = 0
  const repo = replay([e]),
    row = rowOf(repo)
  expect(incidents(repo, row, positions(row, repo))[0]).toMatchObject({
    type: 'inferred',
    count: 4,
    lost: 1,
    out: 2,
    unknown: 1,
    reason: 'uncertain',
  })
})

test('arrows are anchored to both source borders and exclude an unrelated nearby section', async () => {
  const repo = replay() as Replay
  const row = rowOf(repo)
  const steps = positions(row, repo)
    .slice(0, 3)
    .filter((s) => s.n !== 2)
  // The middle province changes from A to B. Its two neighbours retain
  // control and the two corresponding contacts are 90 screen pixels apart.
  const a = [0, 2, 1, 1],
    b = [0, 2, 2, 1]
  Object.assign(repo, {
    codes: ['', 'A', 'B'],
    fetch: async () => {},
    at: (hour: number) => ({
      left: { data: { nations: {} }, stamp: { frame: hour ? 3 : 1 }, controller: hour ? b : a },
    }),
  })
  for (const id of [1, 2, 3]) repo.prov[id][5] = 1
  const map = {
    w: 640,
    h: 800,
    view: [0, 0, 10] as [number, number, number],
    pixel: ({ x }: { x: number }) => (x < 120 ? 1 : x < 210 ? 2 : 3),
    province: () => ({ x: 0, y: 0 }),
    segments: (edge: number) => {
      const x = edge === 1 ? 120 : 210
      return [{ a: { x, y: 40 }, b: { x, y: 80 } }]
    },
  }
  expect(await shifts(repo, row, map, steps)).toEqual([
    { a: { x: 120, y: 60 }, b: { x: 210, y: 60 }, index: 1 },
  ])
  b[3] = 2
  expect(await shifts(repo, row, map, steps)).toEqual([])
})

test('does not transfer an episode to a second front after the first contact has disappeared', () => {
  const e = occurrence([2, 3], 1, 11)
  e.episode.samples.push({ frame: 3, province: 3, count: 2, ring: true, people: 200, lost: 0 })
  const repo = replay([e]),
    row = rowOf(repo)
  expect(incidents(repo, row, positions(row, repo))).toEqual([])
})

test('smooths raster stairs between fixed junctions and preserves small closed pockets', () => {
  const points = Array.from({ length: 41 }, (_, i) => ({ x: Math.ceil(i / 2) * 3, y: Math.floor(i / 2) * 3 }))
  const controls = smoothLine(points, false, 5)
  expect(controls[0]).toEqual(points[0])
  expect(controls.at(-1)).toEqual(points.at(-1))
  for (const [i, p] of controls.slice(1).entries()) {
    expect(p.x).toBeGreaterThan(controls[i].x)
    expect(p.y).toBeGreaterThan(controls[i].y)
    expect(Math.abs(p.x - p.y)).toBeLessThan(3)
  }
  const loop = smoothLine(
    [
      { x: 0, y: 0 },
      { x: 6, y: 0 },
      { x: 6, y: 6 },
      { x: 0, y: 6 },
      { x: 0, y: 0 },
    ],
    true,
    10,
  )
  expect(Math.min(...loop.map((p) => p.x))).toBeLessThan(1)
  expect(Math.max(...loop.map((p) => p.y))).toBeGreaterThan(5)
})
