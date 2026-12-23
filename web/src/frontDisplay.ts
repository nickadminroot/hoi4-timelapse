import { msg } from './i18n'
import { fmt, type Series } from './data'
import { counterSign } from './frontStats'
import { display, frontFields, label, metric } from './metrics'
import type { Sign } from './symbols'
import { chartOptions, ledgerKey, ledgerLoss, triple, weeklyRows, weekPeople } from './losses'

export type FrontDisplay = { primary: string; rows: string[]; chart: string }
export const maxRows = 10

// Migrate the old browser default once. Explicit film plans and later custom
// layouts are always honored, even if they reproduce the old row order.
export function restoreDisplay(s: Series, saved?: (Partial<FrontDisplay> & { version?: number }) | null) {
  const legacy = ['field_artillery', 'tanks', 'planes', 'org_damage', 'air_org_damage']
  if (!saved?.version && Array.isArray(saved?.rows) && saved.rows.join() === legacy.join()) {
    return frontDisplay(s, {
      primary: saved.primary,
      chart: saved.chart === 'front_losses' ? undefined : saved.chart,
    })
  }
  const previous = ['field_artillery', 'tanks', 'planes', weekPeople, 'week_ground_ic', 'week_air_ic']
  if ((saved?.version ?? 0) < 3 && Array.isArray(saved?.rows) && saved.rows.join() === previous.join())
    return frontDisplay(s, { ...saved, rows: undefined })
  if (
    (saved?.version ?? 0) < 4 &&
    Array.isArray(saved?.rows) &&
    saved.rows.join() === ['field_artillery', 'tanks', 'planes', ...weeklyRows].join()
  )
    return frontDisplay(s, { ...saved, rows: undefined })
  return frontDisplay(s, saved)
}

// The same menu and saved layout work on older campaigns with fewer columns.
export function frontDisplay(s: Series, saved?: Partial<FrontDisplay> | null): FrontDisplay {
  const fields = frontFields(s)
  const primary =
    saved?.primary && saved.primary !== 'length' && fields.includes(saved.primary)
      ? saved.primary
      : 'soldiers'
  const stock = ['field_artillery', 'tanks', 'planes', 'supply_ratio']
  const rows = Array.isArray(saved?.rows) ? saved.rows : [...stock, ...weeklyRows]
  const choices = chartOptions(fields)
  const prior = saved?.chart
  const chart =
    prior && choices.includes(prior)
      ? prior
      : [triple, 'front_losses', 'soldiers'].find((k) => choices.includes(k))!
  return {
    primary,
    rows: [...new Set(rows)]
      .filter((k) => k !== primary && k !== 'length' && fields.includes(k))
      .slice(0, maxRows),
    chart,
  }
}

export function frontGroups(keys: string[]) {
  const groups = new Map<string, string[]>()
  for (const k of keys) {
    const group = metric(k).group
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(k)
  }
  return Array.from(groups)
}

const titles: Record<string, string> = {
  field_artillery: msg.companiesGuns,
  fill: msg.frontDisplayRequired,
  soft_attack: msg.frontDisplaySoftAttack,
  hard_attack: msg.frontDisplayHardAttack,
  air_attack: msg.frontDisplayAirAttack,
  combat_width: msg.combatWidth,
  mobile_share: msg.mobileUnits,
  line_battalions: msg.battalions,
  mobile_battalions: msg.mobileBattalions,
  unit_fuel: msg.fuelStock,
  fuel_demand: msg.fuelDay,
  supply_demand: msg.supplyUse,
  supply_ratio: msg.supply,
  air_power: msg.frontDisplayAirSuperiority,
  planes_lost: msg.regionalAircraftLost,
  week_aircraft: msg.aircraftLost7D,
  loss_aircraft: msg.aircraftLost,
  loss_per_battle: msg.lossesPerBattle,
  reported_losses: msg.reported,
  estimated_losses: msg.unreported,
  front_losses: msg.dashboardCasualties,
  week_casualties: msg.frontDisplayCasualties7D,
  week_ground_ic: msg.equipmentLostIc7D,
  week_air_ic: msg.aircraftLostIc7D,
  week_total_ic: msg.totalIc7D,
  org_damage: msg.orgDamage7D,
  str_damage: msg.strDamage7D,
  air_org_damage: msg.airOrgDamage7D,
  air_str_damage: msg.airStrDamage7D,
  field_anti_tank: msg.atGuns,
  field_anti_air: msg.aaGuns,
  field_infantry: msg.infantryWeapons,
  field_support: msg.supportEquipment,
  field_guns: msg.towedGuns,
  field_rockets: msg.frontDisplayRocketArtillery,
  field_spg: msg.spArtillery,
  tac_bombers: msg.tacBombers,
  strat_bombers: msg.stratBombers,
  nav_bombers: msg.navalBombers,
}
const icons: Record<string, Sign> = {
  organisation: 'gauge',
  strength: 'shield',
  defense: 'shield',
  breakthrough: 'escaped',
  air_attack: 'gun',
  hardness: 'apc',
  mobile_share: 'truck',
  mobile_battalions: 'truck',
  unit_fuel: 'fuel',
  fuel_demand: 'fuel',
  supply_demand: 'crate',
  supply_ratio: 'crate',
  soft_attack: 'rifle',
  hard_attack: 'tank',
  suppression: 'shield',
  air_power: 'wing',
  planes_lost: 'plane',
  week_casualties: 'soldier',
  week_ground_ic: 'tank',
  week_air_ic: 'plane',
  week_aircraft: 'plane',
  loss_aircraft: 'plane',
  loss_ground_ic: 'tank',
  loss_air_ic: 'plane',
  air_org_damage: 'plane',
  air_str_damage: 'plane',
  line_battalions: 'division',
}
export const inverse = (k: string) =>
  k.endsWith('_losses') || k === 'planes_lost' || k === 'loss_per_battle' || k === weekPeople || ledgerLoss(k)
export const rowSign = (k: string): Sign => icons[k] || counterSign(k) || (inverse(k) ? 'lost' : 'battle')
export const rowLabel = (k: string) => (inverse(k) ? '↓ ' : '') + (titles[k] || label(k))
export const chartLabel = (k: string) => label(k) + (k.endsWith('_damage') ? msg.period7Days : '')
export const calculated = (k: string) =>
  [
    'soft_attack',
    'hard_attack',
    'defense',
    'breakthrough',
    'air_attack',
    'fuel_demand',
    'hardness',
    'estimated_losses',
  ].includes(k)
export function frontNumber(k: string, value: number | null, hasEstimate = false) {
  if (k === 'supply_ratio') return supplyText(value)
  const approx =
    ledgerKey(k) ||
    calculated(k) ||
    (hasEstimate && (k === 'front_losses' || k === 'loss_per_battle' || k === weekPeople))
  return (approx && value ? '≈' : '') + display(k, value)
}
export function supplyText(value: number | null) {
  if (value == null) return '—'
  return value >= 100 ? '100%' : '≥' + fmt(Math.floor(value * 10) / 10, 1) + '%'
}
// Only the colour split is inverted. Values and trend lines always represent own losses.
export function advantage(k: string, a: number | null, b: number | null) {
  if (a == null || b == null) return null
  if (a + b === 0) return inverse(k) ? 0.5 : null
  return (inverse(k) ? b : a) / (a + b)
}
