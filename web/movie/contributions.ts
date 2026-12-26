// A single game clock drives the sectors, ranked rows, flags and polylines.
// Keep weights (production cost or casualties) separate from delivered units.
import { clamp, lerp, locate, type Dict } from '../src/data'
import { subtypeName, type Slice } from './finaleData'
import { combine, type Quantity } from './quantities'
import { crossings, ranksAt } from './ranking'
import { absoluteAxis, yearTicks } from './absoluteAxis'

export type ContributionLog = {
  deliveries: [
    index: number,
    tag: string,
    family: string,
    type: string,
    cost: number,
    units: number,
    flags: number,
  ][]
  battles: [index: number, kind: 'inflicted' | 'lost', tag: string, opponent: string, count: number][]
}
export type ContributionItem = Slice & {
  color: string
  name: string
  image?: HTMLImageElement
  units?: Quantity
}
export type Spread = {
  title: string
  kind: 'countries' | 'years' | 'groups' | 'detail' | 'inflicted' | 'lost'
  unit: string
  rows: ContributionItem[]
  group?: ContributionItem
}

type Signal = Float64Array
function cumulative(a: Signal) {
  for (let i = 1; i < a.length; i++) a[i] += a[i - 1]
}

export function moment(clock: number[], progress: number) {
  const hour = lerp(clock[0], clock.at(-1)!, clamp(progress, 0, 1))
  const i = locate(clock, hour),
    dt = clock[i + 1] - clock[i]
  const fraction = dt > 0 ? (hour - clock[i]) / dt : 0
  return { hour, i, read: (a: Signal) => (fraction ? lerp(a[i], a[i + 1], fraction) : a[i]) }
}

export function contributions(log: ContributionLog, clock: number[], page: Spread) {
  const n = clock.length,
    combat = page.kind === 'lost' || page.kind === 'inflicted'
  const series = new Map<string, Signal>()
  const signal = (tag: string) => {
    if (!series.has(tag)) series.set(tag, new Float64Array(n))
    return series.get(tag)!
  }
  const tracks = new Map(
    page.rows.map((row) => [
      row.key,
      {
        row,
        weight: new Float64Array(n),
        units: new Float64Array(n),
        flags: new Uint8Array(n),
        partners: new Map<string, Signal>(),
      },
    ]),
  )
  const add = (
    i: number,
    key: string,
    tag: string,
    weight: number,
    units: number,
    flags: number,
    partner?: string,
  ) => {
    signal(tag)[i] += weight
    const track = tracks.get(key) ?? tracks.get('rest')
    if (!track) return
    track.weight[i] += weight
    track.units[i] += units
    track.flags[i] |= flags
    if (partner) {
      if (!track.partners.has(partner)) track.partners.set(partner, new Float64Array(n))
      track.partners.get(partner)![i] += weight
    }
  }
  if (combat) {
    for (const [i, kind, tag, other, amount] of log.battles)
      if (kind === page.kind) add(i, tag, tag, amount, amount, 0, other)
  } else {
    for (const [i, tag, group, sub, cost, units, flags] of log.deliveries) {
      if (page.group && group !== page.group.key) continue
      const key = page.group ? subtypeName(group, sub) : page.kind === 'groups' ? group : tag
      add(i, key, tag, cost, units, flags, page.kind === 'detail' ? tag : undefined)
    }
  }
  for (const { weight, units, flags, partners } of tracks.values()) {
    cumulative(weight)
    cumulative(units)
    for (let i = 1; i < n; i++) flags[i] |= flags[i - 1]
    for (const part of partners.values()) cumulative(part)
  }
  for (const line of series.values()) cumulative(line)
  const lines = [...series].filter(([, a]) => a[n - 1] > 0).sort((a, b) => b[1][n - 1] - a[1][n - 1])
  const span = clock[n - 1] - clock[0] || 1
  const changes = crossings(
    Array.from(tracks.values(), (t) => t.weight),
    clock.map((t) => (t - clock[0]) / span),
    page.rows.findIndex((r) => r.key === 'rest'),
  )
  const axis = absoluteAxis(lines[0]?.[1][n - 1] ?? 0)
  const years = yearTicks(clock[0], clock[n - 1])
  return {
    lines,
    clock,
    axis,
    years,
    combat,
    at(progress: number) {
      const { i, hour, read } = moment(clock, progress)
      const rows = Array.from(tracks.values(), ({ row, weight, units, flags, partners }) => {
        const value = read(weight),
          count = read(units),
          mask = flags[i + (clock[i] < hour ? 1 : 0)]
        const parts: Dict<number> = {}
        for (const [key, line] of partners) {
          const v = read(line)
          if (v > 0) parts[key] = v
        }
        const measured: Quantity = {
          value: !count && mask & 2 ? null : count,
          estimated: !!(mask & 1),
          lower: !!(mask & 2),
        }
        return { ...row, value, parts, units: progress >= 1 && row.units ? row.units : measured }
      })
      const value = rows.reduce((s, row) => s + row.value, 0)
      const amount = combine(rows.map((row) => row.units))
      const ranks = ranksAt(rows.length, changes, progress >= 1 ? Infinity : progress)
      return { rows, ranks, value, amount, hour, i, read }
    },
  }
}
export type Trends = ReturnType<typeof contributions>
export type Current = ReturnType<Trends['at']>
