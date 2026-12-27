import type { Moment, Replay } from './data'

export type FilmTime = {
  now: number
  from: number
  second: (frame: number) => number
}

// Use the latest completed count, even while the capacities interpolate.
// Leave the last value readable for 3.5 film seconds or seven game days.
export function conversionTotals(repo: Replay, m: Moment, film?: FilmTime) {
  const totals = new Map<string, number>()
  const frame = m.left.i + 1
  for (const { tag, points, end } of repo.conversions ?? []) {
    if (frame < points[0][0] || (film && end < film.from)) continue
    if (repo.meta.frames[end - 1].run !== m.left.stamp.run) continue
    if (film ? film.now - film.second(end) >= 3.5 : m.clock - repo.clock[end - 1] >= 7 * 24) continue
    totals.set(tag, points.findLast(([at]) => at <= frame)![1])
  }
  return totals
}
