import { expect, test } from '@playwright/test'
import { frontHistories } from '../movie/frontHistory'
import {
  incidentCountries,
  incidents,
  keyPositions,
  positions,
  type HistorySource,
} from '../movie/staticFrontData'
import { extent, projection, shifts, smoothLine, transferred } from '../movie/staticFrontMap'
import { incidentLayout, staticFrontSize } from '../movie/staticFront'
import { drawCountries, extraCountryHeight } from '../movie/staticFrontArt'
import { type Occurrence, Replay } from '../src/data'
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

test('dense theatres keep every event with its own map and numbered row', () => {
  const repo = replay(Array.from({ length: 99 }, (_, i) => occurrence([i + 1], (i % 4) + 1)))
  const row = rowOf(repo)
  const events = incidents(repo, row, positions(row, repo))
  expect(events).toHaveLength(99)
  expect(incidentLayout([], 2, 5).height).toBe(0)
  expect(incidentLayout(events.slice(0, 20), 2, 5).panels).toHaveLength(0)
  for (const n of [21, 27, 28, 29, 56, 99]) {
    const selection = events.slice(0, n)
    const { panels, cells, height } = incidentLayout(selection, 2, 5)
    expect(panels.flatMap((panel) => panel.items)).toEqual(selection)
    expect(new Set(cells.map(({ column, top }) => `${column}/${top}`)).size).toBe(n)
    for (const { first, column, top, items } of panels) {
      expect(items.length).toBeGreaterThan(0)
      expect(items.length).toBeLessThanOrEqual(14)
      expect(items[0]).toBe(events[first])
      const group = cells.slice(first, first + items.length)
      expect(group.every((cell) => cell.column === column && cell.top > top && cell.top < height)).toBe(true)
    }
  }
})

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

function flagRepo(events: Occurrence[]) {
  const repo = replay(events) as Replay
  const fetched: number[] = []
  Object.assign(repo, {
    flags: {
      flags: { OLD_red: 'early', NEW_blue: 'late', AAA: 'base', BBB: 'second', ROOT_blue: 'original' },
    },
    labels: { countries: { DDD: 'Deltaland', HOME: 'Homeland' } },
    flag: Replay.prototype.flag,
    nationalFlag: Replay.prototype.nationalFlag,
    name: Replay.prototype.name,
    fetch: async (i: number) => {
      fetched.push(i)
      if (i === 4) throw Error('Unavailable observation')
    },
    at: (hour: number) => {
      if (hour === repo.clock[4]) return null
      const early = hour === repo.clock[0]
      const nations = {
        AAA: ['A', 1, 0, 0, early ? 'OLD' : 'NEW', '', early ? 'red' : 'blue'],
        CCC: ['A', 1, 0, 0, '', 'ROOT', 'blue'],
        EEE: ['A', 1, 0, 0, '', 'HOME'],
      }
      return { left: { data: { nations } } }
    },
  })
  const flags = new Map(Object.values(repo.flags.flags!).map((src) => [src, { src } as HTMLImageElement]))
  return { repo, fetched, flags }
}

test('pocket flags follow the dated roster, cosmetic and ruling party, with original and name fallbacks', async () => {
  const ring = occurrence([1, 2, 3, 4, 5, 6, 7, 8])
  ring.episode.samples.push({ frame: 3, province: 3, count: 7, ring: true, people: 800, lost: 1 })
  const tags = ['AAA', 'BBB', 'CCC', 'AAA', 'DDD', 'EEE', 'FFF', 'GONE']
  ring.episode.roster.forEach((unit, i) => (unit.tag = tags[i]))
  ring.episode.roster[7].until = 3
  const early = occurrence([9])
  early.episode.roster[0].tag = 'AAA'
  const sameDate = occurrence([10], 3, 3)
  sameDate.episode.roster[0].tag = 'AAA'
  const { repo, fetched, flags } = flagRepo([ring, early, sameDate])
  const row = rowOf(repo)
  const events = incidents(repo, row, positions(row, repo))
  const marks = await incidentCountries(repo, events, flags)
  expect(marks.get(events[0])).toEqual([
    flags.get('late'),
    flags.get('second'),
    flags.get('original'),
    'Deltaland',
    'Homeland',
    'FFF',
  ])
  expect(marks.get(events[1])).toEqual([flags.get('early')])
  expect(marks.get(events[2])).toEqual([flags.get('late')])
  expect(fetched).toEqual([2, 0])
})

test('a missing snapshot or undecoded flag does not drop participants or abort a sheet', async () => {
  const e = occurrence([], 5, 3)
  const { repo, flags } = flagRepo([{ ...e, members: ['BBB', 'BBB', 'DDD', 'ZZZ'] }])
  const row = rowOf(repo)
  const events = incidents(repo, row, positions(row, repo))
  const marks = await incidentCountries(repo, events, flags)
  expect(marks.get(events[0])).toEqual([flags.get('second'), 'Deltaland', 'ZZZ'])
  expect((await incidentCountries(repo, events, new Map())).get(events[0])).toEqual([
    'BBB',
    'Deltaland',
    'ZZZ',
  ])
})

test('multinational pockets wrap at gallery size and leave space for outcomes, dates and losses', () => {
  for (const [width, across] of [
    [600, 3],
    [860, 5],
  ]) {
    const boxes: { x: number; y: number; w: number; h: number }[] = []
    const c = {
      save() {},
      restore() {},
      fillRect() {},
      drawImage: (_image: unknown, x: number, y: number, w: number, h: number) => boxes.push({ x, y, w, h }),
      measureText: () => ({ width: 900 }),
      fillText: (_name: string, x: number, y: number, w: number) => boxes.push({ x, y: y - 11, w, h: 22 }),
    } as unknown as CanvasRenderingContext2D
    const marks = Array.from({ length: 12 }, (_, i) =>
      i % 4 === 1 ? 'Long country name' : ({} as HTMLImageElement),
    )
    const used = drawCountries(c, marks, 0, 62, width, across)
    const detail = 90 + extraCountryHeight(marks.length, across)
    expect(boxes).toHaveLength(marks.length)
    expect(used + 16 + 330).toBeLessThanOrEqual(width)
    for (const [i, box] of boxes.entries()) {
      expect(box.y).toBeGreaterThan(24 + 19)
      expect(box.y + box.h).toBeLessThan(detail - 11)
      expect(box.x + box.w).toBeLessThanOrEqual(i < across ? used : width)
      if (i % across) expect(box.x).toBeGreaterThan(boxes[i - 1].x + boxes[i - 1].w)
      else if (i) expect(box.y).toBeGreaterThan(boxes[i - 1].y + boxes[i - 1].h)
      if (typeof marks[i] !== 'string') {
        expect(box.w).toBeGreaterThanOrEqual(44)
        expect(box.h).toBeGreaterThanOrEqual(28)
      }
    }
  }
})

test('the taller pocket in either column sets the sheet height once for the whole row', () => {
  const events = Array.from({ length: 16 }, () => ({ ...occurrence([]), members: ['AAA'] }))
  const repo = replay(events),
    row = rowOf(repo)
  const height = () => staticFrontSize(row, repo)[1]
  const base = height()
  events[1].members = Array.from({ length: 11 }, (_, i) => `T${i}`)
  expect(height()).toBe(base + extraCountryHeight(11, 5))
  events[0].members = events[1].members.slice(0, 7)
  expect(height()).toBe(base + extraCountryHeight(11, 5))
  events[2].members = events[0].members
  expect(height()).toBe(base + extraCountryHeight(11, 5) + extraCountryHeight(7, 5))
})

test('overruns remain distinct from their enclosing pocket and respect the front and clip', () => {
  const siege = occurrence([1, 2], 1, 2)
  const unit = { ...siege.episode.roster[0], tank: true, people: 800, province: 2, until: 3 }
  const e: Occurrence = {
    ...siege,
    frame: 3,
    kind: 'overrun',
    episode: {
      ...siege.episode,
      type: 'overrun',
      hours: 60799147,
      reason: 'overrun',
      end: 3,
      lost: 1,
      inPocket: 1,
      roster: [unit],
      nearby: [{ ...unit, id: 3, until: 2, hours: 60799128 }],
      samples: [{ ...siege.episode.samples[0], frame: 3, count: 0, lost: 1 }],
    },
  }
  const repo = replay([siege, e, { ...e, a: 'X' }])
  const all = rowOf(repo)
  const list = incidents(repo, all, positions(all, repo))
  expect(list.map((v) => v.type)).toEqual(['land', 'overrun'])
  expect(list[1].overrun).toEqual({
    date: '1940-07-17 19:00',
    inPocket: 1,
    area: 'Всего в районе ≈ 2 див. (2 танк.)',
  })
  const cut = rowOf(repo, 3)
  expect(incidents(repo, cut, positions(cut, repo)).find((v) => v.overrun)?.overrun?.area).toBe('')
})

test('a pocket already in progress when its sector enters a combined PvP sheet appears once', () => {
  const pocket = occurrence([1, 2], 1, 11)
  pocket.episode.samples.push({ ...pocket.episode.samples[0], frame: 3, ring: true })
  const repo = replay([pocket])
  const [row] = frontHistories(repo, { from: 1, to: 7 }, [[[3, 4], 'Theatre']], undefined, {
    3: [{ from: 1, to: 6, players: [] }],
    4: [{ from: 3, to: 6, players: [] }],
  })
  const events = incidents(repo, row, positions(row, repo))
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({ start: 3, type: 'ring', reason: 'cut', lost: 0 })
})
