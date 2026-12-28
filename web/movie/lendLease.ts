// Flows move the same IC and pieces between annual receipts. The factory
// tables stay gross. Losses are already debited to the owner at loss time.
import type { AnnualMetric } from './scene'
import type { Band, Column, Side, Totals } from './finaleData'
import type { Quantity } from './quantities'

export type Transfer = {
  frame: number
  year: number
  from: Side
  to: Side
  source: 'origion' | 'diplomacy'
  group: 'general' | 'tanks' | 'air' | 'unknown'
  type: string
  units: number | null
  ic: number | null
}
type Movement = Omit<Transfer, 'source' | 'frame'>
export type Ledger = { flows: Transfer[]; losses: Movement[]; significant: boolean }
export type Origin = { from: Side; to: Side; received: number | null; lost: number | null }

function sum(a: number | null, b: number | null, sign: number) {
  return a == null || b == null ? null : a + sign * b
}
function quantity(q: Quantity | undefined, change: number | null): Quantity {
  return { ...q, value: sum(q?.value ?? null, change, 1) }
}

export function receipts(
  stats: Totals,
  sides: readonly Side[],
  metric: AnnualMetric,
  columns: Column[][],
  keys: string[],
  group: string | undefined,
  subtype: (group: string, type: string) => string,
) {
  const ledger = stats.lendLease
  if (!ledger || (!ledger.flows.length && !ledger.losses.length) || (metric !== 'production' && !group))
    return
  const origins = new Map<string, Origin>()
  const changes: { flow: Movement; loss: boolean; row: number; column: number; key: string }[] = []
  const touched = new Set<Column>()
  const years = new Map(stats.years.map((year, i) => [year, i]))
  for (const loss of [false, true])
    for (const flow of loss ? ledger.losses : ledger.flows) {
      if (group && flow.group !== group) continue
      const year = years.get(flow.year)
      if (year == null) continue
      const key = group ? subtype(group, flow.type) : flow.group
      const id = keys.includes(key) ? key : 'other'
      const place = JSON.stringify([flow.from, flow.to])
      const total = origins.get(place) ?? { from: flow.from, to: flow.to, received: 0, lost: 0 }
      const field = loss ? 'lost' : 'received'
      total[field] = sum(total[field], group ? flow.units : flow.ic, 1)
      origins.set(place, total)
      changes.push({ flow, loss, row: year, column: sides.indexOf(flow.to), key: id })
      if (loss) continue
      for (const [side, sign] of [
        [flow.from, -1],
        [flow.to, 1],
      ] as const) {
        const j = sides.indexOf(side)
        if (j < 0) continue
        const row = columns[year][j]
        touched.add(row)
        if (flow.ic == null) row.lower = true
        else row.value = sum(row.value, flow.ic, sign)
        const change = flow.units == null ? null : sign * flow.units
        row.units = quantity(row.units, change)

        let band: Band | undefined = row.bands.find((b) => b.key === id)
        if (!band) {
          band = { key: id, amount: 0, units: { value: 0 } }
          row.bands.push(band)
        }
        band.amount += sign * (flow.ic ?? 0)
        band.units = quantity(band.units, change)
      }
    }
  for (const row of touched) {
    // A closed agreement can leave IC without models. Never spread the
    // unknown share across known equipment. Stock exports can exceed output.
    const value = row.bands.reduce((s, b) => s + b.amount, 0)
    if (row.bands.some((b) => b.amount < 0) || (row.value != null && Math.abs(value - row.value) > 0.001))
      row.bands = []
    else
      row.bands = row.bands.filter((b) => b.amount).sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key))
  }
  return {
    origins: [...origins.values()],
    changes,
    visible: ledger.significant || (!ledger.flows.length && !!changes.length),
  }
}

// Split both ledgers *after* air roles have been coarsened consistently.
// Recolour existing losses in place. Never add them to the owner's total.
export function donorBands(made: Column[][], lost: Column[][], transfers: ReturnType<typeof receipts>) {
  if (!transfers) return
  for (const { flow, loss, row, column, key } of transfers.changes) {
    if (column < 0 || !flow.ic) continue
    const cell = (loss ? lost : made)[row][column]
    let band = cell.bands.find((b) => !b.donor && b.key === key)
    if (!band && key.includes('fighter')) band = cell.bands.find((b) => !b.donor && b.key === 'fighter')
    if (!band && key.includes('bomber')) band = cell.bands.find((b) => !b.donor && b.key === 'bomber')
    if (!band || !band.amount) continue
    const amount = Math.min(band.amount, flow.ic)
    const units = flow.units == null ? null : Math.min(band.units?.value ?? flow.units, flow.units)
    band.amount -= amount
    band.units = quantity(band.units, units == null ? null : -units)
    let part = cell.bands.find((b) => b.donor === flow.from && b.key === band.key)
    if (!part) {
      part = { key: band.key, donor: flow.from, amount: 0, units: { value: 0 } }
      cell.bands.push(part)
    }
    part.amount += amount
    part.units = quantity(part.units, units)
    if (band.amount < 1e-7) cell.bands = cell.bands.filter((b) => b !== band)
  }
}
