import { clamp, lerp, locate, type Counts, type Front, type Replay, type Track } from '../src/data'
import { campAt } from '../src/camps'
import { defaultCurves as metrics } from '../src/losses'
import { wrap } from '../src/contours'
import { smooth, type Scene, type View } from './scene'

// Front history is measured on the selected run. The campaign-level war
// counters include actions that cannot be attributed to any one front.
const coverage = ['estimated_losses', 'loss_unpriced_ground_ic', 'air_gaps']
type Reading = { value: number | null; sign: string }
type Sample = { codes: string[]; losses: Reading[][]; battles: number | null }
export type History = {
  track: number
  title?: string
  first: number
  last: number
  active: boolean
  hours: number[]
  samples: Sample[]
  max: number[]
}
type Range = Pick<Scene, 'from' | 'to'>

function change(side: Counts, base: Counts | undefined, key: string) {
  // The ledger omits the amount when every item has an unknown price.
  const read = (n: Counts) => n[key] ?? (key === 'loss_ground_ic' && n.loss_unpriced_ground_ic > 0 ? 0 : null)
  const a = base ? read(base) : 0,
    b = read(side)
  return a == null || b == null ? null : Math.max(0, b - a)
}
function reading(side: Counts, base: Counts | undefined, index: number): Reading {
  const key = coverage[index]
  const value = change(side, base, metrics[index])
  // If battles had to be reconstructed and only transport debits are
  // visible, we cannot infer the cost of the missing combat reports.
  const supplyOnly =
    metrics[index] === 'loss_ground_ic' &&
    value != null &&
    side.estimated_losses > (base?.estimated_losses ?? 0) &&
    value === change(side, base, 'loss_logistics_ic')
  const partial = side[key] > (base?.[key] ?? 0) || supplyOnly
  if (value == null || (!value && partial)) return { value: null, sign: '' }
  return { value, sign: !partial ? '' : index === 0 ? '≈' : '≥' }
}
function history(track: number, series: Track, clock: number[], { from, to }: Range) {
  const points = series.points.filter(([n]) => n >= from && n <= to)
  if (!points.length) return
  const first = points[0][0],
    last = points.at(-1)![0]
  const hours: number[] = [],
    samples: Sample[] = [],
    max = metrics.map(() => 0)
  let previous: string[] = [],
    bases: Counts[] = [],
    peak = 0,
    strength = 0
  for (const [n, , totals] of points) {
    const codes = Object.keys(totals)
    if (codes.length !== 2) throw Error(`Expected two sides on front ${track} at frame ${n}`)
    // Keep the ledger slots across changes of faction code and a/b swaps.
    if (
      previous.length
        ? previous[0] === codes[1] || previous[1] === codes[0]
        : codes[1] === 'F:A' || codes[0] === 'F:B'
    )
      codes.reverse()
    const sides = codes.map((k) => totals[k])
    if (n === from) bases = sides
    const losses = metrics.map((_, i) =>
      sides.map((v, j) => {
        const row = reading(v, bases[j], i)
        max[i] = Math.max(max[i], row.value ?? 0)
        return row
      }),
    )
    // The same engagement is written to both participants.
    const battles = change(sides[0], bases[0], 'front_battles')
    hours.push(clock[n - 1])
    samples.push({ codes, losses, battles })
    peak = Math.max(peak, Math.min(...sides.map((v) => v.soldiers || 0)))
    if (n < last) strength += (clock[n] - clock[n - 1]) * sides.reduce((s, v) => s + (v.soldiers || 0), 0)
    previous = codes
  }
  const end = samples.at(-1)!
  const weights = end.losses.map((pair) => pair.reduce((sum, v) => sum + (v.value ?? 0), 0))
  weights.push(end.battles ?? 0, strength)
  return { track, first, last, active: last === to, hours, samples, max, weights, peak }
}

// A geographically short but costly line can matter just as much as one
// that tied down a large army for months. Never rank by the final save alone.
export function frontHistories(
  repo: Pick<Replay, 'series' | 'meta' | 'clock'>,
  scene: Range,
  selected?: [number, string][],
): History[] {
  if (repo.meta.frames[scene.from - 1].run !== repo.meta.frames[scene.to - 1].run)
    throw Error('Timeline fork')
  const rows = Object.entries(repo.series.fronts).flatMap(
    ([key, v]) => history(+key, v, repo.clock, scene) ?? [],
  )
  if (selected) {
    const byTrack = new Map(rows.map((row) => [row.track, row]))
    return selected.map(([track, title]) => {
      const row = byTrack.get(track)
      if (!row) throw Error('Missing or duplicate front in scene: ' + track)
      byTrack.delete(track)
      return { ...row, title }
    })
  }
  const totals = rows[0]?.weights.map((_, i) => rows.reduce((s, r) => s + r.weights[i], 0))
  // Include a short mobilisation like Poland even with only two saves.
  // Use the smaller army to avoid selecting tiny pockets near a large reserve.
  const peak = rows.reduce((n, r) => Math.max(n, r.peak), 0)
  return rows
    .filter(
      (row) =>
        (row.peak > 0 && row.peak >= 0.05 * peak) ||
        row.weights.some((w, i) => w > 0 && 100 * w >= totals[i]),
    )
    .sort((a, b) => a.last - b.last || a.weights[0] - b.weights[0] || a.track - b.track)
}

// Flag selection is based on the units assigned to this line (including
// volunteers), never on the national or alliance-wide casualty counters.
export function participants(repo: Pick<Replay, 'series' | 'clock' | 'radius' | 'plan'>, row: History) {
  const sides = [0, 1].map(() => new Map<string, { tag: string; first: number; hours: number }>())
  for (const [start, until, tag, side, , track, km, , men] of repo.series.postings) {
    if (track !== row.track || km > repo.radius || !men) continue
    const single = row.first === row.last
    const stop = single ? row.last : row.last - 1
    for (let i = Math.max(row.first - 1, start); i < Math.min(until, stop); i++) {
      const time = repo.clock[i],
        sample = row.samples[locate(row.hours, time)]
      const code = repo.plan && !sample.codes.includes(side) ? (campAt(repo.plan, side, i + 1) ?? side) : side
      const group = sides[sample.codes.indexOf(code)]
      if (!group) continue
      const entry = group.get(tag) ?? { tag, first: time, hours: 0 }
      entry.first = Math.min(entry.first, time)
      entry.hours += men * (single ? 1 : repo.clock[i + 1] - time)
      group.set(tag, entry)
    }
  }
  return sides.map((group) => {
    const stats = [...group.values()],
      total = stats.reduce((sum, a) => sum + a.hours, 0)
    return stats
      .filter((a) => a.hours > 0 && a.hours >= total * 0.06)
      .sort((a, b) => b.hours - a.hours)
      .slice(0, 3)
      .sort((a, b) => a.first - b.first)
  })
}

export const secondsPerFront = 9
export const finish = 6.1
export function historyAt(rows: History[], seconds: number) {
  const index = clamp(Math.floor(seconds / secondsPerFront), 0, rows.length - 1),
    row = rows[index]
  const elapsed = seconds - index * secondsPerFront
  // A short ease at each end preserves a nearly uniform speed between saves.
  const t = clamp((elapsed - 0.85) / (finish - 0.85), 0, 1)
  const ramp = (x: number) => (x < 0.1 ? 5 * x * x : x - 0.05)
  const progress = row.first === row.last ? 1 : t < 0.5 ? ramp(t) / 0.9 : 1 - ramp(1 - t) / 0.9
  const hour = lerp(row.hours[0], row.hours.at(-1)!, progress)
  const i = locate(row.hours, hour),
    a = row.samples[i],
    b = row.samples[i + 1]
  const u = b ? (hour - row.hours[i]) / (row.hours[i + 1] - row.hours[i]) : 0
  const between = (x: number | null, y: number | null) => (x == null || y == null ? x : lerp(x, y, u))
  const losses = !u
    ? a.losses
    : a.losses.map((pair, j) =>
        pair.map(({ value, sign }, k) => {
          const next = b.losses[j][k]
          return { value: between(value, next.value), sign: next.sign || sign }
        }),
      )
  const battles = u ? between(a.battles, b.battles) : a.battles
  const fade =
    smooth(elapsed / 0.55) * (index === rows.length - 1 ? 1 : smooth((secondsPerFront - elapsed) / 0.46))
  return { row, elapsed, progress, hour, i, losses, battles, codes: a.codes, fade }
}
export type FrontPage = ReturnType<typeof historyAt>

// Use a single circular crop for the whole advance. The sparse history may
// start before the film, and a date-line crossing must not show the whole map.
export const diameter = 648
export function theatre(
  repo: Pick<Replay, 'atlas' | 'prov' | 'labels' | 'frontLines'>,
  row: History,
  fallback: Front['edges'],
) {
  const lines = repo.frontLines[row.track] ?? []
  const provinces = new Set<number>()
  const add = (edges: Front['edges']) => {
    for (const [, a, b] of edges) {
      provinces.add(a)
      provinces.add(b)
    }
  }
  add(lines.findLast(([n]) => n <= row.first)?.[1] ?? fallback)
  for (const [n, edges] of lines) if (n > row.first && n <= row.last) add(edges)
  const points = [...provinces].map((p) => repo.prov[p]).filter(Boolean)
  if (!points.length) throw Error('Missing geography for front ' + row.track)
  const states = new Map<number, number>()
  const { width, height } = repo.atlas,
    origin = points[0][1] - width / 2
  const xs = points.map((p) => origin + wrap(p[1] - origin, width)),
    ys = points.map((p) => p[2])
  const x = (Math.min(...xs) + Math.max(...xs)) / 2,
    y = (Math.min(...ys) + Math.max(...ys)) / 2
  let radius = 0
  for (const [i, p] of points.entries()) {
    radius = Math.max(radius, Math.hypot(xs[i] - x, p[2] - y))
    if (repo.labels.states[p[3]]) states.set(p[3], (states.get(p[3]) ?? 0) + 1)
  }
  const scale = Math.min(7, (diameter * 0.425) / Math.max(radius, 1)),
    half = (diameter * 0.5) / scale
  const view: View = [wrap(x, width), half * 2 > height ? height / 2 : clamp(y, half, height - half), scale]
  const names = [...states]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([id]) => repo.labels.states[id])
  return { view, title: row.title || names.join(' · ') }
}
