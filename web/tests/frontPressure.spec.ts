import { test, expect } from '@playwright/test'
import type { Replay, Snapshot } from '../src/data'
import { excursion, pressureSites } from '../src/frontPressure'

function battle(x = 12, depth = 8) {
  const w = 36,
    h = 32
  // A attacks B, whose rear is a third country. Both banks end at water.
  const ids = Uint16Array.from({ length: w * h }, (_, i) => {
    const u = ((i % w) + w - x) % w
    if (i < 4 * w || i >= 28 * w) return 0
    return u < depth ? 2 : u >= w - 12 ? 1 : 3
  })
  const reports = [
    [2, 24],
    [1, 2],
  ]
  const repo = {
    raster: { ids, w, h },
    atlas: { borders: { 7: [x, 4, x, 28] } },
    clock: [0, 24],
    clashesAt: () => reports,
  } as unknown as Replay
  const snap = (i: number) =>
    ({
      i,
      stamp: { run: 1 },
      controller: Uint32Array.of(0, 1, 2, 3),
      data: { fronts: [{ edges: [[7, 1, 2]] }] },
    }) as unknown as Snapshot
  const first = snap(0),
    last = snap(1),
    shapes = new Float32Array(16)
  return { first, last, shapes, reports, solve: () => pressureSites(repo, first, last, shapes) }
}

test('one continuous displacement on both banks, including at the map seam, bounded by the back and coast', () => {
  for (const x of [12, 0]) {
    const { solve, shapes } = battle(x)
    const [fight] = solve()
    expect(fight.a).toBe(1)
    expect(fight.b).toBe(2)
    expect(shapes.slice(4, 8)).toEqual(shapes.slice(8, 12))
    const [cx, cy, nx, ny] = shapes.slice(4, 8)
    expect(cx).toBe(x)
    expect(nx).toBeCloseTo(-8)
    expect(ny).toBeCloseTo(0)
    expect(cy).toBeGreaterThanOrEqual(4 + 8)
    expect(cy).toBeLessThanOrEqual(28 - 8)
    expect(shapes.slice(12).some(Boolean)).toBe(false)
    const push = (t: number) => excursion(fight.peaks, t, 0, 24) - excursion(fight.counter, t, 0, 24)
    expect(push(0)).toBe(0)
    expect(push(6)).toBeGreaterThan(0.6)
    expect(push(18)).toBeLessThan(-0.6)
    expect(push(24)).toBe(0)
  }
})

test('no excursion at a capture, a lost contact, a rollback, a one-pixel strip or without reports', () => {
  const a = battle()
  a.last.controller[2] = 1
  const b = battle()
  b.last.data.fronts = []
  const c = battle()
  c.last.stamp.run = 2
  const d = battle()
  d.reports.length = 0
  const e = battle()
  e.first.controller[1] = 3
  for (const scenario of [a, b, c, d, e, battle(12, 1)]) expect(scenario.solve()).toEqual([])
})

test('successive reports merge without a sharp reversal, retaining quiet stretches in sparse saves', () => {
  const at = (t: number) => excursion([30, 34, 138], t, 0, 168)
  expect(at(30)).toBe(1)
  expect(at(32)).toBeGreaterThan(0.99)
  expect(at(34)).toBe(1)
  expect(at(72)).toBe(0)
  expect(at(138)).toBe(1)
  expect(at(168)).toBe(0)
  expect(excursion([0.5], 0.5, 0, 1)).toBeLessThan(0.1)
})
