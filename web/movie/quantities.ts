// Costs and quantities have independent coverage. A completed aircraft may
// have no known price, and a production line may have no confirmed delivery.
import { fmt, type Dict } from '../src/data'
import type { Matrix, Slice } from './finaleData'

export type Quantity = { value: number | null; lower?: boolean; estimated?: boolean }
type Flags = Pick<Quantity, 'lower' | 'estimated'>
type Metrics = 'output' | 'production' | 'equipment'
type Cells<T> = Record<Metrics, Dict<Dict<T>>> & { productionTypes?: Dict<Dict<Dict<T>>> }
export type OutputUnits = Cells<number | null> & { detail: Cells<Flags> }

export function combine(values: Quantity[]): Quantity {
  let value: number | null = null,
    lower = false,
    estimated = false
  for (const n of values) {
    if (n.value != null) value = (value ?? 0) + n.value
    lower ||= !!n.lower || n.value == null
    estimated ||= !!n.estimated
  }
  return { value: lower && !value ? null : value, lower, estimated }
}
export function quantityText({ value }: Quantity, progress = 1) {
  return value == null ? '—' : fmt(value * progress)
}
function cell(units: OutputUnits | undefined, metric: Metrics, key: string, part: string): Quantity {
  return { value: units?.[metric][key]?.[part] ?? null, ...units?.detail?.[metric]?.[key]?.[part] }
}
export function annualCount(costs: Matrix, units: OutputUnits | undefined, year: number): Quantity {
  if (!units) return { value: null }
  const entries = Object.keys(costs).filter((k) => costs[k][year] != null)
  return entries.length
    ? combine(entries.map((k) => cell(units, 'production', k, String(year))))
    : { value: 0 }
}
export function countryCount(years: Dict<number>, units: OutputUnits | undefined, tag: string) {
  return combine(Object.keys(years).map((y) => cell(units, 'output', tag, y)))
}
// Pool the same countries or types as the cost ranking, even when a cheaper
// producer made many more items than the countries at the top.
export function rowQuantities(rows: Slice[], costs: Matrix, units: OutputUnits | undefined, metric: Metrics) {
  const keys = new Set(rows.map((row) => row.key))
  return rows.map(({ key }) => {
    const members = key === 'rest' ? Object.keys(costs).filter((k) => k === key || !keys.has(k)) : [key]
    return combine(
      members.flatMap((k) => Object.keys(costs[k] ?? {}).map((part) => cell(units, metric, k, part))),
    )
  })
}
export function subtypeQuantities(
  rows: Slice[],
  group: Slice,
  units: OutputUnits | undefined,
  name: (g: string, key: string) => string,
) {
  const keep = new Set(rows.map((row) => row.key))
  return rows.map((row) =>
    combine(
      Object.keys(group.parts)
        .filter((key) => {
          const id = name(group.key, key)
          return row.key === 'rest' ? !keep.has(id) : id === row.key
        })
        .map((key) => cell(units, 'equipment', group.key, key)),
    ),
  )
}
