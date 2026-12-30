import { donorBands } from './lendLease'
import { camps } from '../src/camps'
import { fmt, type Dict, type Replay } from '../src/data'
import {
  columnTotals,
  comparison,
  families,
  subtypeName,
  type Band,
  type Column,
  type Comparison,
  type Side,
  type Totals,
} from './finaleData'
import { combine, quantityText, type Quantity } from './quantities'
import type { AnnualMetric, Scene } from './scene'

export type Annual = Comparison & { losses?: Pick<Comparison, 'columns' | 'totals'> }
type Measure = Omit<Column, 'bands'>

// Production and losses share a calendar. Keep both halves and their balance
// together, including zeroes after the first activity and the full totals.
export function activeYears(full: Annual) {
  const offset = full.columns.findIndex((rows, i) =>
    [...rows, ...(full.losses?.columns[i] ?? [])].some(
      (r) => r.value || r.units?.value || r.bands.some((b) => b.amount),
    ),
  )
  if (offset <= 0) return { chart: full, offset: 0 }
  const { losses } = full
  return {
    offset,
    chart: {
      ...full,
      columns: full.columns.slice(offset),
      losses: losses && { ...losses, columns: losses.columns.slice(offset) },
    },
  }
}

export function reading(row: Measure, metric: AnnualMetric): Quantity {
  return metric === 'production' || metric === 'casualties' ? row : (row.units ?? { value: null })
}

export function bandText(band: Band, metric: AnnualMetric, net: boolean, dir: number) {
  if (metric === 'casualties') return fmt(band.amount)
  if (band.key === 'unknown') return `${net ? signed(-dir * band.amount) : fmt(band.amount)} IC`
  return net ? signed(band.units?.value ?? null) : quantityText(band.units ?? { value: null })
}

export function balanceValue(made: Quantity, lost: Quantity) {
  if (made.value == null || lost.value == null || (made.lower && lost.lower)) return null
  return made.value - lost.value
}

export function signed(raw: number | null) {
  if (raw == null) return '—'
  const value = Math.sign(raw) * Math.round(Math.abs(raw))
  return (value > 0 ? '+' : value < 0 ? '−' : '') + fmt(Math.abs(value))
}

export function balanceText(made: Quantity, lost: Quantity) {
  return signed(balanceValue(made, lost))
}

// Some wing reports retain their role but have lost the exact model.
// Only coarsen the affected family, side and year on both sides of the
// subtraction. Otherwise every unspecified fighter becomes a phantom loss.
function airBands(made: Column, lost: Column, legacy: boolean) {
  const unknown = new Set(lost.bands.map((b) => b.key))
  const group = (key: string) => {
    if (key.includes('fighter')) return legacy || unknown.has('fighter_unspecified') ? 'fighter' : key
    if (key.includes('bomber')) return legacy || unknown.has('bomber') ? 'bomber' : key
    if (key === 'cas') return key
    return legacy || unknown.has('misc_air') ? 'misc_air' : key
  }
  const merge = (row: Column) => {
    const types = new Map<string, Band[]>()
    for (const band of row.bands) {
      const key = group(band.key),
        list = types.get(key) ?? []
      list.push(band)
      types.set(key, list)
    }
    row.bands = families('aircraftProduction').flatMap((key) => {
      const bands = types.get(key)
      return bands
        ? [
            {
              key,
              amount: bands.reduce((n, b) => n + b.amount, 0),
              units: combine(bands.map((b) => b.units ?? { value: null })),
            },
          ]
        : []
    })
  }
  merge(made)
  merge(lost)
}

type LossSeries = NonNullable<Totals['sides']['F:A']['groundLosses']>['general']
function lossBands(detail: Dict<LossSeries>, year: number, group: string, metric: AnnualMetric) {
  const keys = families(metric)
  const bands: Band[] = []
  for (const [sub, byYear] of Object.entries(detail)) {
    const part = byYear[year]
    if (!part?.value) continue
    const key = subtypeName(group, sub)
    bands.push({
      key: keys.includes(key) || (group === 'air' && key === 'fighter_unspecified') ? key : 'other',
      amount: part.value,
      units: { value: part.units, lower: part.unitsLower },
    })
  }
  return bands.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key))
}

export function annualBalance(
  repo: Replay,
  scene: Scene,
  stats: Totals,
  metric: AnnualMetric,
  sides: readonly Side[] = camps,
): Annual {
  const output = comparison(repo, scene, stats, metric, sides)
  if (metric === 'casualties') return output
  if (metric === 'navalProduction')
    return { ...output, losses: comparison(repo, scene, stats, 'navalLoss', sides) }
  const planes =
    metric === 'aircraftProduction' || metric === 'production'
      ? comparison(repo, scene, stats, 'aircraft', sides)
      : undefined
  const columns = stats.years.map((year, i) =>
    sides.map((side, j): Column => {
      const data = stats.sides[side],
        air = planes?.columns[i][j]
      if (metric === 'aircraftProduction') {
        const lost = { ...air! }
        if (data.airLossTypes) lost.bands = lossBands(data.airLossTypes, year, 'air', metric)
        airBands(output.columns[i][j], lost, !data.airLossTypes)
        return lost
      }
      const ground = (key: 'general' | 'tanks'): Column => {
        const row = data.groundLosses?.[key][year]
        if (!row || stats.ends[i] == null) return { value: null, bands: [], lower: false }
        const bands =
          metric === 'production' ? [] : lossBands(data.groundLossTypes?.[key] ?? {}, year, key, metric)
        return {
          value: row.value,
          lower: row.lower,
          units: { value: row.units, lower: row.unitsLower },
          bands,
        }
      }
      if (metric === 'tankProduction') return ground('tanks')
      if (metric === 'equipmentProduction') return ground('general')
      const parts = [ground('general'), air!, ground('tanks')]
      const total = combine(parts)
      const bands = parts.flatMap((row, k) =>
        row.value ? [{ key: ['general', 'air', 'tanks'][k], amount: row.value, units: row.units }] : [],
      )
      return { value: total.value, lower: !!total.lower, bands }
    }),
  )
  donorBands(output.columns, columns, output.transfers)
  return { ...output, losses: { columns, totals: columnTotals(columns) } }
}

// The IC and physical ledgers are independent. For example, a navy can build
// two expensive submarines and lose three cheaper ones. Height follows IC,
// the printed figure still has to say −1. A missing cell is not a zero.
export function balanceBands(made: Column, lost: Column, metric: AnnualMetric) {
  const net = balanceValue(made, lost)
  const gain: Column = { value: 0, lower: false, bands: [] }
  const deficit: Column = { value: 0, lower: false, bands: [] }
  const id = (key: string, donor?: Side) => JSON.stringify([key, donor])
  const split = (row: Column) => {
    const bands = new Map<string, Band>()
    let sum = 0
    for (const part of row.bands) {
      const prev = bands.get(id(part.key, part.donor))
      bands.set(
        id(part.key, part.donor),
        prev
          ? {
              ...part,
              amount: part.amount + prev.amount,
              units: combine([part.units ?? { value: null }, prev.units ?? { value: null }]),
            }
          : part,
      )
      sum += part.amount
    }
    // The legacy aggregate may not have a breakdown. Preserve its actual
    // net instead of manufacturing a surplus of one type and a loss of another.
    if (row.value == null || Math.abs(sum - row.value) > Math.max(0.001, row.value * 1e-7)) return
    return bands
  }
  const a = split(made),
    b = split(lost)
  if (net != null && a && b) {
    const qty = (band?: Band): Quantity => (band ? (band.units ?? { value: null }) : { value: 0 })
    // Domestic bars first, then each donor's contribution at the outer edge.
    // A deficit from older equipment must not cancel a domestic gain.
    const donors = new Set([undefined, ...made.bands.map((b) => b.donor), ...lost.bands.map((b) => b.donor)])
    for (const donor of donors)
      for (const key of families(metric)) {
        const start = a.get(id(key, donor)),
          end = b.get(id(key, donor))
        const change = (start?.amount ?? 0) - (end?.amount ?? 0)
        if (!change) continue
        const units = { value: balanceValue(qty(start), qty(end)) }
        const dest = change > 0 ? gain : deficit,
          amount = Math.abs(change)
        dest.value = dest.value! + amount
        dest.bands.push({ key, amount, units, ...(donor ? { donor } : {}) })
      }
  } else if (net != null) (net > 0 ? gain : deficit).value = Math.abs(net)
  return { net, gain, deficit }
}

// A transfer can debit an unknown type or draw from last year's stock.
// Preserve the other types at their original IC height. The signed debit
// remains in the total and in the deficit half of the balance.
export function stackValue(row: Column) {
  const debit = row.bands.reduce((sum, b) => sum + Math.min(0, b.amount), 0)
  return Math.max(0, (row.value ?? 0) - debit)
}

// Use the extrema of both stacks, not just their net. Gains and deficits
// in different classes can cancel completely. All four spans share px/IC.
export function annualGeometry(
  { columns, losses, metric }: Annual,
  top: number,
  bottom: number,
  separation: number,
) {
  const peak = (rows: Column[][]) => Math.max(0, ...rows.flat().map(stackValue))
  const changes = losses
    ? columns.map((pair, i) => pair.map((row, j) => balanceBands(row, losses.columns[i][j], metric)))
    : []
  const up = peak(columns),
    down = losses ? peak(losses.columns) : 0
  const gain = Math.max(0, ...changes.flat().map((c) => c.gain.value!)),
    deficit = Math.max(0, ...changes.flat().map((c) => c.deficit.value!))
  const span = up + down + gain + deficit
  const available = bottom - top - (losses ? separation : 0)
  const scale = available / (span || 1)
  const base = span ? top + up * scale : top + available / 2
  const divider = losses && span ? base + down * scale : losses ? base : bottom
  return { changes, scale, base, divider, bottom, balanceBase: bottom - deficit * scale }
}
