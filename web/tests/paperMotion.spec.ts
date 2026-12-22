import { expect, test } from '@playwright/test'
import { motionWindow, readingAngle, trajectory } from '../src/paperMotion'
import type { Moment, Replay, Snapshot } from '../src/data'

const pose = (x: number, degrees = 0) => ({
  x,
  y: 50,
  angle: readingAngle((degrees * Math.PI) / 180),
  size: 25,
  stretch: 1,
})
const times = [0, 24, 48, 72, 96, 97, 120, 144, 168, 192, 216, 240]
function at(points: (ReturnType<typeof pose> | undefined)[], i: number, t: number) {
  const m = { left: { i }, clock: times[i] + t * (times[i + 1] - times[i]) } as Moment
  return trajectory(
    Array.from({ length: 8 }, (_, k) => points[i - 3 + k]),
    times,
    m,
    1000,
  )
}

test('placement and velocity agree at save boundaries even around a one-hour interval', () => {
  const points = times.map((v, i) => pose(20 + v / 4, i < 5 ? 84 : -79))
  for (let i = 1; i < points.length - 1; i++) {
    const p = at(points, i, 0)
    const dt = 0.0001
    const before = at(points, i - 1, 1 - dt / (times[i] - times[i - 1]))
    const after = at(points, i, dt / (times[i + 1] - times[i]))
    expect(at(points, i - 1, 1).x).toBeCloseTo(p.x, 9)
    expect((after.x - p.x) / dt).toBeCloseTo((p.x - before.x) / dt, 4)
    expect(after.angle).toBeGreaterThan(1.4)
    expect(after.angle).toBeLessThan(1.8)
  }
})

test('a one-save pocket does not pull the figure away, including on rewind', () => {
  const points = times.map((_, i) => (i === 5 ? pose(350, 10) : pose(10, 88)))
  for (const t of [0.4, 0.95, 0.7, 0, 0.4]) {
    const p = at(points, 4, t)
    expect(p.x).toBeCloseTo(10, 9)
    expect(p.angle).toBeCloseTo((88 * Math.PI) / 180, 9)
  }
})

test('take the short way across the map seam and stop at missing tracks', () => {
  const points = times.map((_, i) => (i === 6 ? undefined : pose(i < 4 ? 998 : i < 6 ? 2 : 450)))
  for (const i of [3, 4, 5]) {
    const { x } = at(points, i, 0.5)
    expect(Math.min(Math.abs(x), Math.abs(x - 1000))).toBeLessThanOrEqual(2.001)
  }
  expect(at(points, 6, 0.5).x).toBeCloseTo(450)
})

test('ignore other branches and incidental cache hits beyond a missing save', () => {
  const frames = times.map((_, i) => ({ run: i < 3 ? 1 : 2 }))
  const snapshots = frames.map((stamp, i) => ({ i, stamp }) as Snapshot)
  const repo = {
    clock: times,
    meta: { frames },
    at: (v: number) => {
      const i = times.indexOf(v)
      return i === 7 ? null : { left: snapshots[i] }
    },
  } as Replay
  const m = { left: snapshots[4], right: snapshots[4], t: 0 } as Moment
  expect(motionWindow(repo, m).map((s) => s?.i)).toEqual([
    undefined,
    undefined,
    3,
    4,
    5,
    6,
    undefined,
    undefined,
  ])
})
