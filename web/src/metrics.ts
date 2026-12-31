import { msg } from './i18n'
import { blend, fmt, keyText, type Dict, type Replay, type Series } from './data'
import type { Subject, Player } from './player'
import { frontColors, plotColors } from './style'
import { ledgerKey, ledgerMetric, ledgerSource, ledgerUnit, weekPeople, triple } from './losses'

// Human-readable labels are separate from stable field IDs used by exports.
const groups: Dict<Dict<string>> = {
  [msg.army]: {
    field_guns: msg.metricsTowedGuns,
    field_spg: msg.selfPropelledGuns,
    field_rockets: msg.rocketArtillery,
    other_tanks: msg.metricsOtherTanks,
    soldiers: msg.manpower,
    organisation: msg.organization,
    strength: msg.strength,
    divisions: msg.divisions,
    required: msg.requiredManpower,
    fill: msg.manpowerFill,
    manpower: msg.availableManpower,
    exile_manpower: msg.reservesInExile,
    tanks: msg.tanks,
    light_tanks: msg.lightTanks,
    medium_tanks: msg.mediumTanks,
    heavy_tanks: msg.heavyTanks,
    field_artillery: msg.artillery,
    length: msg.lineLength,
  },
  [msg.combatStats]: {
    soft_attack: msg.metricsSoftAttack,
    hard_attack: msg.metricsHardAttack,
    defense: msg.bureauDefence,
    breakthrough: msg.breakthrough,
    air_attack: msg.divisionAirAttack,
    hardness: msg.metricsHardness,
    mobile_share: msg.mobileBattalionShare,
    combat_width: msg.divisionCombatWidth,
    suppression: msg.suppression,
    line_battalions: msg.lineBattalions,
    mobile_battalions: msg.metricsMobileBattalions,
    supply_demand: msg.supplyUse,
    supply_ratio: msg.supplyStatus,
  },
  [msg.damageOver7Days]: {
    org_damage: msg.landOrganizationDamage,
    str_damage: msg.landStrengthDamage,
    air_org_damage: msg.airDamageToOrganization,
    air_str_damage: msg.airDamageToStrength,
  },
  [msg.airForce]: {
    air_power: msg.airSuperiority,
    tac_bombers: msg.tacticalBombers,
    nav_bombers: msg.metricsNavalBombers,
    strat_bombers: msg.strategicBombers,
    other_planes: msg.otherAircraft,
    planes: msg.aircraft,
    wings: msg.airWings,
    air_crew: msg.airWingPersonnel,
    fighters: msg.lossesFighters,
    cas: msg.closeAirSupport,
    bombers: msg.bombers,
    mission_planes: msg.aircraftOnOperations,
    mission_wings: msg.wingsOnMissions,
    mission_superiority: msg.airSuperiorityContribution,
    air_victories: msg.airVictories,
    aa_victories: msg.shotDownByAa,
  },
  [msg.navy]: {
    ships: msg.warships,
    sailors: msg.navalPersonnel,
    submarines: msg.submarines,
    convoys: msg.convoys,
    ships_built: msg.shipsBuilt,
    convoys_built: msg.convoysBuilt,
    observed_hulls: msg.newHulls,
    observed_refits: msg.refits,
    ships_sunk: msg.enemyShipsSunk,
  },
  [msg.losses]: {
    front_losses: msg.metricsCumulativeCasualties,
    week_casualties: msg.frontDisplayCasualties7D,
    loss_per_battle: msg.lossesPerBattleLast10,
    reported_losses: msg.reportedLosses,
    estimated_losses: msg.estimatedUnreportedLosses,
    planes_lost: msg.regionalAircraftLost,
    front_battles: msg.battlesCounted,
    observed_casualties: msg.dashboardCasualties,
    war_casualties: msg.casualtiesInCurrentWars,
    unknown_casualties: msg.unattributedLosses,
    observed_equipment: msg.metricsEquipmentLosses,
    logged_equipment: msg.equipmentInLossLog,
    ships_lost: msg.shipsLost,
    convoys_lost: msg.convoysLost,
    loss_tank: msg.tanks,
    loss_plane: msg.aircraft,
    air_fight_lost: msg.inAirCombat,
    air_aa_lost: msg.toAntiAirFire,
    air_accidents: msg.inCrashes,
    air_train_lost: msg.toArmouredTrains,
    air_bombed_lost: msg.toBombing,
    air_kamikaze: msg.kamikaze,
  },
  [msg.industry]: {
    capacity_civ: msg.capacityCiv,
    capacity_mil: msg.capacityMil,
    capacity_dock: msg.capacityDock,
    damaged_civ: `${msg.economyCivilianFactories} · ${msg.damaged.toLowerCase()}`,
    damaged_mil: `${msg.economyMilitaryFactories} · ${msg.damaged.toLowerCase()}`,
    damaged_dock: `${msg.dockyards} · ${msg.damaged.toLowerCase()}`,
    military: msg.economyMilitaryFactories,
    dockyards: msg.dockyards,
    civilian: msg.economyCivilianFactories,
    factories: msg.allFacilities,
    healthy_mil: msg.operationalMilitaryFactories,
    healthy_civ: msg.operationalCivilianFactories,
    healthy_dock: msg.operationalDockyards,
    active_mil: msg.activeMilitaryFactories,
    active_dock: msg.activeDockyards,
    active_civ: msg.factoriesOnConstruction,
    offsite_mil: msg.offMapMilitaryFactories,
    offsite_dock: msg.offMapDockyards,
    offsite_civ: msg.offMapCivilianFactories,
  },
  [msg.output]: {
    mil_ic: msg.militaryOutput,
    naval_ic: msg.dockyardOutput,
    civ_ic: msg.constructionOutput,
    total_ic: msg.totalOutput,
    repair_ic: msg.ofWhichRepairs,
    mil_rate: msg.perMilitaryFactory,
    naval_rate: msg.perDockyard,
    civ_rate: msg.perActiveCivilianFactory,
    est_mil_ic: msg.cumulativeMilitaryOutput,
    est_naval_ic: msg.cumulativeNavalOutput,
    est_civ_ic: msg.cumulativeConstruction,
    est_total_ic: msg.cumulativeTotalIc,
  },
  [msg.trade]: {
    civ_after_trade: msg.civilianFactoriesAfterTrade,
    trade_in: msg.factoriesFromExports,
    trade_out: msg.factoriesSpentOnImports,
    trade_balance: msg.tradeBalance,
    license_in: msg.receivedForLicences,
    license_out: msg.paidForLicences,
    market_in_ic: msg.cicReceivedOnMarket,
    market_out_ic: msg.cicPaidOnMarket,
    cic_bank: msg.cicReserve,
  },
  [msg.territory]: {
    controlled: msg.controlledProvinces,
    occupied: msg.occupiedProvinces,
    owned: msg.ownedProvinces,
    under_control: msg.controlledStates,
  },
  [msg.fuel]: {
    unit_fuel: msg.fuelInDivisions,
    fuel_demand: msg.fuelPerDayOfCombat,
    fuel: msg.fuelStock,
    max_fuel: msg.storageCapacity,
    fuel_gain_24h: msg.dailyGain,
    fuel_consumed_24h: msg.dailyExpenditure,
  },
  [msg.government]: {
    stability: msg.stability,
    war_support: msg.warSupport,
    political_power: msg.politicalPower,
    command_power: msg.commandPower,
    army_experience: msg.armyExperience,
    air_experience: msg.metricsAirExperience,
    navy_experience: msg.navyExperience,
    research_slots: msg.researchSlots,
    technology_count: msg.technologiesResearched,
    completed_focus_count: msg.focusesCompleted,
  },
}
const products: Dict<string> = {
  air_base: msg.airBases,
  civilian_factory: msg.economyCivilianFactories,
  dockyard: msg.dockyards,
  fuel_silo: msg.fuelSilos,
  infrastructure: msg.infrastructure,
  military_factory: msg.economyMilitaryFactories,
  naval_fort: msg.coastalForts,
  land_fort: msg.landForts,
  other: msg.otherBuildings,
  port: msg.ports,
  refinery: msg.refineries,
  anti_air_building: msg.aa,
  radar_station: msg.radarStations,
  air_transport: msg.transportPlanes,
  anti_air: msg.antiAirGuns,
  anti_tank: msg.antiTankGuns,
  armor: msg.lossesArmour,
  tank: msg.tanks,
  artillery: msg.artillery,
  capital_ship: msg.capitalShips,
  carrier: msg.carriers,
  cas: msg.closeAirSupport,
  convoy: msg.convoys,
  fighter: msg.lossesFighters,
  flame: msg.flameEquipment,
  heavy_fighter: msg.heavyFighters,
  infantry: msg.infantryEquipment,
  maritime_patrol_plane: msg.patrolAircraft,
  mechanized: msg.mechanized,
  motorized: msg.trucks,
  naval_bomber: msg.metricsNavalBombers,
  scout_plane: msg.scoutPlanes,
  screen_ship: msg.screenShips,
  strategic_bomber: msg.strategicBombers,
  submarine: msg.submarines,
  support: msg.metricsSupportEquipment,
  tactical_bomber: msg.tacticalBombers,
  train: msg.trains,
  tank_aa: msg.spAntiAir,
  tank_destroyer: msg.tankDestroyers,
  plane: msg.aircraft,
  aluminium: msg.aluminium,
  chromium: msg.chromium,
  coal: msg.coal,
  oil: msg.oil,
  rubber: msg.rubber,
  steel: msg.steel,
  tungsten: msg.tungsten,
}
const families: Dict<string> = {
  loss_: msg.losses,
  field_: msg.army,
  store_: msg.inStockpile,
  made_equipment_: msg.produced,
  made_construction_: msg.built,
  produced_: msg.extraction,
  available_: msg.resourcesAvailable,
  balance_: msg.resourceBalance,
}
const book = new Map<string, { group: string; name: string }>()
for (const [group, items] of Object.entries(groups))
  for (const [k, name] of Object.entries(items)) book.set(k, { group, name })
export function metric(k: string) {
  if (k === triple) return { group: msg.overview, name: msg.cumulativeLosses }
  if (ledgerKey(k)) return ledgerMetric(k)
  let result = book.get(k)
  if (result) return result
  const prefix = Object.keys(families).find((x) => k.startsWith(x)) || '',
    suffix = k.slice(prefix.length)
  result = { group: families[prefix] || msg.other, name: products[suffix] || keyText(suffix) }
  book.set(k, result)
  return result
}
export const label = (k: string) => metric(k).name
export const bySide = [
  'soldiers',
  'divisions',
  'tanks',
  'field_artillery',
  'planes',
  'wings',
  'required',
  'fill',
  'length',
]
export const byLand = bySide.filter((k) => !['planes', 'wings', 'length'].includes(k))
function groundFields(s: Series) {
  const keys = s.groundKeys || []
  return [
    ...(s.supply ? ['supply_ratio'] : []),
    ...keys.filter((k) => k !== 'hardness_sum'),
    ...(keys.includes('hardness_sum') ? ['hardness'] : []),
    ...(keys.includes('mobile_battalions') ? ['mobile_share'] : []),
  ]
}
export const frontFields = (s: Series) => [
  ...bySide,
  ...groundFields(s),
  ...(s.airKeys || []),
  ...(s.frontKeys || []),
]
export const metrics = (r: Replay, scope: Subject) =>
  scope.kind === 'world'
    ? [...r.series.fields, ...(r.losses?.keys || [])]
    : scope.kind === 'front'
      ? frontFields(r.series)
      : [...byLand, ...groundFields(r.series)]
const percent = (k: string) =>
  ledgerKey(k)
    ? ledgerUnit(k) === '%'
    : ['stability', 'war_support', 'fill', 'hardness', 'mobile_share', 'supply_ratio'].includes(k)
export const places = (k: string) =>
  ledgerKey(k)
    ? Number(percent(k))
    : k.endsWith('_rate')
      ? 3
      : k === 'length'
        ? 0
        : k.endsWith('_ic') || k === 'cic_bank'
          ? 2
          : percent(k) ||
              /^(political_power|command_power|mission_superiority|fuel_|supply_demand)|_experience|_damage$/.test(
                k,
              )
            ? 1
            : 0
export function unit(k: string) {
  if (percent(k)) return '%'
  if (k === 'loss_per_battle') return msg.troopsBattle
  if (ledgerKey(k)) return ledgerUnit(k)
  if (k.endsWith('_losses')) return msg.metricsTroops
  if (k === 'fuel_demand') return msg.metricsUnitsDay
  if (k.startsWith('market') || k === 'cic_bank') return 'CIC'
  if (k.startsWith('est_')) return 'IC'
  if (k.endsWith('_ic') || k.endsWith('_rate')) return msg.metricsIcDay
  if (k === 'length') return msg.dialogsKm
  if (/soldiers|manpower|required|casualties|sailors|air_crew/.test(k)) return msg.metricsTroops
  return ''
}
export const display = (k: string, x: number | null) =>
  fmt(x, places(k)) + (x != null && percent(k) ? '%' : '')
const definitions: Dict<string> = {
  supply_ratio: msg.supplySource,
  organisation: msg.organizationSource,
  strength: msg.strengthSource,
  unit_fuel: msg.fuelSource,
  fuel_demand: msg.combatFuelSource,
  hardness: msg.hardnessSource,
  mobile_share: msg.mobileShareSource,
  mobile_battalions: msg.mobileBattalionsSource,
  front_losses: msg.frontLossesSource,
  reported_losses: msg.reportedLossesSource,
  estimated_losses: msg.estimatedLossesSource,
  loss_per_battle: msg.averageLossesSource,
  front_battles: msg.battleCountSource,
  air_power: msg.airPowerSource,
  planes_lost: msg.aircraftLossesSource,
  est_naval_ic: msg.navalOutputSource,
}
export function origin(k: string, scope: Subject) {
  if (k.startsWith('capacity_') || k.startsWith('damaged_')) return msg.capacitySource
  if (k === triple) return msg.lossChartsSource
  if (ledgerKey(k)) return ledgerSource(k, scope.kind === 'front')
  if (k === weekPeople)
    return (
      msg.weeklyGainSource + (scope.kind === 'front' ? definitions.front_losses : msg.warCasualtiesSource)
    )
  if (definitions[k]) return definitions[k]
  if (k.endsWith('_damage'))
    return msg.weeklyDamageSource(k.startsWith('air_') ? msg.aircraftSource : msg.groundUnitsSource)
  if (['combat_width', 'suppression', 'supply_demand', 'line_battalions'].includes(k))
    return msg.battalionsSource
  if (['soft_attack', 'hard_attack', 'defense', 'breakthrough', 'air_attack'].includes(k))
    return msg.divisionStatsSource
  if (k === 'length') return msg.lengthSource
  if (k === 'fill') return msg.fillSource
  if (scope.kind === 'front')
    return ['planes', 'wings', 'fighters', 'cas', 'bombers', 'other_planes'].includes(k) ||
      k.endsWith('_bombers')
      ? msg.airAssignmentSource
      : msg.frontAssignmentSource
  if (scope.kind === 'garrison') return msg.garrisonSource
  if (k.startsWith('est_')) return msg.cumulativeICSource
  if (k.startsWith('made_')) return msg.productionSource
  if (k.startsWith('store_')) return msg.stockSource
  if (k.startsWith('mission_')) return msg.operationsSource
  if (k === 'loss_plane' || /^air_(fight|aa|accidents|train|bombed|kamikaze|victories)|^aa_victories/.test(k))
    return msg.airHistorySource
  if (k.includes('casualties') && k !== 'observed_casualties') return msg.warsSource
  if (k.startsWith('observed_') || k.startsWith('loss_')) return msg.observedChangesSource
  if (k === 'civ_after_trade') return msg.civilianAfterTradeSource
  if (k.endsWith('_rate')) return msg.facilityOutputSource
  if (k.endsWith('_ic') && !k.startsWith('market')) return msg.lineOutputSource
  if (k === 'soldiers' || k === 'tanks' || k.startsWith('field_')) return msg.landEquipmentSource
  if (k === 'planes' || k === 'fighters' || k === 'bombers' || k === 'cas') return msg.airEquipmentSource
  if (metric(k).group === msg.government) return msg.nationalSource
  return msg.factionSource
}
export type Row = {
  key: string
  code: string
  color: string
  name: string
  nameAt?: (i: number) => string
  values: (number | null)[]
}
export type Mode = 'raw' | 'delta' | 'gain' | 'day' | 'index' | 'share'
export function read(r: Replay, scope: Subject, code: string, k: string, i: number) {
  return scope.kind === 'garrison'
    ? r.garrison(code, scope.district, k, i)
    : r.atIndex(code, k, i, scope.kind === 'front' ? scope.track : undefined)
}
export function series(
  p: Player,
  scope: Subject,
  metric: string,
  mode: Mode = 'raw',
  from = 0,
  denominator = '',
) {
  const r = p.repo,
    track = scope.kind === 'front' ? scope.track : 0,
    sides = track ? r.frontIdentities(track) : null,
    active = track ? r.frontCodes(track, p.i) : [],
    codes =
      scope.kind === 'world'
        ? scope.codes
        : sides
          ? [...new Set(sides.values())].map((group) => group.find((c) => active.includes(c)) ?? group[0])
          : p.codes(scope),
    colors = track ? frontColors(r, track, p.s) : plotColors(r, codes, p.s),
    stamps = r.meta.frames
  const rows: Row[] = codes.map((code) => ({
    key: sides?.get(code)?.[0] ?? code,
    code,
    name: r.name(code),
    nameAt: track ? (i) => r.name(r.frontActor(track, code, i)) : undefined,
    color: colors[code],
    values: r.clock.map((_, i) => {
      const a = read(r, scope, code, metric, i)
      if (!denominator || a == null) return a
      const b = read(r, scope, code, denominator, i)
      return b ? a / b : null
    }),
  }))
  if (mode === 'raw') return rows
  return rows.map((row) => ({
    ...row,
    values: row.values.map((a, i) => {
      if (a == null) return null
      if (mode === 'share') {
        const total = rows.reduce((v, b) => v + (b.values[i] || 0), 0)
        return total ? (a / total) * 100 : null
      }
      const base = mode === 'delta' || mode === 'index' ? from : i - 1,
        b = row.values[base]
      if (b == null || stamps[i].run !== stamps[base].run) return null
      if (mode === 'index') return b ? (a / b) * 100 : null
      return mode === 'day' ? ((a - b) * 24) / (r.clock[i] - r.clock[base]) : a - b
    }),
  }))
}
export const current = (p: Player, line: Row) => blend(line.values[p.i], line.values[p.m.right.i], p.m.t)
