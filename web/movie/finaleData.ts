import { receipts, type Ledger } from './lendLease'
import { annualCount, combine, type OutputUnits, type Quantity } from './quantities'
import { camps } from '../src/camps'
import { dateLabel, parts, type Dict, type Replay } from '../src/data'
import { msg } from '../src/i18n'
import { frontHistories, type FrontStock } from './frontHistory'
import type { AnnualMetric, Plan, Scene } from './scene'

export type Side = `F:${string}`
export type Matrix = Dict<Dict<number>>
export type National = 'output' | 'inflicted' | 'lost'
type Report = Record<National | 'equipment', Matrix> & {
  units?: OutputUnits
  deliveries?: import('./contributions').ContributionLog['deliveries']
  battles?: import('./contributions').ContributionLog['battles']
  visible?: string[]
  flags: Dict<[string, string, string]>
}
type GroundLosses = Record<
  'general' | 'tanks',
  Dict<{
    value: number | null
    units: number | null
    lower: boolean
    unitsLower: boolean
  }>
>
export type Totals = {
  bombing?: import('./bombingPage').Bombing
  lendLease?: Ledger
  naval?: import('./navalData').NavalData
  designs?: import('../src/designData').DesignData
  trade?: import('../src/trade').TradeHistory
  economy?: import('./economyData').EconomyData
  honours?: import('./honours').Honours
  pocketUnits?: import('./pocketLosses').PocketUnits
  frontStock?: FrontStock
  deployments?: import('./theatreForces').Deployments
  frontCounts?: import('./frontHistory').FrontCounts
  frontDamage?: import('./frontHistory').FrontDamage
  playerFronts?: Plan['playerFronts']
  years: number[]
  partial: number[]
  ends: (number | null)[]
  sides: Record<
    string,
    Report & {
      producers: Dict<Matrix>
      production: Matrix
      productionTypes?: Dict<Matrix>
      casualties: Matrix
      aircraft: Matrix | null
      airGaps: number[]
      aircraftIC?: Matrix | null
      aircraftICGaps?: number[]
      airLossTypes?: Dict<GroundLosses['general']>
      groundLosses?: GroundLosses
      groundLossTypes?: { [K in keyof GroundLosses]: Dict<GroundLosses[K]> }
      equipmentUnits?: Dict<number | null>
      equipmentGaps?: number[]
    }
  >
}
export type Slice = { key: string; value: number; parts: Dict<number> }
const text = msg.finale
// A partial column identifies its own bounds. Keep full years as single ticks.
export function outputYears(
  { years, partial }: Pick<Totals, 'years' | 'partial'>,
  start: string,
  end: string,
) {
  const first = parts(start),
    last = parts(end)
  return years.map((year) => {
    if (!partial.includes(year)) return String(year)
    const from = first.y === year && (first.m !== 1 || first.d !== 1 || first.h > 0)
    if (!from) return text.untilDate(dateLabel(end, 'short'))
    if (last.y !== year) return text.fromDate(dateLabel(start, 'short'))
    return `${dateLabel(start, 'mini')} – ${dateLabel(end, 'short')}`
  })
}
export const groups: Dict<string> = {
  general: text.general,
  air: msg.aircraft,
  tanks: msg.lossesArmour,
}
export const equipmentName: Dict<string> = {
  infantry: msg.infantry,
  support: msg.supportEquipment,
  artillery: msg.artillery,
  anti_air: msg.antiAirGuns,
  anti_tank: msg.atGuns,
  motorized: msg.trucks,
  mechanized: msg.mechanized,
  helicopter: text.helicopter,
  train: msg.trains,
  armored: text.armored,
  heavy: msg.heavy,
  light: msg.light,
  medium: msg.medium,
  super_heavy: msg.superHeavy,
  amphibious: msg.amphibious,
  modern: msg.modern,
  flame: text.flame,
  destroyer: msg.tankDestroyers,
  spg: text.spg,
  aa: msg.bureauSpAntiAir,
  fighter: msg.lossesFighters,
  nav_bomber: msg.metricsNavalBombers,
  cas: msg.closeAirSupport,
  tac_bomber: msg.tacticalBombers,
  heavy_fighter: msg.heavyFighters,
  strat_bomber: msg.strategicBombers,
  transport_plane: msg.transportPlanes,
  small: text.small,
  medium_air: msg.medium,
  large: text.large,
  other: msg.other,
}
export const total = (rows: Slice[]) => rows.reduce((s, row) => s + row.value, 0)
export function rank(matrix: Matrix, limit = 9): Slice[] {
  const rows = Object.entries(matrix)
    .map(([key, parts]) => ({
      key,
      parts,
      value: Object.values(parts).reduce((s, n) => s + n, 0),
    }))
    .filter((d) => d.value > 0)
    .sort((a, b) => b.value - a.value)
  const rest = rows.findIndex((r) => r.key === 'rest')
  if (rest >= 0) rows.push(...rows.splice(rest, 1))
  if (rows.length <= limit) return rows
  const tail = rows.splice(limit - 1),
    parts: Dict<number> = {}
  for (const row of tail) for (const [key, n] of Object.entries(row.parts)) parts[key] = (parts[key] ?? 0) + n
  return [...rows, { key: 'rest', parts, value: total(tail) }]
}
// Preserve camp totals and sub-splits. Selection must not change the scale of a chart.
export function grouped(matrix: Matrix, visible?: string[]) {
  if (!visible) return matrix
  const keep = new Set(visible),
    rows: Matrix = {}
  for (const [tag, values] of Object.entries(matrix)) {
    const dest = (rows[keep.has(tag) ? tag : 'rest'] ??= {})
    for (const [k, n] of Object.entries(values)) dest[k] = (dest[k] ?? 0) + n
  }
  return rows
}
// A player's place in the register is independent of arc length or production.
export function register(data: Report) {
  const ids = new Set(data.visible ?? [data.output, data.inflicted, data.lost].flatMap(Object.keys))
  const sum = (v: Dict<number> = {}) => Object.values(v).reduce((a, b) => a + b, 0)
  return Array.from(ids, (id) => ({
    id,
    years: data.output[id] ?? {},
    output: sum(data.output[id]),
    inflicted: sum(data.inflicted[id]),
    lost: sum(data.lost[id]),
  })).sort((a, b) => b.output - a.output || b.inflicted - a.inflicted || b.lost - a.lost)
}
export function subtypeName(group: string, key: string) {
  if (group === 'air' && key === 'medium') return 'medium_air'
  if (group === 'tanks' && key === 'artillery') return 'spg'
  return key
}
export function subtypes(group: Slice, producers?: Matrix) {
  const types: Matrix = {}
  for (const [key, n] of Object.entries(group.parts)) {
    types[subtypeName(group.key, key)] = producers?.[key] ?? { value: n }
  }
  return rank(types)
}
// A flag needs about 26 px of arc on the outer ring. Pool smaller
// contributions within each subtype, preserving its full angle and total.
export function producerBands(parts: Dict<number>, total: number, visible?: string[]): Band[] {
  const bands: Band[] = []
  let rest = 0
  for (const [key, amount] of Object.entries(parts)) {
    if ((!visible || visible.includes(key)) && amount >= total * 0.014) bands.push({ key, amount })
    else rest += amount
  }
  bands.sort((a, b) => b.amount - a.amount)
  if (rest > 0) bands.push({ key: 'rest', amount: rest })
  return bands
}
export type Pair = {
  name: string
  values: (number | null)[]
  estimated?: boolean[]
}
export function fronts(
  repo: Replay,
  scene: Scene,
  selected: [number, string][],
  periods?: Plan['playerFronts'],
): Pair[] {
  // Use exactly the same time cuts, carry and coverage as the detailed pages.
  if (periods)
    return frontHistories(repo, scene, selected, undefined, periods).map((row) => {
      const end = row.samples.at(-1)!
      const pair = camps.map((k) => end.values.front_losses[end.codes.indexOf(k)])
      if (!pair.every(Boolean)) throw Error('Missing camp on front ' + row.track)
      return {
        name: row.title!,
        values: pair.map((v) => v.value),
        estimated: pair.map((v) => !!v.sign),
      }
    })
  return selected.map(([track, name]) => {
    const points = repo.series.fronts[track]?.points
    const end = points?.findLast(([n]) => n <= scene.to)
    if (!end || end[0] < scene.from) throw Error('Front outside scene: ' + track)
    const before = points.findLast(([n]) => n <= scene.from)
    const delta = (k: Side, field: string) => {
      const value = end[2][k]?.[field]
      if (value == null || (before && before[2][k]?.[field] == null))
        throw Error('Missing camp or field on front ' + track + ': ' + k + ' ' + field)
      return value - (before?.[2][k][field] ?? 0)
    }
    return {
      name,
      values: camps.map((k) => delta(k, 'front_losses')),
      estimated: camps.map((k) => delta(k, 'estimated_losses') > 0),
    }
  })
}

// A stack is a partition of one camp's annual value. Separate the cost
// ledger's equipment families from its overlapping causes and recoveries.
export type Band = { donor?: Side; key: string; amount: number; units?: Quantity }
export type Column = {
  value: number | null
  bands: Band[]
  lower: boolean
  estimated?: boolean
  units?: Quantity
}
export type Comparison = {
  transfers?: ReturnType<typeof receipts>
  metric: AnnualMetric
  columns: Column[][]
  totals: Omit<Column, 'bands'>[]
}
const ground = ['infantry', 'guns', 'support', 'armor', 'transport', 'other']
const ships = ['capitalShip', 'cruiser', 'escort', 'submarine', 'convoy', 'other']
const navalFamily: Dict<string> = {
  carrier: 'capitalShip',
  battleship: 'capitalShip',
  battle_cruiser: 'capitalShip',
  heavy_cruiser: 'cruiser',
  light_cruiser: 'cruiser',
  cruiser: 'cruiser',
  destroyer: 'escort',
  submarine: 'submarine',
  convoy: 'convoy',
}
const ordered = {
  navalProduction: ships,
  navalLoss: ships,
  production: ['general', 'air', 'tanks', 'unknown'],
  aircraftProduction: [
    'fighter',
    'heavy_fighter',
    'cas',
    'tac_bomber',
    'nav_bomber',
    'strat_bomber',
    'transport_plane',
    'small',
    'medium_air',
    'large',
    'other',
    'bomber',
    'misc_air',
  ],
  tankProduction: [
    'light',
    'medium',
    'heavy',
    'super_heavy',
    'modern',
    'flame',
    'destroyer',
    'spg',
    'aa',
    'amphibious',
    'other',
  ],
  equipmentProduction: [
    'infantry',
    'support',
    'artillery',
    'anti_air',
    'anti_tank',
    'motorized',
    'mechanized',
    'armored',
    'train',
    'helicopter',
    'other',
  ],
  aircraft: ['fighter', 'cas', 'bomber', 'misc_air'],
  equipment: ground,
}
const detailed = {
  aircraftProduction: 'air',
  tankProduction: 'tanks',
  equipmentProduction: 'general',
} as const
export function isDetailed(metric: AnnualMetric): metric is keyof typeof detailed {
  return Object.hasOwn(detailed, metric)
}
export const families = (metric: AnnualMetric) => (metric === 'casualties' ? ['rest'] : ordered[metric])
const missing: Column = { value: null, bands: [], lower: false }
function equipmentLost(repo: Replay, side: Side, before: number, end: number): Column {
  const delta = (group: string) => {
    const key = `loss_${group}_ic`,
      a = repo.atIndex(side, key, before - 1),
      b = repo.atIndex(side, key, end - 1)
    return a == null || b == null ? null : Math.max(0, b - a)
  }
  const value = delta('ground'),
    lower = (delta('unpriced_ground') ?? 0) > 0
  if (value == null || (!value && lower)) return missing
  const bands: Band[] = []
  for (const key of ground) {
    const amount = delta(key)
    if (amount == null) return missing
    if (amount) bands.push({ key, amount })
  }
  // The ledger rounds each field independently. Use the same overall
  // debit as the map, and scale the bands to that column in the renderer.
  return { value, bands, lower }
}
function countryBands(matrix: Matrix, year: number, visible?: string[]): Band[] {
  const rows = Object.entries(matrix)
    .map(([key, counts]) => ({ key, amount: counts[year] ?? 0 }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount)
  // Rank afresh each year. A country that left the war early may account
  // for most of a small year's losses. Keep enough room for each flag.
  const threshold = rows.reduce((n, row) => n + row.amount, 0) * 0.06
  const shown = rows.filter((r) => (!visible || visible.includes(r.key)) && r.amount >= threshold).slice(0, 5)
  const rest = rows.reduce((n, r) => n + (shown.includes(r) ? 0 : r.amount), 0)
  if (rest) shown.push({ key: 'rest', amount: rest })
  return shown
}
export function comparison(
  repo: Replay,
  scene: Scene,
  stats: Totals,
  metric: AnnualMetric,
  sides: readonly Side[] = camps,
): Comparison {
  let before = scene.from
  const columns = stats.years.map((year, i) => {
    const end = stats.ends[i]
    const row = sides.map((side): Column => {
      if (metric === 'navalProduction' || metric === 'navalLoss') {
        const navy = stats.naval?.[side]
        if (!navy) return missing
        // New construction covers ships and convoys. Their losses are
        // recorded in separate journals and have to be combined here only.
        const entries =
          metric === 'navalLoss'
            ? [navy.lost.annual[year], navy.convoyLost?.annual[year]]
            : [navy.output.annual[year]]
        const amounts: Dict<number> = {}
        const counts: Dict<Quantity[]> = {}
        const quantity = (r?: import('./navalData').NavalCount): Quantity => ({
          value: r?.units ?? null,
          lower: r?.unitsLower,
          estimated: r?.unitsEstimated,
        })
        for (const entry of entries) {
          if (!entry) continue
          for (const [key, n] of Object.entries(entry.classes)) {
            const group = navalFamily[key] ?? 'other'
            amounts[group] = (amounts[group] ?? 0) + n
          }
          for (const [key, qty] of Object.entries(entry.classUnits ?? {})) {
            const group = navalFamily[key] ?? 'other'
            ;(counts[group] ??= []).push(quantity(qty))
          }
        }
        const bands = ships
          .filter((key) => amounts[key] > 0)
          .map((key) => ({
            key,
            amount: amounts[key],
            ...(counts[key] ? { units: combine(counts[key]) } : {}),
          }))
        const amount = combine(entries.map((row) => row ?? { value: null }))
        const units = combine(entries.map(quantity))
        return {
          value: amount.value,
          lower: !!amount.lower,
          estimated: !!amount.estimated,
          bands,
          units,
        }
      }
      const data = stats.sides[side]
      if (isDetailed(metric)) {
        const group = detailed[metric]
        const costs = data.production[group] ?? {}
        const amount = costs[year] ?? 0
        const byType = data.productionTypes?.[group] ?? {}
        const values: Dict<number> = {}
        const counts: Dict<Quantity[]> = {}
        // Use the same calendar splits as the total, even if the save
        // interval straddles New Year. Unknown mod types retain their cost.
        for (const [key, series] of Object.entries(byType)) {
          const code = subtypeName(group, key)
          const bucket = ordered[metric].includes(code) ? code : 'other'
          if (series[year] == null) continue
          values[bucket] = (values[bucket] ?? 0) + series[year]
          const qty = data.units?.productionTypes?.[group]?.[key]?.[year]
          ;(counts[bucket] ??= []).push({
            value: qty ?? null,
            ...data.units?.detail?.productionTypes?.[group]?.[key]?.[year],
          })
        }
        const bands = ordered[metric]
          .filter((key) => values[key] > 0)
          .map((key) => ({
            key,
            amount: values[key],
            units: combine(counts[key]),
          }))
        const units = annualCount({ [group]: costs }, data.units, year)
        return { value: amount, bands, lower: false, units }
      }
      if (metric === 'equipment') {
        if (end == null) return missing
        const row = equipmentLost(repo, side, before, end)
        if (!data.equipmentUnits) return row
        return {
          ...row,
          units: {
            value: data.equipmentUnits[year] ?? null,
            lower: data.equipmentGaps?.includes(year),
          },
        }
      }
      if (metric !== 'production' && end == null) return missing
      const matrix = metric === 'aircraft' ? data.aircraftIC : data[metric]
      if (!matrix) return missing
      const bands =
        metric === 'casualties'
          ? countryBands(matrix, year, data.visible)
          : ordered[metric]
              .map((key) => ({ key, amount: matrix[key]?.[year] ?? 0 }))
              .filter((row) => row.amount > 0)
      const value = bands.reduce((n, row) => n + row.amount, 0)
      if (metric === 'casualties') return { value, bands, lower: false }
      if (metric === 'production')
        return {
          value,
          bands: bands.map((b) => ({
            ...b,
            units: annualCount({ [b.key]: matrix[b.key] }, data.units, year),
          })),
          lower: false,
          units: annualCount(matrix, data.units, year),
        }
      const losses =
          data.aircraft && Object.values(data.aircraft).reduce((n, src) => n + (src[year] ?? 0), 0),
        gap = data.airGaps.includes(year),
        lower = !!(gap || data.aircraftICGaps?.includes(year))
      return {
        value: lower && !value ? null : value,
        bands: bands.map((b) => ({
          ...b,
          units: { value: data.aircraft?.[b.key]?.[year] ?? null, lower: gap },
        })),
        lower,
        units: { value: gap && !losses ? null : losses, lower: gap },
      }
    })
    if (end != null) before = end
    return row
  })
  const transfers = receipts(
    stats,
    sides,
    metric,
    columns,
    families(metric),
    isDetailed(metric) ? detailed[metric] : undefined,
    subtypeName,
  )
  return { metric, columns, totals: columnTotals(columns), transfers }
}

export function columnTotals(columns: Column[][]) {
  return (columns[0] ?? []).map((_, j) => {
    const rows = columns.map((year) => year[j])
    const lower = rows.some((row) => row.lower || row.value == null)
    const value = rows.reduce((n, row) => n + (row.value ?? 0), 0)
    return {
      value: lower && !value ? null : value,
      lower,
      ...(rows.some((r) => r.units) ? { units: combine(rows.map((r) => r.units ?? { value: null })) } : {}),
      ...(rows.some((r) => r.estimated) ? { estimated: true } : {}),
    }
  })
}
