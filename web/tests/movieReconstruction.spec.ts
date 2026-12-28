import { expect, test } from '@playwright/test'
import { type Replay, type Snapshot } from '../src/data'
import { timeline, windows } from '../src/flow'
import { reconstruction, troopCurve, type Interval } from '../movie/reconstruction'
import { europe, schedule, type Scene } from '../movie/scene'

const scene: Scene = {
  title: 'Map',
  view: europe,
  legend: { 'F:A': 'East', 'F:B': 'West' },
  from: 1,
  to: 4,
  seconds: 16,
}
const interval: Interval = {
  after: 2,
  steps: [
    { hours: 24, provinces: [1], soldiers: { 'F:A': 0 } },
    { hours: 48, diplomacy: true, provinces: [2] },
    { hours: 72, soldiers: { 'F:A': 120 } },
  ],
}
function campaign() {
  const clock = [0, 24, 120, 144]
  const frames = clock.map((t) => ({ run: 1, hours: t + 1000 }))
  const saves = frames.map((stamp, i) => ({
    i,
    stamp,
    controller: new Uint16Array(i < 2 ? [0, 1, 1, 1] : [0, 2, 2, 2]),
    owner: new Uint16Array(i < 2 ? [0, 1, 1, 1] : [0, 1, 2, 1]),
    data: { wars: i < 2 ? [] : [['AAA', 'BBB']], fronts: i < 2 ? [] : [{}] },
  })) as unknown as Snapshot[]
  const event = { frame: 2, province: 1, episode: { type: 'pocket', end: 3, samples: [{ frame: 2 }] } }
  const reports = [
    [1, 30],
    [2, 48],
    [3, 71],
    [3, 119],
  ]
  const repo = {
    clock,
    meta: { frames, events: [event], tags: ['AAA', 'BBB'] },
    prov: [0, 1, 2, 3].map((id) => [id, 0, 0, 0, 0, !!id]),
    clashesAt: (i: number) => (i === 2 ? reports : []),
    at: (t: number) => {
      const left = saves[clock.indexOf(t)]
      return left ? { left, right: left, clock: t, t: 0 } : null
    },
  } as unknown as Replay
  return { repo, saves }
}

test('map stages keep both endpoints, war timing and reports on backward seeks', () => {
  const { repo, saves } = campaign()
  expect(reconstruction(repo, scene)).toBeUndefined()
  const map = reconstruction(repo, { ...scene, reconstruction: [interval] })!
  expect(map.clock).toEqual([0, 24, 48, 72, 96, 120, 144])
  const at = (hour: number) => map.at(hour)!.left
  expect(at(120).controller).toEqual(saves[2].controller)
  expect(at(120).i).toBe(5)
  expect([...at(96).controller]).toEqual([0, 2, 2, 1])
  expect([...at(72).owner]).toEqual([0, 1, 2, 1])
  expect(at(72).data.wars).toEqual([['AAA', 'BBB']])
  expect([...at(48).controller]).toEqual([0, 2, 1, 1])
  expect(at(48).data.wars).toEqual([])
  expect([...at(24).controller]).toEqual([0, 1, 1, 1])
  expect(saves.map((s) => s.i)).toEqual([0, 1, 2, 3])
  expect(repo.clock).toEqual([0, 24, 120, 144])
  expect(map.clashesAt(2)).toEqual([
    [1, 30],
    [2, 48],
  ])
  expect(map.clashesAt(3)).toEqual([[3, 71]])
  expect(map.clashesAt(5)).toEqual([[3, 119]])
  const m = map.at(60)!
  expect(m.t).toBe(0.5)
  expect(windows(map.clock, timeline(map, m))).toEqual([24, 24, 24])
  const original = { left: saves[1], right: saves[2], clock: 60, t: 0.375 }
  expect(map.figures(original).t).toBe(0)
  expect(map.figures({ ...original, clock: 72, t: 0.5 }).t).toBe(1)
  expect(original.t).toBe(0.375)
})

test('a deployment bends only its own manpower curve', () => {
  const { repo } = campaign()
  const rows = [{ values: [0, 0, 144, 160] }, { values: [0, 24, 120, 144] }]
  const curve = troopCurve(repo, Object.keys(scene.legend), rows, [interval])!
  expect(curve.timeline.clock).toEqual([0, 24, 48, 96, 120, 144])
  expect(curve.rows[0].values).toEqual([0, 0, 0, 120, 144, 160])
  expect(curve.rows[1].values).toEqual(curve.timeline.clock)
  expect(rows[0].values).toEqual([0, 0, 144, 160])
})

test('stages must be ordered, inside a single run, with distinct land and known camps', () => {
  const { repo } = campaign()
  const plan = (...items: Interval[]) => reconstruction(repo, { ...scene, reconstruction: items })
  for (const steps of [
    [],
    [{ hours: 0 }],
    [{ hours: 96 }],
    [{ hours: 1.5 }],
    [{ hours: 36 }, { hours: 4 }],
    [
      { hours: 1, provinces: [1] },
      { hours: 2, provinces: [1] },
    ],
    [{ hours: 1, provinces: [0] }],
    [
      { hours: 1, diplomacy: true },
      { hours: 2, diplomacy: true },
    ],
    [{ hours: 2, soldiers: { 'F:A': -1 } }],
    [{ hours: 2, soldiers: { 'F:C': 1 } }],
  ])
    expect(() => plan({ after: 2, steps })).toThrow()
  expect(() => plan(interval, interval)).toThrow()
  repo.meta.frames[2].run++
  expect(() => plan(interval)).toThrow()
})

test('markers, results and cropped insets use game hours on the paced movie clock', () => {
  const { repo } = campaign()
  const marker = { frame: 2, province: 1, hours: 24, tag: 'AAA', icon: 'division' as const, text: 'Test' }
  const inset = { from: 2, to: 2, fromHours: 12, toHours: 60, clip: true, view: europe }
  const cue = { key: 'cue-deployment', marker },
    result = { key: 'ring-2-1', resultLeadHours: 36 }
  const cut = schedule(repo, {
    ...scene,
    pace: [
      [0.25, 2],
      [0.75, 3],
    ],
    events: [cue, result],
    insets: [inset],
  })
  expect(cut.events[0].start).toBeCloseTo(6)
  expect(cut.events[1].end).toBeCloseTo(9)
  expect(cut.insets[0].start).toBeCloseTo(5)
  expect(cut.insets[0].until).toBeCloseTo(9)
  for (const hours of [-1, 96, NaN, 0.5]) {
    expect(() => schedule(repo, { ...scene, events: [{ ...cue, marker: { ...marker, hours } }] })).toThrow()
    expect(() => schedule(repo, { ...scene, events: [{ ...result, resultLeadHours: hours }] })).toThrow()
  }
  expect(() => schedule(repo, { ...scene, insets: [{ ...inset, toHours: 6 }] })).toThrow()
  expect(() => schedule(repo, { ...scene, to: 2, events: [result] })).toThrow()
  expect(repo.meta.events[0].episode?.end).toBe(3)
})
