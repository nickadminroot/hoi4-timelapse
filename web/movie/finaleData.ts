import { camps } from '../src/camps'
import { type Dict, type Replay } from '../src/data'
import { msg } from '../src/i18n'
import type { Scene } from './scene'

export type Side = (typeof camps)[number]
export type Matrix = Dict<Dict<number>>
export type National = 'output' | 'inflicted' | 'lost'
export type Totals = {
  years: number[]
  partial: number[]
  sides: Record<Side, Record<National | 'equipment', Matrix> & { flags: Dict<[string, string, string]> }>
}
export type Slice = { key: string; value: number; parts: Dict<number> }
const text = msg.finale
export const groups: Dict<string> = { general: text.general, air: msg.aircraft, tanks: msg.tanks }
export const equipmentName: Dict<string> = {
  infantry: msg.infantryEquipment,
  support: text.support,
  artillery: msg.artillery,
  anti_air: msg.antiAirGuns,
  anti_tank: msg.antiTankGuns,
  motorized: msg.trucks,
  mechanized: msg.mechanizedEquipment,
  helicopter: text.helicopter,
  train: msg.trains,
  armored: text.armored,
  heavy: msg.heavyTanks,
  light: msg.lightTanks,
  medium: msg.mediumTanks,
  super_heavy: text.superHeavy,
  amphibious: text.amphibious,
  modern: text.modern,
  flame: msg.flameTanks,
  destroyer: msg.tankDestroyers,
  spg: text.spg,
  aa: msg.bureauSpAntiAir,
  fighter: msg.lossesFighters,
  nav_bomber: text.naval,
  cas: msg.closeAirSupport,
  tac_bomber: msg.tacticalBombers,
  heavy_fighter: msg.heavyFighters,
  strat_bomber: msg.strategicBombers,
  transport_plane: msg.transportPlanes,
  small: text.small,
  medium_air: text.medium,
  large: text.large,
  other: msg.other,
}
export const total = (rows: Slice[]) => rows.reduce((s, row) => s + row.value, 0)
export function rank(matrix: Matrix, limit = 9): Slice[] {
  const rows = Object.entries(matrix)
    .map(([key, parts]) => ({ key, parts, value: Object.values(parts).reduce((s, n) => s + n, 0) }))
    .filter((d) => d.value > 0)
    .sort((a, b) => b.value - a.value)
  if (rows.length <= limit) return rows
  const tail = rows.splice(limit - 1),
    parts: Dict<number> = {}
  for (const row of tail) for (const [key, n] of Object.entries(row.parts)) parts[key] = (parts[key] ?? 0) + n
  return [...rows, { key: 'rest', parts, value: total(tail) }]
}
// Keep small countries in the register, even if their sector would be subpixel.
export function register(data: Totals['sides'][Side]) {
  const ids = new Set([data.output, data.inflicted, data.lost].flatMap(Object.keys))
  const sum = (v: Dict<number> = {}) => Object.values(v).reduce((a, b) => a + b, 0)
  return Array.from(ids, (id) => ({
    id,
    years: data.output[id] ?? {},
    output: sum(data.output[id]),
    inflicted: sum(data.inflicted[id]),
    lost: sum(data.lost[id]),
  })).sort((a, b) => b.output - a.output || b.inflicted - a.inflicted || b.lost - a.lost)
}
export function subtypes(group: Slice) {
  const types: Matrix = {}
  for (const [key, n] of Object.entries(group.parts)) {
    const name =
      group.key === 'air' && key === 'medium'
        ? 'medium_air'
        : group.key === 'tanks' && key === 'artillery'
          ? 'spg'
          : key
    types[name] = { value: n }
  }
  return rank(types)
}
export type Pair = { name: string; values: (number | null)[]; estimated?: boolean[] }
export function fronts(repo: Replay, scene: Scene, selected: [number, string][]): Pair[] {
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
export function forces(repo: Replay, scene: Scene): Pair[] {
  return [
    ['soldiers', msg.manpower],
    ['divisions', msg.divisions],
    ['field_artillery', msg.companiesGuns],
    ['tanks', msg.tanks],
    ['owned_aircraft', msg.aircraft],
    ['ships', msg.ships],
    ['military', text.factories],
  ].map(([key, name]) => ({ name, values: camps.map((k) => repo.atIndex(k, key, scene.to - 1)) }))
}
