import { addHours, clamp, dateLabel, locate } from '../src/data'
import { crossings, ranksAt } from './ranking'
import { absoluteAxis, firstActivity, yearHours, yearTicks } from './absoluteAxis'

export type Contribution = {
  tag: string
  impact: number
  history: number[]
  increments?: [number, number][]
  events?: [number, number][]
  icEvents?: [number, number][]
  player: boolean
}

function cumulativeImpact(rows: Contribution[], clock: number[], dated: boolean | undefined) {
  return rows.map((row) => {
    const values = new Float64Array(clock.length)
    if (dated) {
      for (const [index, amount] of row.increments!) values[index] += amount
    } else {
      // Older reports only have annual buckets. Never infer a day within a year.
      row.history.forEach((v, i) => {
        values[i + 1] = v
      })
    }
    for (let i = 1; i < values.length; i++) values[i] += values[i - 1]
    values[values.length - 1] = row.impact // eliminate accumulated round-off at the final save
    return values
  })
}

function countryTotals(rows: Contribution[], length: number, key: 'events' | 'icEvents') {
  return rows.map((row) => {
    const line = new Float64Array(length)
    for (const [i, amount] of row[key] ?? []) line[i] += amount
    for (let j = 1; j < length; j++) line[j] += line[j - 1]
    return line
  })
}

// Only the pie and table use weighted combat scores. The graph has a
// separate ledger of manpower or aircraft replacement IC, on the same observation clock.
export function contributionHistory(
  rows: Contribution[],
  years: number[],
  hours?: number[],
  minors: Contribution[] = [],
  air = false,
) {
  const dated = hours && hours.length > 1 && hours.at(-1)! > hours[0] && rows.every((r) => r.increments)
  const observations = dated ? hours : Array.from({ length: years.length + 1 }, (_, i) => i)
  const metric = air ? 'icEvents' : 'events'
  const observed = dated ? countryTotals(rows, observations.length, metric) : []
  // Accumulate before clipping. The impact and aircraft count may include
  // earlier events even when the first priced loss comes later.
  const start = firstActivity(observed)
  const visible = (line: Float64Array) => line.subarray(start)
  const clock = observations.slice(start)
  const from = clock[0],
    span = clock.at(-1)! - from || 1
  const x = clock.map((h) => (h - from) / span)
  const curves = cumulativeImpact(rows, observations, dated).map(visible)
  const lines = observed.map(visible)
  const minorLines = dated ? countryTotals(minors, observations.length, metric).map(visible) : []
  const labels = dated && air ? countryTotals(rows, observations.length, 'events').map(visible) : lines
  const peak = Math.max(0, ...lines.map((line) => line.at(-1)!))
  const axis = absoluteAxis(peak)
  const ticks = dated ? yearTicks(from, clock.at(-1)!, 0.096) : []
  const changes = crossings(
    curves,
    x,
    rows.findIndex((r) => r.tag === 'rest'),
    dated,
  )
  return {
    dated,
    clock,
    x,
    curves,
    lines,
    labels,
    minorLines,
    axis,
    peak,
    ticks,
    changes,
    years,
    players: rows.map((r) => r.player),
  }
}

export type ContributionHistory = ReturnType<typeof contributionHistory>

export function contributionAt(history: ContributionHistory, time: number) {
  const { x, clock, curves, changes, dated, players, years } = history
  const elapsed = (time - 0.45) / 7.6
  const progress = clamp(elapsed, 0, 1)
  // Rightmost save at the same game hour includes all changes made while paused.
  const i = locate(x, progress)
  const fraction = dated && i + 1 < x.length ? (progress - x[i]) / (x[i + 1] - x[i]) : 0
  const read = (v: Float64Array) => (fraction ? v[i] + (v[i + 1] - v[i]) * fraction : v[i])
  const values = curves.map(read)
  const total = values.reduce((sum, v) => sum + v, 0)
  const shares = values.map((v) => (total > 0 ? v / total : null))
  const playerShare = total > 0 ? shares.reduce<number>((n, v, j) => n + (players[j] ? v! : 0), 0) : null
  const ranks = ranksAt(curves.length, changes, elapsed)
  const hour = clock[0] + (clock.at(-1)! - clock[0]) * progress
  const date = dated
    ? dateLabel(addHours(`${Math.floor(hour / yearHours) - 5000}-01-01 00:00`, hour % yearHours), 'short')
    : i > 0
      ? String(years[i - 1])
      : ''
  const interpolated = fraction > 1e-8 && fraction < 1 - 1e-8
  return {
    i,
    edge: dated && clock.at(-1) !== clock[0] ? progress : x[i],
    amounts: history.lines.map(read),
    counts: history.labels.map(read),
    minorValues: history.minorLines.map(read),
    values,
    shares,
    total,
    playerShare,
    ranks,
    date,
    interpolated,
  }
}
