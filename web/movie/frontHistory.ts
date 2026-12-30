import {
  blend,
  clamp,
  empty,
  lerp,
  locate,
  type Counts,
  type Front,
  type Replay,
  type Track,
} from '../src/data'
import { mixSupply, supplyKey, supplyRatio } from '../src/supply'
import { campAt } from '../src/camps'
import { frontLossRows, weekPeople } from '../src/losses'
import { wrap } from '../src/contours'
import { deployment, type Deployments, type Inventory as FullStock } from './theatreForces'
import {
  frontSelection,
  smooth,
  type FrontChoice,
  type FrontTheatre,
  type Plan,
  type PlayerPeriod,
  type Scene,
  type View,
} from './scene'

// Front history is measured on the selected run. The campaign-level war
// counters include actions that cannot be attributed to any one front.
export const lossRows = frontLossRows.map((row) => {
  const plot = row.cost ?? row
  return { ...row, plot, priced: plot.total.endsWith('_ic') }
})
const counters = (period: 'week' | 'total') =>
  frontLossRows.flatMap((row) => (row.cost ? [row[period], row.cost[period]] : [row[period]]))
const weekly = counters('week')
const cumulative = counters('total')
const unpriced: Record<string, string> = {
  loss_ground_ic: 'loss_unpriced_ground_ic',
  loss_air_ic: 'loss_unpriced_air_ic',
  week_ground_ic: 'week_unpriced_ground_ic',
  week_air_ic: 'week_unpriced_air_ic',
}
// Track → save → original combat side. Older reports only priced the ground total.
type Price = [ic: number, unpricedUnits: number]
type Stock = Price | [...Price, ...Price, ...Price, ...Price] | FullStock
export type FrontStock = Record<number, Record<number, Record<string, Stock>>>
type Quantities = [issued: number | null, lost: number | null, week: number | null]
export type FrontCounts = Record<number, Record<number, Record<string, Quantities>>>
export type FrontDamage = Record<number, Record<number, Record<string, [number, number]>>>
// The order of the four pairs in Stock.
const equipment = ['field_artillery', 'tanks', 'planes']
export const chartKey = (key: string) => (equipment.includes(key) ? key + '_ic' : key)
export const costKeys = equipment.map(chartKey)
const stockKeys = ['issued_ic', ...equipment]
export const forces = ['soldiers', ...stockKeys]
export const damage = ['org_damage', 'str_damage']
export type Reading = { value: number | null; sign: string }
type Pairs = Record<string, Reading[]>
type Sample = {
  n: number
  period?: PlayerPeriod
  tracks?: number[]
  tags?: Map<string, number>[]
  gap?: boolean
  previous?: Counts[]
  values: Pairs
  codes: string[]
  supply: Counts[]
  ledger?: Counts[]
  battles: number | null
  inflicted?: Reading[][]
}
export type History = {
  area?: FrontTheatre
  members?: History[]
  track: number
  title?: string
  first: number
  last: number
  active: boolean
  hours: number[]
  playHours: number[]
  cut: boolean
  samples: Sample[]
  peakMen: number[]
  maxima: Record<string, number>
}
type Range = Pick<Scene, 'from' | 'to'>

function change(side: Counts, base: Counts | undefined, key: string) {
  // The ledger omits the amount when every item has an unknown price.
  const missing = unpriced[key]
  const read = (n: Counts) => n[key] ?? (missing && n[missing] > 0 ? 0 : null)
  const a = base ? read(base) : 0,
    b = read(side)
  return a == null || b == null ? null : Math.max(0, b - a)
}
function reading(side: Counts, base: Counts | undefined, key: string): Reading {
  const value = change(side, base, key)
  const increased = (field: string) => side[field] > (base?.[field] ?? 0)
  // If battles had to be reconstructed and only transport debits are
  // visible, we cannot infer the cost of the missing combat reports.
  const supplyOnly =
    key === 'loss_ground_ic' &&
    value != null &&
    increased('estimated_losses') &&
    value === change(side, base, 'loss_logistics_ic')
  const people = key === 'front_losses'
  const partial = people
    ? increased('estimated_losses')
    : (key in unpriced && increased(unpriced[key])) ||
      supplyOnly ||
      (key.startsWith('loss_air') && increased('air_gaps'))
  if (value == null || (!value && partial)) return { value: null, sign: '' }
  return { value, sign: !partial ? '' : people ? '≈' : '≥' }
}
// Totals are differences of counters over disjoint periods. Carry forward a
// missing price or an estimate without letting the intervening days leak in.
function carry(row: Reading, before?: Reading): Reading {
  if (!before) return row
  const value = (row.value ?? 0) + (before.value ?? 0)
  if (before.value == null || row.value == null)
    return value ? { value, sign: '≥' } : { value: null, sign: '' }
  return { value, sign: before.sign === '≥' ? '≥' : row.sign || before.sign }
}
function price(stock: readonly number[] | undefined, index: number, units: number): Reading {
  const value = stock?.[2 * index],
    missing = stock?.[2 * index + 1]
  // A positive count without a price is a gap, even if the stock row contains zeroes.
  if (value == null || (!value && (missing || units))) return { value: null, sign: '' }
  return { value, sign: missing ? '≥' : value ? '≈' : '' }
}
function current(side: Counts, key: string): Reading {
  const value = side[key] ?? null
  const estimate = key === weekPeople ? side.estimated_losses > 0 : key in unpriced
  const partial = unpriced[key] && side[unpriced[key]] > 0
  if (!value && partial) return { value: null, sign: '' }
  return { value, sign: !value ? '' : partial ? '≥' : estimate ? '≈' : '' }
}
function forceValues(sides: Counts[], inventory: (readonly number[] | undefined)[]): Pairs {
  const values: Pairs = {}
  for (const key of ['soldiers', 'divisions', 'issued_units', ...equipment])
    values[key] = sides.map((side) => current(side, key))
  for (const [index, key] of stockKeys.entries())
    values[chartKey(key)] = sides.map((side, j) =>
      price(inventory[j], index, side[index ? key : 'issued_units']),
    )
  return values
}

function history(
  track: number,
  series: Track,
  repo: Pick<Replay, 'clock' | 'plan'>,
  { from, to }: Range,
  stock?: FrontStock[number],
  periods?: PlayerPeriod[],
  hits?: FrontDamage[number],
  counts?: FrontCounts[number],
  deployments?: Deployments,
) {
  const { clock } = repo
  const points = series.points.filter(([n]) => n >= from && n <= to)
  if (!points.length) return
  const hours: number[] = [],
    playHours: number[] = [],
    samples: Sample[] = [],
    peakMen = [0, 0],
    maxima: Record<string, number> = { [supplyKey]: 100 }
  let previous: string[] = [],
    bases: Counts[] = [],
    prior: Counts[] = [],
    carried: Sample | undefined,
    excluded = -Infinity,
    peak = 0,
    peakIC = 0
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
    // Resolve the original combat side before clipping. A preceding, hidden
    // snapshot may still be the baseline of the next PvP interval.
    const align = <T>(items?: Record<string, T>) => {
      const aligned = new Map<string, T>()
      for (const [key, item] of Object.entries(items ?? {})) {
        const code = repo.plan && !codes.includes(key) ? campAt(repo.plan, key, n) : key
        if (code && codes.includes(code)) aligned.set(code, item)
      }
      return aligned
    }
    const pieces = align(counts?.[n])
    const issued = align(stock?.[n])
    const sides = codes.map((k) => {
      const units = pieces.get(k)?.[0]
      const inventory = issued.get(k)
      const side = units == null ? totals[k] : { ...totals[k], issued_units: units }
      if (inventory?.length === 10) return { ...side, field_artillery: inventory[8], tanks: inventory[9] }
      return side
    })
    const period = periods?.find((p) => n >= p.from && n <= p.to)
    previous = codes
    if (periods && !period) {
      prior = sides
      excluded = clock[n - 1]
      continue
    }
    const last = samples.at(-1)
    const start = period !== last?.period
    if (start) {
      bases = prior
      carried = last
    }
    const previousSides = n === from ? sides : prior
    prior = sides
    if (n === from) bases = sides
    const local = deployment(deployments, n, codes, [track])
    const strengths = local?.sides ?? sides
    const values = forceValues(strengths, local?.inventory ?? codes.map((code) => issued.get(code)))
    for (const key of cumulative)
      values[key] = sides.map((side, j) => carry(reading(side, bases[j], key), carried?.values[key][j]))
    // The same engagement is written to both participants.
    const count = change(sides[0], bases[0], 'front_battles')
    const battles = count == null || carried?.battles === null ? null : count + (carried?.battles ?? 0)
    const hour = clock[n - 1]
    // Skip cuts on playback, but keep the true dates and visible gaps on the plots.
    const before = start && last ? clock[n - 2] : hours.at(-1)
    playHours.push((playHours.at(-1) ?? 0) + (hour - (before ?? hour)))
    hours.push(hour)
    for (const key of [...damage, ...weekly])
      values[key] = sides.map((side) =>
        hour - excluded < 7 * 24 ? { value: null, sign: '' } : current(side, key),
      )
    values.soldiers.forEach(({ value }, j) => {
      peakMen[j] = Math.max(peakMen[j], value ?? 0)
    })
    for (const key of ['soldiers', ...weekly, ...cumulative])
      maxima[key] = Math.max(maxima[key] ?? 0, ...values[key].map((v) => v.value ?? 0))
    values[supplyKey] = strengths.map((side) => ({ value: supplyRatio(side), sign: '' }))
    const sample: Sample = {
      n,
      period,
      codes,
      values,
      battles,
      supply: strengths,
      ledger: sides,
      tags: local?.tags,
      previous: previousSides,
    }
    if (hits) {
      const aligned = align(hits[n])
      // A scenario starts at a snapshot. Its first interval ends at the
      // next save, even if the first counters already contain old damage.
      sample.inflicted = codes.map((k) =>
        damage.map((_, i) => ({ value: n === from ? 0 : (aligned.get(k)?.[i] ?? null), sign: '' })),
      )
    }
    samples.push(sample)
    const total = (key: string) => values[key].reduce((sum, v) => sum + (v.value ?? 0), 0)
    peak = Math.max(peak, total('soldiers'))
    peakIC = Math.max(peakIC, total('issued_ic'))
  }
  if (!samples.length) return
  const end = samples.at(-1)!,
    first = samples[0].n,
    last = end.n
  const cut = last < points.at(-1)![0]
  const losses = [end.values.front_losses, end.values.loss_ground_ic].map((pair) =>
    pair.reduce((sum, v) => sum + (v.value ?? 0), 0),
  )
  const weights = [peak, peakIC, ...losses]
  return {
    track,
    first,
    last,
    active: last === to,
    cut,
    hours,
    playHours,
    samples,
    peakMen,
    weights,
    maxima,
  }
}

function addReading(target: Pairs, key: string, j: number, amount: Reading) {
  const pair = (target[key] ??= [])
  pair[j] = carry(amount, pair[j])
}

// Sum observations on their actual save, in the same side order. A finished
// line contributes its ledger, but no longer supplies troops or equipment.
export function combineHistories(
  members: History[],
  clock: number[],
  sceneEnd: number,
  area?: FrontTheatre,
  deployments?: Deployments,
): History {
  const frames = new Map<number, Map<number, Sample>>()
  for (const row of members)
    for (const sample of row.samples) {
      if (!frames.has(sample.n)) frames.set(sample.n, new Map())
      frames.get(sample.n)!.set(row.track, sample)
    }
  const first = members.reduce((a, b) => (a.first <= b.first ? a : b))
  const end = area?.to ?? Math.max(...members.map((m) => m.last))
  // The theatre clock outlives its lines. Empty contacts have zero new
  // battles and damage, but their forces are observed again at every save.
  if (area) for (let n = area.from ?? first.first; n <= end; n++) if (!frames.has(n)) frames.set(n, new Map())
  const timeline = [...frames].sort(([a], [b]) => a - b)
  const codes = first.samples[0].codes
  const intervals = members.every((row) => row.samples[0].inflicted)
  const trailing = intervals ? [...weekly, ...damage] : weekly
  const samples: Sample[] = [],
    hours: number[] = [],
    playHours: number[] = []
  const peakMen = [0, 0],
    maxima: Record<string, number> = { [supplyKey]: 100 }
  const latest = new Map<number, Sample>()
  const recent: { hour: number; changes: Pairs }[] = []
  let period: PlayerPeriod | undefined
  for (const [n, tracks] of timeline) {
    const hour = clock[n - 1],
      last = samples.at(-1)
    const gap = !!last && n !== last.n + 1
    const active = [...tracks.values()]
    const changes: Pairs = {}
    if (!active.length) for (const key of trailing) changes[key] = codes.map(() => ({ value: 0, sign: '' }))
    if (first.samples[0].period && (!period || gap)) period = { from: n, to: n, players: [] }
    if (period) period.to = n
    for (const [track, s] of tracks) {
      latest.set(track, s)
      // Rebuild the trailing week from visible increments. This includes the
      // tail of a closed line and excludes fighting during hidden PvP gaps.
      for (const [j, code] of codes.entries()) {
        const side = s.codes.indexOf(code)
        if (side < 0) throw Error(`Incompatible sides on front ${track} at frame ${n}`)
        for (const [i, key] of cumulative.entries())
          addReading(changes, weekly[i], j, reading(s.ledger![side], s.previous?.[side], key))
        if (intervals) {
          for (const [i, key] of damage.entries()) addReading(changes, key, j, s.inflicted![side][i])
        }
      }
      if (period && s.period) {
        for (const tag of s.period.players) if (!period.players.includes(tag)) period.players.push(tag)
      }
    }
    recent.push({ hour, changes })
    while (recent[0].hour <= hour - 7 * 24) recent.shift()
    const ledger = [...latest.values()]
    // Player intervals clip the battle ledger. Units on a temporarily
    // hidden member still belong to its theatre while the area is active.
    const local = deployment(deployments, n, codes, [...tracks.keys()], area)
    const values = local ? forceValues(local.sides, local.inventory) : ({} as Pairs)
    if (!ledger.length) for (const key of cumulative) values[key] = codes.map(() => ({ value: 0, sign: '' }))
    for (const [j, code] of codes.entries()) {
      for (const key of cumulative)
        for (const s of ledger) addReading(values, key, j, s.values[key][s.codes.indexOf(code)])
      if (!local)
        for (const key of [...forces, 'divisions', 'issued_units', ...costKeys])
          for (const s of active) addReading(values, key, j, s.values[key][s.codes.indexOf(code)])
      if (!intervals)
        for (const key of damage) {
          if (!active.length) addReading(values, key, j, { value: null, sign: '' })
          for (const s of active) addReading(values, key, j, s.values[key][s.codes.indexOf(code)])
        }
      for (const delta of recent)
        for (const key of trailing) addReading(values, key, j, delta.changes[key][j])
      peakMen[j] = Math.max(peakMen[j], values.soldiers[j].value ?? 0)
    }
    for (const key of ['soldiers', ...weekly, ...cumulative])
      maxima[key] = Math.max(maxima[key] ?? 0, ...values[key].map((v) => v.value ?? 0))
    const supply =
      local?.sides ??
      codes.map((code) => {
        const sum = { ...empty, supply_need: 0, supply_met: 0, supply_gap: 0 }
        for (const s of active) {
          const side = s.supply[s.codes.indexOf(code)]
          if (side.supply_gap || (side.soldiers && side.supply_need == null)) sum.supply_gap = 1
          sum.supply_need += side.supply_need ?? 0
          sum.supply_met += side.supply_met ?? 0
        }
        return sum
      })
    values[supplyKey] = supply.map((side) => ({ value: supplyRatio(side), sign: '' }))
    const battles = ledger.some((s) => s.battles == null)
      ? null
      : ledger.reduce((sum, s) => sum + s.battles!, 0)
    const before = gap ? clock[n - 2] : hours.at(-1)
    playHours.push((playHours.at(-1) ?? 0) + (hour - (before ?? hour)))
    hours.push(hour)
    samples.push({
      n,
      codes,
      values,
      supply,
      battles,
      period,
      gap,
      tags: local?.tags,
      // Static averages use the current interval, not the rolling week in values.
      inflicted: intervals ? codes.map((_, j) => damage.map((key) => changes[key][j])) : undefined,
      tracks: [...tracks.keys()],
    })
  }
  const last = samples.at(-1)!.n
  return {
    track: first.track,
    area,
    members,
    first: samples[0].n,
    last,
    active: area ? last === sceneEnd : members.some((m) => m.active),
    cut: members.some((m) => m.last === last && m.cut),
    hours,
    playHours,
    samples,
    peakMen,
    maxima,
  }
}

// A geographically short but costly line can matter just as much as one
// that tied down a large army for months. Never rank by the final save alone.
export function frontHistories(
  repo: Pick<Replay, 'series' | 'meta' | 'clock' | 'plan'>,
  scene: Range,
  selected?: FrontChoice[],
  stock?: FrontStock,
  periods?: Plan['playerFronts'],
  allPlayers = false,
  hits?: FrontDamage,
  counts?: FrontCounts,
  deployments?: Deployments,
): History[] {
  if (repo.meta.frames[scene.from - 1].run !== repo.meta.frames[scene.to - 1].run)
    throw Error('Timeline fork')
  const titles = new Map<number, string>()
  for (const [spec, title] of selected ?? []) {
    const { tracks, theatre } = frontSelection(spec)
    if (!tracks.length) throw Error('Empty front group')
    if (theatre && !theatre.regions?.length && !theatre.states?.length) throw Error('Empty theatre area')
    for (const id of tracks) titles.set(id, typeof spec === 'number' ? title : '')
  }
  const rows = Object.entries(repo.series.fronts).flatMap(([key, v]) => {
    if ((allPlayers || periods) && !periods?.[+key]?.length) return []
    if (!allPlayers && selected && !titles.has(+key)) return []
    return (
      history(
        +key,
        v,
        repo,
        scene,
        stock?.[+key],
        periods?.[+key],
        hits?.[+key],
        counts?.[+key],
        allPlayers ? undefined : deployments,
      ) ?? []
    )
  })
  // Static reports receive prefiltered intervals. Never apply the film ranking twice.
  if (allPlayers)
    return rows
      .sort((a, b) => a.last - b.last || a.track - b.track)
      .map((row) => ({ ...row, title: titles.get(row.track) || undefined }))
  if (selected) {
    const byTrack = new Map(rows.map((row) => [row.track, row]))
    return selected.map(([spec, title]) => {
      const { tracks, theatre } = frontSelection(spec)
      const members = tracks.map((track) => {
        const row = byTrack.get(track)
        if (!row) throw Error('Missing or duplicate front in scene: ' + track)
        byTrack.delete(track)
        return row
      })
      const row =
        theatre || members.length > 1
          ? combineHistories(members, repo.clock, scene.to, theatre, deployments)
          : members[0]
      return { ...row, title }
    })
  }
  // Take the leaders of each category separately so IC and head counts
  // never share a denominator. Ignore the long tail even on quiet branches.
  const selectedTracks = new Set<number>()
  for (const i of rows[0]?.weights.keys() ?? []) {
    const leaders = [...rows].sort((a, b) => b.weights[i] - a.weights[i] || a.track - b.track).slice(0, 5)
    for (const row of leaders)
      if (row.weights[i] > 0 && row.weights[i] >= 0.05 * leaders[0].weights[i]) selectedTracks.add(row.track)
  }
  return rows
    .filter((row) => selectedTracks.has(row.track))
    .sort((a, b) => a.last - b.last || a.weights[2] - b.weights[2] || a.track - b.track)
}

// Flag selection is based on the units assigned to this line (including
// volunteers), never on the national or alliance-wide casualty counters.
export function participants(repo: Pick<Replay, 'series' | 'clock' | 'radius' | 'plan'>, row: History) {
  const sides = [0, 1].map(() => new Map<string, { tag: string; first: number; hours: number }>())
  const lines = new Map((row.members ?? [row]).map((m) => [m.track, m]))
  const record = (j: number, tag: string, time: number, hours: number) => {
    const group = sides[j]
    if (!group || !hours) return
    const entry = group.get(tag) ?? { tag, first: time, hours: 0 }
    entry.first = Math.min(time, entry.first)
    entry.hours += hours
    group.set(tag, entry)
  }
  // During competition use the winning unit owners for both theatres and
  // neighbouring fronts. Elsewhere the original posting runs are unchanged.
  for (const sample of row.samples)
    if (sample.tags) {
      const t = repo.clock[sample.n - 1]
      const dt = row.first === row.last ? 1 : sample.n === row.last ? 0 : repo.clock[sample.n] - t
      for (const [j, tags] of sample.tags.entries())
        for (const [tag, men] of tags) record(j, tag, t, men * dt)
    }
  if (!row.area)
    for (const [start, until, tag, side, , track, km, , men] of repo.series.postings) {
      const line = km <= repo.radius ? lines.get(track) : undefined
      if (!line || !men) continue
      const first = Math.max(row.first, line.first),
        last = Math.min(row.last, line.last)
      const single = first === last
      const stop = single ? last : last - 1
      for (let i = Math.max(first - 1, start); i < Math.min(until, stop); i++) {
        const time = repo.clock[i],
          sample = line.samples[locate(line.hours, time)]
        if (sample.tags) continue
        if (sample.period && (sample.n !== i + 1 || !sample.period.players.includes(tag))) continue
        const code =
          repo.plan && !sample.codes.includes(side) ? (campAt(repo.plan, side, i + 1) ?? side) : side
        record(
          (row.members ? row.samples[0].codes : sample.codes).indexOf(code),
          tag,
          time,
          men * (single ? 1 : repo.clock[i + 1] - time),
        )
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

export const secondsPerFront = 12
export const finish = 8.1
export function historyAt(rows: History[], seconds: number) {
  const index = clamp(Math.floor(seconds / secondsPerFront), 0, rows.length - 1),
    row = rows[index]
  const elapsed = seconds - index * secondsPerFront
  // A short ease at each end preserves a nearly uniform speed between saves.
  const t = clamp((elapsed - 0.85) / (finish - 0.85), 0, 1)
  const ramp = (x: number) => (x < 0.1 ? 5 * x * x : x - 0.05)
  const play = row.playHours.at(-1)! * (t < 0.5 ? ramp(t) / 0.9 : 1 - ramp(1 - t) / 0.9)
  const i = locate(row.playHours, play),
    a = row.samples[i],
    b = row.samples[i + 1]
  const u =
    b && !b.gap && a.period === b.period
      ? (play - row.playHours[i]) / (row.playHours[i + 1] - row.playHours[i])
      : 0
  const hour = u ? lerp(row.hours[i], row.hours[i + 1], u) : row.hours[i]
  const progress = row.first === row.last ? 1 : (hour - row.hours[0]) / (row.hours.at(-1)! - row.hours[0])
  const tween = (key: string, pair: Reading[], next: Reading[]) =>
    pair.map(({ value, sign }, j) => {
      const other = next[j]
      // Do not hold a stale price while the displayed count is already changing.
      if (key.endsWith('_ic') && other.value == null) return { value: null, sign: '' }
      const partial = sign === '≥' || other.sign === '≥'
      return {
        value: blend(value, other.value, u),
        sign: value == null || other.value == null ? sign : partial ? '≥' : sign || other.sign,
      }
    })
  const values = u
    ? Object.fromEntries(Object.entries(a.values).map(([k, pair]) => [k, tween(k, pair, b.values[k])]))
    : a.values
  if (u) values[supplyKey] = a.supply.map((n, j) => ({ value: mixSupply(n, b.supply[j], u), sign: '' }))
  const battles = u ? blend(a.battles, b.battles, u) : a.battles
  const fade =
    smooth(elapsed / 0.55) * (index === rows.length - 1 ? 1 : smooth((secondsPerFront - elapsed) / 0.46))
  return { row, elapsed, progress, hour, i, values, battles, codes: a.codes, fade }
}
export type FrontPage = ReturnType<typeof historyAt>

// Frame the entire advance once. The sparse history may
// start before the film, and a date-line crossing must not show the whole map.
export const mapWidth = 670,
  mapHeight = 388
export function theatre(
  repo: Pick<Replay, 'atlas' | 'prov' | 'labels' | 'frontLines'>,
  row: History,
  fallback: Front['edges'],
) {
  const provinces = new Set<number>()
  const add = (edges: Front['edges']) => {
    for (const [, a, b] of edges) {
      provinces.add(a)
      provinces.add(b)
    }
  }
  for (const member of row.members ?? [row]) {
    const lines = repo.frontLines[member.track] ?? []
    // Include the inherited line on resumption, not the path through the omitted dates.
    for (const [i, sample] of member.samples.entries()) {
      if (!i || sample.period !== member.samples[i - 1].period)
        add(lines.findLast(([n]) => n <= sample.n)?.[1] ?? (member.track === row.track ? fallback : []))
    }
    const included = member.samples[0].period && new Set(member.samples.map((s) => s.n))
    for (const [n, edges] of lines)
      if (n > member.first && n <= member.last && (!included || included.has(n))) add(edges)
  }
  if (row.area)
    for (const p of repo.prov) {
      if (
        p?.[5] &&
        (row.area.regions?.includes(repo.labels.zone?.[p[0]] || -p[3]) || row.area.states?.includes(p[3]))
      )
        provinces.add(p[0])
    }
  const points = [...provinces].map((p) => repo.prov[p]).filter(Boolean)
  if (!points.length) throw Error('Missing geography for front ' + row.track)
  const states = new Map<number, number>()
  const { width, height } = repo.atlas,
    origin = points[0][1] - width / 2
  const xs = points.map((p) => origin + wrap(p[1] - origin, width)),
    ys = points.map((p) => p[2])
  const x = (Math.min(...xs) + Math.max(...xs)) / 2,
    y = (Math.min(...ys) + Math.max(...ys)) / 2
  for (const p of points) {
    if (repo.labels.states[p[3]]) states.set(p[3], (states.get(p[3]) ?? 0) + 1)
  }
  const scale = Math.min(
    7,
    (mapWidth - 92) / Math.max(1, Math.max(...xs) - Math.min(...xs)),
    (mapHeight - 80) / Math.max(1, Math.max(...ys) - Math.min(...ys)),
  )
  const half = mapHeight / (2 * scale)
  const view: View = [wrap(x, width), half * 2 > height ? height / 2 : clamp(y, half, height - half), scale]
  const names = [...states]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([id]) => repo.labels.states[id])
  return { view, title: row.title || names.join(' · ') }
}
