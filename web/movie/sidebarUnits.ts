import { abbreviated, blend, type Moment, type Replay } from '../src/data'

type Value = number | null
export type Column = { values: Value[] }
type Count = { value: Value; lower?: boolean; estimated?: boolean }
export type SidebarUnits = { costs: Column[]; counts: Count[][] }

// timeline._group assigns each model to at most one of these classes. Guns,
// rocket artillery and SPGs are already in field_artillery. Aircraft, other
// subtypes and observed_equipment would overlap or mix separate ledgers.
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

function groundCount(repo: Replay, code: string, i: number, keys: string[], cost: Value): Count {
  // No physical series for issued deployment orders, unclassified models,
  // supply losses or combat reports recovered outside the national log.
  let value = 0,
    missing = false
  for (const k of keys) {
    const n = repo.atIndex(code, k, i)
    if (n == null) missing = true
    else if (n > 0) value += n
  }
  if (value) return { value, lower: true }
  return { value: !missing && cost === 0 ? 0 : null }
}

// Prepare once from the columns already loaded by Replay. The player and
// selected-front plots keep their original fields, labels and scales.
export function sidebarUnits(
  repo: Replay,
  codes: string[],
  key: string,
  rows: Column[],
): SidebarUnits | undefined {
  // For military output and ground losses the label uses the same IC as the curve.
  if (key === 'est_mil_ic' || key === 'loss_ground_ic')
    return { costs: rows, counts: rows.map((row) => row.values.map((value) => ({ value, estimated: true }))) }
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
    return prices.map((price, i): Count => {
      if (key === 'owned_ground_ic') return groundCount(repo, code, i, inventory, price)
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
