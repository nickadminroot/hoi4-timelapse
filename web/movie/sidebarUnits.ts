import { abbreviated, blend, type Moment, type Replay } from '../src/data'

type Value = number | null
export type Column = { values: Value[] }
type Count = { value: Value; lower?: boolean }
export type SidebarUnits = { costs: Column[]; counts?: Count[][] }

// A positive field or depot count rules out a genuine zero when prices
// are missing. These series never substitute for the cost of the inventory.
const ground = [
  'tank',
  'artillery',
  'infantry',
  'support',
  'motorized',
  'mechanized',
  'anti_air',
  'anti_tank',
  'tank_destroyer',
  'tank_aa',
]
const inventory = ground.flatMap((k) => [k === 'tank' ? 'tanks' : 'field_' + k, 'store_' + k])

// Prepare once from the columns already loaded by Replay. The player and
// selected-front plots keep their original fields, labels and scales.
export function sidebarUnits(
  repo: Replay,
  codes: string[],
  key: string,
  rows: Column[],
): SidebarUnits | undefined {
  // Use the plotted IC value itself for production, ground inventory and
  // ground losses. Only aircraft and ships need a separate count series.
  if (key === 'est_mil_ic' || key === 'loss_ground_ic') return { costs: rows }
  if (key === 'owned_ground_ic') {
    const costs = rows.map(({ values }, j) => ({
      values: values.map((price, i) =>
        price === 0 && inventory.some((field) => (repo.atIndex(codes[j], field, i) ?? 0) > 0) ? null : price,
      ),
    }))
    return { costs }
  }
  if (key === 'soldiers' || key === 'observed_casualties') return
  const airCost = key === 'owned_aircraft' ? 'owned_air_ic' : key === 'loss_aircraft' ? 'loss_air_ic' : null
  const costs = airCost
    ? codes.map((code) => ({ values: repo.clock.map((_, i) => repo.atIndex(code, airCost, i)) }))
    : rows
  const counts = codes.map((code, j) => {
    const prices = costs[j].values
    if (key === 'loss_naval_ic') {
      const hulls = repo.losses?.shipsLost(code)
      return prices.map((_, i) => ({ value: hulls?.[i] ?? null }))
    }
    let gap = false
    return prices.map((_, i): Count => {
      if (key === 'owned_naval_ic') return { value: repo.atIndex(code, 'ships', i) }
      const value = rows[j].values[i]
      if (key === 'loss_aircraft' && repo.losses?.keys.includes('week_aircraft')) {
        // A missing week with a cumulative reading flags a gap in the air log.
        if (!i || repo.meta.frames[i].run !== repo.meta.frames[i - 1].run) gap = false
        if (value != null && repo.atIndex(code, 'week_aircraft', i) == null) gap = true
      }
      return { value: gap && !value ? null : value, lower: gap }
    })
  })
  // A positive inventory with no priced models has no vertical position.
  // Preserve the original series and keep zero for a confirmed empty stock.
  const geometry = costs.map(({ values }, j) => ({
    values: values.map((price, i) => (price === 0 && counts[j][i].value ? null : price)),
  }))
  return { costs: geometry, counts }
}

function minimum(n: number) {
  // Rounding a lower bound upward, even in an abbreviation, overstates it.
  const step = n >= 1e6 ? 10000 : n >= 10000 ? 100 : 1
  return n < 1 ? '—' : abbreviated(Math.floor(n / step) * step)
}

export function sidebarLabels({ counts, costs: history }: SidebarUnits, m: Moment, costs: Value[]) {
  if (!counts) return costs.map((cost) => (cost == null ? '—' : abbreviated(cost)))
  return counts.map((row, j) => {
    const a = row[m.left.i],
      b = row[m.right.i]
    const t = history[j].values[m.right.i] == null ? 0 : m.t
    const value = blend(a.value, b.value, t)
    if (value == null || costs[j] == null || (value === 0 && costs[j] !== 0)) return '—'
    const interpolated = t > 0 && b.value != null && b.value !== a.value
    if (a.lower || (interpolated && b.lower)) return minimum(value)
    return abbreviated(value)
  })
}
