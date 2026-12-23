import { expect, test } from '@playwright/test'
import { motionWindow, planTilts, tiltAt, trackTilts, trajectory } from '../src/paperMotion'
import type { Moment, Replay, Snapshot } from '../src/data'

const radians = (degrees: number) => (degrees * Math.PI) / 180
const pose = (x: number, degrees = 0) => ({
  x,
  y: 50,
  angle: radians(degrees),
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
  const path = planTilts(times.map((_, i) => radians(i < 5 ? 84 : -79)))
  const points = times.map((v, i) => ({ ...pose(20 + v / 4), angle: path[i] }))
  for (let i = 1; i < points.length - 1; i++) {
    const p = at(points, i, 0)
    const dt = 0.0001
    const before = at(points, i - 1, 1 - dt / (times[i] - times[i - 1]))
    const after = at(points, i, dt / (times[i + 1] - times[i]))
    expect(at(points, i - 1, 1).x).toBeCloseTo(p.x, 9)
    expect((after.x - p.x) / dt).toBeCloseTo((p.x - before.x) / dt, 4)
    expect(at(points, i - 1, 1).angle).toBeCloseTo(p.angle, 9)
    expect((after.angle - p.angle) / dt).toBeCloseTo((p.angle - before.angle) / dt, 4)
    expect(Math.sign(after.angle)).toBe(Math.sign(path[0]))
    expect(Math.abs(after.angle)).toBeGreaterThanOrEqual(radians(78))
    expect(Math.abs(after.angle)).toBeLessThan(Math.PI / 2)
  }
})

test('wobbling around the old reading boundary or the vertical never spins the text', () => {
  for (const degrees of [
    [-61, -59, -62, -58],
    [-89, 88, -88, 89],
    [84, -79, 89, -86],
  ]) {
    const axes = Array.from({ length: 48 }, (_, i) => radians(degrees[i % degrees.length]))
    const path = planTilts(axes)
    expect(Math.max(...path) - Math.min(...path)).toBeLessThan(radians(6))
    for (const [i, angle] of path.entries()) {
      expect(Math.cos(angle)).toBeGreaterThan(0)
      expect(Math.abs(Math.sin(angle - axes[i]))).toBeLessThan(Math.sin(radians(16)))
    }
  }
})

test('a sustained change of direction follows the new line in small steps', () => {
  const path = planTilts(Array.from({ length: 60 }, (_, i) => radians(i < 30 ? 72 : -8)))
  expect(path[0]).toBeCloseTo(radians(72))
  expect(path.at(-1)).toBeCloseTo(radians(-8))
  for (let i = 1; i < path.length; i++)
    expect(Math.abs(path[i] - path[i - 1])).toBeLessThanOrEqual(radians(8) + 1e-9)
})

test('unchanged lines reuse geometry, but neither gaps nor rollbacks carry a previous tilt', () => {
  const repo = {
    frontLines: {
      2: [
        [1, [[70, 1, 2]]],
        [4, [[-70, 1, 2]]],
        [6, [[40, 1, 2]]],
      ],
    },
    series: { fronts: { 2: { points: [[1], [2], [4], [5], [6], [7]] } } },
    meta: { frames: [1, 1, 1, 1, 1, 2, 2].map((run) => ({ run })) },
  } as unknown as Replay
  let calls = 0
  const path = trackTilts(repo, 2, (edges) => {
    calls++
    return radians(edges[0][0])
  })
  expect(calls).toBe(3)
  expect([...path.keys()]).toEqual([0, 1, 3, 4, 5, 6])
  expect([...path.values()].map((a) => Math.round(a / radians(1)))).toEqual([70, 70, -70, -70, 40, 40])
})

test('both sides keep the same path when a label is hidden, including on seek', () => {
  const path = new Map(times.map((_, i) => [i, radians(8 * (i - 5))]))
  const snapshots = Array.from({ length: 8 }, (_, i) => ({ i: i + 1 }) as Snapshot)
  const m = { left: snapshots[3], clock: 96.4 } as Moment
  const angle = tiltAt(path, snapshots, times, m)!
  expect(angle).toBeLessThan(0)
  expect(angle).toBeGreaterThan(radians(-8))
  const all = snapshots.map(({ i }) => ({ ...pose(20), angle: path.get(i)! }))
  const hidden = all.map((p, i) => (i < 4 ? undefined : p))
  for (const samples of [all, hidden, all])
    expect(trajectory(samples, times, m, 1000, angle).angle).toBe(angle)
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
