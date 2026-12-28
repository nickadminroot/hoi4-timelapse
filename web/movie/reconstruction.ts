import { blend, locate, type Moment, type Replay, type Snapshot } from '../src/data'
import type { MotionSource } from '../src/flow'
import type { Scene } from './scene'
import type { Column } from './sidebarUnits'

// Times are elapsed game hours after the left save. Only the movie can
// specify these. Every territory always comes from one of the two saves.
type Step = { hours: number; provinces?: number[]; diplomacy?: boolean; soldiers?: Record<string, number> }
export type Interval = { after: number; steps: Step[] }
export type Reconstruction = MotionSource & { figures(m: Moment): Moment }

export function reconstruction(repo: Replay, scene: Scene): Reconstruction | undefined {
  if (!scene.reconstruction?.length) return
  const intervals = new Map<number, Step[]>()
  const war = new Map<number, number>()
  for (const { after, steps } of scene.reconstruction) {
    const i = after - 1
    const a = repo.meta.frames[i],
      b = repo.meta.frames[i + 1]
    if (
      !Number.isInteger(after) ||
      after < scene.from ||
      after >= scene.to ||
      !steps?.length ||
      !a ||
      !b ||
      a.run !== b.run ||
      intervals.has(i)
    )
      throw Error('Invalid reconstruction interval after save ' + after)
    const used = new Set<number>()
    let prev = 0
    for (const step of steps) {
      if (!Number.isSafeInteger(step.hours) || step.hours <= prev || step.hours >= b.hours - a.hours)
        throw Error('Invalid keyframe time after save ' + after)
      prev = step.hours
      if (step.diplomacy) {
        if (war.has(i)) throw Error('Multiple diplomacy changes after save ' + after)
        war.set(i, repo.clock[i] + step.hours)
      }
      for (const id of step.provinces ?? []) {
        if (!Number.isInteger(id) || !repo.prov[id]?.[5] || used.has(id))
          throw Error('Invalid province: ' + id)
        used.add(id)
      }
      for (const [code, count] of Object.entries(step.soldiers ?? {})) {
        if (!Object.hasOwn(scene.legend, code) || !Number.isSafeInteger(count) || count < 0)
          throw Error('Invalid troop count: ' + code)
      }
    }
    intervals.set(i, steps)
  }

  // A separate clock keeps all four motion samples and their neighbours
  // in chronological order even when rendering excerpts or seeking back.
  const clock: number[] = [],
    sources: number[] = []
  const indices: number[] = []
  const reports: [number, number][][] = []
  for (const [i, t] of repo.clock.entries()) {
    const add = (now: number) => {
      clock.push(now)
      sources.push(i)
      reports.push([])
    }
    indices.push(clock.length)
    add(t)
    for (const step of intervals.get(i) ?? []) add(t + step.hours)
  }
  for (const i of repo.clock.keys()) {
    for (const [id, hour] of repo.clashesAt(i)) {
      const j = locate(clock, hour)
      reports[clock[j] === hour ? j : j + 1].push([id, hour])
    }
  }

  // Project only the fields used by Ground. Let cache eviction of the
  // source snapshot also release its interpolated province arrays.
  const cache = new WeakMap<Snapshot, Snapshot[]>()
  const sample = (j: number) => {
    const i = sources[j],
      a = repo.at(repo.clock[i])?.left
    if (!a) return
    let frames = cache.get(a)
    if (!frames) {
      frames = [Object.assign(Object.create(a), { i: indices[i] })]
      cache.set(a, frames)
    }
    const k = j - indices[i]
    if (!frames[k]) {
      const b = repo.at(repo.clock[i + 1])?.left
      if (!b) return
      const controller = a.controller.slice(),
        owner = a.owner.slice()
      for (const step of intervals.get(i)!.slice(0, k)) {
        for (const id of step.provinces ?? []) {
          controller[id] = b.controller[id]
          owner[id] = b.owner[id]
        }
      }
      const base = clock[j] >= (war.get(i) ?? Infinity) ? b : a
      frames[k] = Object.assign(Object.create(base), { i: j, controller, owner })
    }
    return frames[k]
  }
  return {
    clock,
    meta: { frames: sources.map((i) => repo.meta.frames[i]) },
    codes: repo.codes,
    index: repo.index,
    prov: repo.prov,
    atlas: repo.atlas,
    raster: repo.raster,
    clashesAt: (i) => reports[i] ?? [],
    at(hour) {
      const i = locate(clock, hour),
        left = sample(i)
      if (!left) return null
      const t =
        hour > clock[i] && repo.meta.frames[sources[i + 1]]?.run === left.stamp.run
          ? (hour - clock[i]) / (clock[i + 1] - clock[i])
          : 0
      const right = t ? sample(i + 1) : left
      return right ? { left, right, t, clock: hour } : null
    },
    figures(m) {
      // Don't fade in the first army counts months before the war begins.
      const start = war.get(m.left.i)
      if (start == null || m.left.data.fronts.length || !m.t) return m
      return { ...m, t: m.clock < start ? 0 : 1 }
    },
  }
}

// Extra troop levels affect only the manpower chart. All other camps keep
// their original linear interpolation, including at another camp's keys.
export function troopCurve(repo: Replay, codes: string[], rows: Column[], intervals: Interval[]) {
  const keys = intervals
    .flatMap(({ after, steps }) =>
      steps.flatMap(({ hours, soldiers }) =>
        soldiers ? [{ i: after - 1, time: repo.clock[after - 1] + hours, soldiers }] : [],
      ),
    )
    .sort((a, b) => a.time - b.time)
  if (!keys.length) return
  const clock = repo.clock.slice(),
    frames = repo.meta.frames.slice()
  for (const { time, i } of keys.toReversed()) {
    clock.splice(i + 1, 0, time)
    frames.splice(i + 1, 0, frames[i])
  }
  const curves = rows.map(({ values }, j) => {
    const points = new Map<number, number | null>(values.map((v, i) => [repo.clock[i], v]))
    for (const { time, soldiers } of keys)
      if (soldiers[codes[j]] != null) points.set(time, soldiers[codes[j]])
    const times = [...points.keys()].sort((a, b) => a - b)
    return {
      values: clock.map((t) => {
        if (points.has(t)) return points.get(t)!
        const n = locate(times, t),
          a = times[n],
          b = times[n + 1]
        return blend(points.get(a), points.get(b), (t - a) / (b - a))
      }),
    }
  })
  return { timeline: { clock, meta: { frames } }, rows: curves }
}
