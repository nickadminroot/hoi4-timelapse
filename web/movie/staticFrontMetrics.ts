import type { Replay } from '../src/data'
import { supplyKey } from '../src/supply'
import { costKeys, damage, forces, lossRows, type History, type Reading } from './frontHistory'

export type Trace = { mean: Reading; points: (number | null)[] }
export type Profile = [Trace, Trace]
const missing: Reading = { value: null, sign: '' }

// Use HOI4 hours, not the strictly increasing playback clock. A zero-time
// observation can contain new events, but adds no time to the denominator.
export function overview(row: History, frames: Pick<Replay['meta']['frames'][number], 'hours'>[]) {
  const { samples } = row
  const dates = samples.map((s) => frames[s.n - 1].hours)
  const starts = samples.map(
    (s, i) => !i || s.period !== samples[i - 1].period || s.n !== samples[i - 1].n + 1,
  )
  const intervals = dates.map((t, i) => (starts[i] ? 0 : Math.max(0, t - dates[i - 1]) / 24))
  const days = intervals.reduce((a, b) => a + b, 0)
  const span = dates.at(-1)! - dates[0]
  const time = dates.map((t) => (span ? (t - dates[0]) / span : 0))
  const series: Record<string, Profile> = {}
  const pair = (make: (j: number) => Trace): Profile => [make(0), make(1)]

  // Average quantities and costs independently. A missing price must not erase
  // the count, and the mean cost cannot be inferred from the mean count.
  for (const key of [...forces, ...costKeys, 'issued_units', supplyKey])
    series[key] = pair((j) => {
      const values = samples.map((s) => s.values[key][j])
      const points = values.map((v) => v.value)
      let total = 0,
        weight = 0,
        sign = '',
        known = 0
      for (const [i, dt] of intervals.entries()) {
        if (!dt || points[i - 1] == null || points[i] == null) continue
        known += dt
        // Each measurement contributes half of the neighbouring intervals.
        // A division's supply ratio is weighted by its demand as in the player.
        for (const n of [i - 1, i]) {
          const w = (dt / 2) * (key === supplyKey ? samples[n].supply[j].supply_need! : 1)
          total += points[n]! * w
          weight += w
          if (sign !== '≥') sign = values[n].sign || sign
        }
      }
      // Do not split the bar using costs averaged over different spans.
      if (known < days && costKeys.includes(key)) return { mean: missing, points }
      const mean = weight
        ? { value: total / weight, sign: sign || (known < days ? '≈' : '') }
        : days
          ? missing
          : values.at(-1)!
      return { mean, points }
    })

  // Interval deltas and totals share a denominator. Repeated saves and a
  // report at the start of a span belong to that span's nearest interval.
  const dailyRate = ({ value, sign }: Reading) =>
    days && value != null ? { value: value / days, sign } : missing
  const rates = (amounts: (number | null)[], sum: Reading): Trace => {
    const points: (number | null)[] = Array(samples.length).fill(null)
    let first = 0,
      latest = -1,
      pending = 0,
      seen = false
    for (let i = 0; i <= samples.length; i++) {
      if (i === samples.length || starts[i]) {
        if (seen && latest >= 0) points[latest] = (points[latest] ?? 0) + pending / intervals[latest]
        first = i
        latest = -1
        pending = 0
        seen = false
      }
      if (amounts[i] != null) {
        pending += amounts[i]!
        seen = true
      }
      if (!intervals[i]) continue
      if (seen) {
        points[i] = pending / intervals[i]
        if (latest < 0) points[first] = points[i]
      }
      latest = i
      pending = 0
      seen = false
    }
    return { mean: dailyRate(sum), points }
  }
  damage.forEach((key, index) => {
    series[key] = pair((j) => {
      const observations = samples.map((s) => s.inflicted?.[j]?.[index] ?? missing)
      const delta = observations.map((v) => v.value)
      const values = delta.filter((v) => v != null)
      const sum = values.reduce((a, b) => a + b, 0)
      const partial = values.length !== samples.length || observations.some((v) => v.sign === '≥')
      return rates(delta, partial && !sum ? missing : { value: sum, sign: partial ? '≥' : '' })
    })
  })
  const daily: Record<string, Reading[]> = {}
  const totals = lossRows.map(({ key, total, plot, priced }) => {
    const ledger = pair((j) => ({
      mean: samples.at(-1)!.values[plot.total][j],
      points: samples.map((s) => s.values[plot.total][j].value),
    }))
    series[key] = pair((j) => {
      const { points, mean } = ledger[j]
      let old = 0
      return rates(
        points.map((value) => {
          if (value == null) return null
          const diff = Math.max(0, value - old)
          old = value
          return diff
        }),
        mean,
      )
    })
    // Use the same readings as the last video frame, before rounding.
    const labels = samples.at(-1)!.values[total]
    daily[key] = labels.map(dailyRate)
    return { key, ledger, labels, priced }
  })
  return { series, totals, daily, days, time, starts }
}
