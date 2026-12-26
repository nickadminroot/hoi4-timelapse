import { msg } from './i18n'
import { campAt, type CampPlan } from './camps'
import type { Dict, Meta, Series, Stamp } from './data'

type Amounts = Dict<number>
type Inventory = [army: number, aviation: number, missing: number, aircraft: number]
export type LossData = {
  assets?: [frame: number, tag: string, faction: string, ...stock: Inventory][]
  aircraft?: boolean
  stores?: boolean
  queue?: boolean
  countries: [frame: number, tag: string, faction: string, changes: Amounts][]
  fronts: [frame: number, track: number, code: string, changes: Amounts][]
  air: boolean
  regions: boolean
}

type NavalInventory = [fleet: number, unpriced: number, convoy: number, unpricedConvoy: number]
export type NavalLedger = {
  ships: boolean
  convoys: boolean
  lost: boolean
  convoyLost: boolean
  starts: number[]
  assets: [frame: number, tag: string, faction: string, ...stock: NavalInventory][]
  countries: LossData['countries']
}

export const mainCurves = [
  'est_mil_ic',
  'soldiers',
  'owned_ground_ic',
  'owned_aircraft',
  'owned_naval_ic',
  'observed_casualties',
  'loss_ground_ic',
  'loss_aircraft',
  'loss_naval_ic',
]

const ground = {
  ground: msg.groundEquipment,
  battle: msg.landBattles,
  attrition: msg.attritionAndOtherCauses,
  wear: msg.nonCombatAttrition,
  combat_wear: msg.combatAttrition,
  training: msg.exercises,
  logistics: msg.supply,
  recovered: msg.recoveredEquipment,
  infantry: msg.lossesInfantryWeapons,
  support: msg.supportEquipment,
  armor: msg.lossesArmour,
  guns: msg.artilleryAtAndAa,
  transport: msg.transport,
  other: msg.otherEquipment,
}
const air = {
  air: msg.airForce,
  dogfight: msg.airCombat,
  aa: msg.antiAirFire,
  accident: msg.accidents,
  bombed: msg.onAirfields,
  kamikaze: msg.kamikaze,
  fighter: msg.lossesFighters,
  cas: msg.closeAirSupport,
  bomber: msg.bombers,
  misc_air: msg.otherAircraft,
}
const combined = { total: msg.equipmentAndAircraft }
const industry = {
  output: msg.militaryOutput,
  balance: msg.outputMinusLosses,
  share: msg.lossesOutput,
}
const sea = { naval: msg.fleetLost, convoy: msg.convoysLost }
const coverage = {
  unpriced_ground: msg.unpricedEquipment,
  unpriced_air: msg.unpricedAircraft,
  unpriced_naval: msg.unpricedShipsLost,
  unpriced_convoy: msg.unpricedConvoysLost,
}
const holdings: Dict<string> = {
  owned_ground_ic: msg.groundEquipmentTotal,
  owned_air_ic: msg.aircraftTotal,
  owned_aircraft: msg.aircraftCount,
  assets_unpriced: msg.unpricedInStockQueueAndUnits,
}
const navalHoldings: Dict<string> = {
  owned_naval_ic: msg.fleetTotal,
  owned_convoy_ic: msg.convoyTotal,
  owned_unpriced_naval: msg.unpricedShips,
  owned_unpriced_convoy: msg.unpricedConvoys,
}
export const assetKey = (k: string) => Object.hasOwn(holdings, k) || Object.hasOwn(navalHoldings, k)
export function navalCoverage(key: string) {
  if (key === 'owned_naval_ic') return 'owned_unpriced_naval'
  if (key === 'owned_convoy_ic') return 'owned_unpriced_convoy'
  if (/^(loss|week)_(naval|convoy)_ic$/.test(key)) return key.replace('_', '_unpriced_')
}
const components: Dict<string> = {
  ...ground,
  ...air,
  ...sea,
  ...combined,
  ...industry,
  ...coverage,
}
const weekly = (key: string) => key.startsWith('week_')
const component = (key: string) => key.slice(5).replace(/_ic$/, '')
const aircraftLoss = (key: string) => key === 'loss_aircraft' || key === 'week_aircraft'
export const ledgerKey = (key: string) =>
  /^(week|loss)_.+_ic$/.test(key) || aircraftLoss(key) || assetKey(key)
export const ledgerUnit = (key: string) =>
  key.includes('unpriced') || key.endsWith('_aircraft')
    ? msg.lossesUnits
    : key.includes('share_')
      ? '%'
      : 'IC'
export const ledgerLoss = (key: string) =>
  ledgerKey(key) && !assetKey(key) && !['recovered', 'output', 'balance'].includes(component(key))
export const weekPeople = 'week_casualties'
// The player, film and static report share the displayed quantities. Only
// aircraft have a separate replacement-cost series for price comparisons.
export const frontLossRows = [
  { key: 'people', title: msg.lossesManpower, week: weekPeople, total: 'front_losses' },
  { key: 'ground', title: msg.equipmentIc, week: 'week_ground_ic', total: 'loss_ground_ic' },
  {
    key: 'air',
    title: msg.aircraft,
    week: 'week_aircraft',
    total: 'loss_aircraft',
    cost: { week: 'week_air_ic', total: 'loss_air_ic' },
  },
]
export const defaultCurves = frontLossRows.map((row) => row.total)
export const triple = 'loss_charts'
export const curveTitles = frontLossRows.map((row) => row.title)
export const curvesFor = (front: boolean) =>
  front ? defaultCurves : ['observed_casualties', ...defaultCurves.slice(1)]
export const chartOptions = (keys: string[], front = true) =>
  curvesFor(front).every((k) => keys.includes(k)) ? [triple, ...keys] : keys
export const weeklyRows = frontLossRows.map((row) => row.week)
export const costGroups = [
  msg.icLosses7Days,
  msg.icLossesCumulative,
  msg.productionAndLosses,
  msg.estimateCoverage,
  msg.totalCost,
]
export function ledgerMetric(key: string) {
  if (key === 'owned_aircraft' || aircraftLoss(key))
    return {
      group: msg.airForce,
      name:
        key === 'owned_aircraft'
          ? msg.aircraftCount
          : weekly(key)
            ? msg.aircraftLostIn7Days
            : msg.cumulativeAircraftLost,
    }
  if (assetKey(key))
    return {
      group: key.includes('unpriced') ? costGroups[3] : costGroups[4],
      name: (holdings[key] || navalHoldings[key]) + ' · ' + ledgerUnit(key),
    }
  const k = component(key),
    week = weekly(key)
  const group = k in industry ? costGroups[2] : k in coverage ? costGroups[3] : costGroups[week ? 0 : 1]
  const name = components[k] + ' · ' + ledgerUnit(key) + (week ? msg.period7D : msg.lossesTotal)
  return { group, name }
}
export function ledgerSource(key: string, front: boolean) {
  if (key === 'owned_aircraft') return msg.aircraftCountSource
  if (key === 'assets_unpriced') return msg.unpricedHint
  if (key in navalHoldings) return key.includes('convoy') ? msg.convoyCostHint : msg.fleetCostHint
  if (assetKey(key)) {
    const source = key === 'owned_ground_ic' ? msg.groundCostHint : msg.airCostHint
    return source + msg.priceSource
  }
  const k = component(key)
  const period = weekly(key)
    ? msg.over7GameDaysBasedOn
    : front
      ? msg.sinceTheFrontFormed
      : msg.sinceTheBranchBegan
  if (aircraftLoss(key)) return period + msg.aircraftLostSource + (front ? msg.sharedAirLosses : '')
  if (k === 'naval' || k === 'unpriced_naval') return period + msg.fleetLostSource
  if (k === 'convoy' || k === 'unpriced_convoy') return period + msg.convoyLostSource
  if (k in coverage) return period + msg.lostItemsWithNoAvailablePrice
  if (k in industry) return period + msg.outputLossesHint
  let text = period + msg.estimatedReplacementCostInIc
  if (!(k in air)) text += msg.landLossSource
  if (k in air || k === 'total') text += msg.airLossSource
  if (front) text += msg.frontLossSource
  if (['wear', 'combat_wear', 'training'].includes(k)) text += msg.causeCodesAreTentative
  return text + msg.gapsInLogsAndUnpricedEquipment
}
function ledgerFields(data: LossData | undefined, front: boolean) {
  if (!data) return []
  const planes = data.air && (!front || data.regions)
  const keys = [
    'ground',
    ...(planes ? ['air', 'total'] : []),
    ...Object.keys(ground).slice(1),
    ...(planes ? Object.keys(air).slice(1) : []),
    'unpriced_ground',
    ...(planes ? ['unpriced_air'] : []),
    ...(front || !planes ? [] : Object.keys(industry)),
  ]
  const fields = keys
    .filter((k) => !front || k !== 'training')
    .flatMap((k) => ['loss_' + k + '_ic', 'week_' + k + '_ic'])
  if (planes && data.aircraft) fields.push('loss_aircraft', 'week_aircraft')
  return fields
}

function add(target: Amounts, changes: Amounts) {
  for (const k in changes) target[k] = (target[k] || 0) + changes[k]
}
function amount(v: Amounts, k: string): number {
  if (k === 'total') return (v.ground || 0) + (v.air || 0)
  if (k === 'attrition') return (v.ground || 0) - (v.battle || 0)
  return v[k] || 0
}
const week = 7 * 24
// A cumulative observation is stamped at the save that reveals it. The
// left endpoint is excluded, including all saves sharing that timestamp.
function lookback(frames: Stamp[], starts?: Set<number>) {
  let start = 0
  return frames.map((f, i) => {
    if (!i || frames[i - 1].run !== f.run || starts?.has(f.frame)) start = i
    while (start < i && frames[start].hours <= f.hours - week) start++
    return start
  })
}
function reading(key: string, total: Amounts, prior: Amounts) {
  const k = component(key),
    recent = weekly(key)
  const change = (name: string) => amount(total, name) - (recent ? amount(prior, name) : 0)
  if (
    (k === 'aircraft' || k in air || k === 'total' || k === 'balance' || k === 'share') &&
    recent &&
    change('air_gap') > 0
  )
    return null
  if (k === 'balance') return change('output') - change('total')
  if (k === 'share') return change('output') > 0 ? (100 * change('total')) / change('output') : null
  const n = change(k)
  if (!n && change('unpriced_' + k)) return null
  return Math.abs(n) < 1e-6 ? 0 : n
}

// Inventory follows its current owner, never the previous save. Each source
// has four numeric columns and can be available independently of the other.
function inventory(stockRows: LossData['assets'] | NavalLedger['assets'], plan?: CampPlan) {
  const assets = new Map<string, Map<number, number[]>>()
  for (const [frame, tag, faction, ...stock] of stockRows || []) {
    const side = plan ? campAt(plan, tag, frame) : faction
    for (const code of side && side !== tag ? [tag, side] : [tag]) {
      let rows = assets.get(code)
      if (!rows) assets.set(code, (rows = new Map()))
      const row = rows.get(frame)
      if (row) for (let j = 0; j < stock.length; j++) row[j] += stock[j]
      else rows.set(frame, code === tag ? stock : [...stock])
    }
  }
  return assets
}

// Materialize only the selected national columns. A long campaign may have
// hundreds of mostly inactive countries and dozens of equipment categories.
export class CountryLosses {
  keys: string[]
  readonly missingQueue: boolean
  private assets: ReturnType<typeof inventory>
  private navalAssets: ReturnType<typeof inventory>
  private starts: Set<number>
  private days = new Map<string, Map<number, Amounts>>()
  private cache = new Map<string, (number | null)[]>()
  private start: number[]
  constructor(
    private meta: Meta,
    private series: Series,
    data: LossData | undefined,
    plan?: CampPlan,
    navy?: NavalLedger,
  ) {
    this.missingQueue = !!data?.assets && !data.queue
    this.starts = new Set(navy?.starts)
    this.start = lookback(meta.frames, this.starts)
    this.keys = ledgerFields(data, false)
    if (data?.assets && data.stores)
      this.keys.push(...Object.keys(holdings).filter((k) => k !== 'owned_aircraft' || data.aircraft))
    if (series.fields.includes('observed_casualties')) this.keys.unshift(weekPeople)
    if (navy?.ships) this.keys.push('owned_naval_ic', 'owned_unpriced_naval')
    if (navy?.convoys) this.keys.push('owned_convoy_ic', 'owned_unpriced_convoy')
    for (const key of ['naval', 'convoy'])
      if (key === 'naval' ? navy?.lost : navy?.convoyLost)
        for (const period of ['loss_', 'week_'])
          this.keys.push(period + key + '_ic', period + 'unpriced_' + key + '_ic')
    this.assets = inventory(data?.assets, plan)
    this.navalAssets = inventory(navy?.assets, plan)
    for (const source of [data, navy]) {
      for (const [frame, tag, faction, amounts] of source?.countries || []) {
        let side = plan ? campAt(plan, tag, frame) : faction
        if (!side && plan && source === navy && !this.starts.has(frame)) side = campAt(plan, tag, frame - 1)
        for (const code of side && side !== tag ? [tag, side] : [tag]) {
          let rows = this.days.get(code)
          if (!rows) this.days.set(code, (rows = new Map()))
          const row = rows.get(frame)
          if (row) add(row, amounts)
          else rows.set(frame, { ...amounts })
        }
      }
    }
  }
  // The snapshot's ships_lost journal repeats old entries and may expire.
  // Count each new hull on the same day and side as its naval IC debit.
  shipsLost(code: string) {
    const days = this.days.get(code)
    let count: number | null = 0
    return this.meta.frames.map((frame, i) => {
      if (!i || this.meta.frames[i - 1].run !== frame.run || this.starts.has(frame.frame)) count = 0
      const debit = days?.get(frame.frame)
      if (debit?.naval || debit?.unpriced_naval) {
        // An older ledger has no reliable count. Keep a gap until the next branch.
        if (debit.ship_count == null) count = null
        else if (count != null) count += debit.ship_count
      }
      return count
    })
  }
  value(code: string, key: string, i: number) {
    const cacheKey = code + '/' + key
    let column = this.cache.get(cacheKey)
    if (!column) {
      column = this.column(code, key)
      this.cache.set(cacheKey, column)
    }
    return column[i] ?? null
  }
  private column(code: string, key: string) {
    const rows = this.series.values[code],
      days = this.days.get(code)
    if (!rows || !this.keys.includes(key)) return []
    if (key in navalHoldings) {
      const assets = this.navalAssets.get(code)
      const slot = key.includes('convoy') ? 2 : 0
      return this.meta.frames.map((f, i) => {
        if (!rows[i]) return null
        const row = assets?.get(f.frame)
        if (!row) return 0
        if (key.includes('unpriced')) return row[slot + 1]
        return !row[slot] && row[slot + 1] ? null : row[slot]
      })
    }
    if (assetKey(key)) {
      const assets = this.assets.get(code)
      const slot =
        key === 'owned_ground_ic' ? 0 : key === 'owned_air_ic' ? 1 : key === 'assets_unpriced' ? 2 : 3
      return this.meta.frames.map((f, i) => (rows[i] ? (assets?.get(f.frame)?.[slot] ?? 0) : null))
    }
    const people = this.series.fields.indexOf('observed_casualties'),
      output = this.series.fields.indexOf('est_mil_ic')
    const totals: Amounts[] = []
    let total: Amounts = {},
      first = 0
    return this.meta.frames.map((f, i) => {
      const fresh = !i || this.meta.frames[i - 1].run !== f.run || this.starts.has(f.frame)
      if (fresh) {
        total = {}
        first = i
      }
      const delta = days?.get(f.frame)
      if (delta) {
        total = { ...total }
        add(total, delta)
      }
      const row = rows[i]
      if (row && (key === weekPeople || component(key) in industry))
        total = { ...total, people: row[people] || 0, output: row[output] || 0 }
      totals.push(total)
      if (!row) return null
      const j = this.start[i] - 1
      const prior = j >= first ? totals[j] : {}
      if (key === weekPeople)
        return row[people] == null ? null : Math.max(0, total.people - (prior.people || 0))
      if (component(key) in industry && row[output] == null) return null
      return reading(key, total, prior)
    })
  }
}

// Resolve original combat sides before the optional two-camp rename. Keep the
// same slot when a faction ID changes or the order of a/b flips in a save.
export function addFrontLosses(meta: Meta, series: Series, data?: LossData) {
  const fields = ledgerFields(data, true)
  const people = !!series.frontKeys?.includes('front_losses')
  if (!fields.length && !people) return
  series.frontKeys = [...(series.frontKeys || []), ...(people ? [weekPeople] : []), ...fields]
  const byDay = new Map<string, Amounts>()
  for (const [i, track, side, changes] of data?.fronts || []) byDay.set(`${track}/${i}/${side}`, changes)
  const start = lookback(meta.frames)
  for (const [track, { points }] of Object.entries(series.fronts)) {
    let previous: string[] = [],
      run: number | undefined,
      cursor = 0
    const sums: Amounts[][] = []
    for (const [j, [frame, , sides]] of points.entries()) {
      const i = frame - 1,
        codes = Object.keys(sides)
      if (meta.frames[i].run !== run) {
        run = meta.frames[i].run
        previous = []
        cursor = j
      }
      if (previous[0] === codes[1] || previous[1] === codes[0]) codes.reverse()
      while (cursor < j && points[cursor][0] - 1 < start[i]) cursor++
      sums[j] = codes.map((code, slot) => {
        const target = sides[code],
          before = previous.length ? sums[j - 1][slot] : {}
        const total: Amounts = { ...before, people: target.front_losses ?? 0 }
        const delta = byDay.get(`${track}/${frame}/${code}`)
        if (delta) add(total, delta)
        // Preserve the coverage of any selected interval, independently of the weekly window.
        if (total.air_gap) target.air_gaps = total.air_gap
        const past =
          cursor > 0 && meta.frames[points[cursor - 1][0] - 1].run === run ? sums[cursor - 1][slot] : {}
        if (people && target.front_losses != null)
          target[weekPeople] = Math.max(0, total.people - (past.people || 0))
        for (const key of fields) {
          const value = reading(key, total, past)
          if (value != null) target[key] = value
        }
        return total
      })
      previous = codes
    }
  }
}
