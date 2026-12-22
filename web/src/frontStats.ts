import { msg } from './i18n'
import { abbreviated, fmt, lerp, type Counts, type Options, type Series } from './data'
import type { Sign } from './symbols'

export const DIVISION_ZOOM = 6
export const frontLenses = ['fronts', 'alliances', 'political', 'occupation', 'ownership']
export function showStrength(o: Options, zoom: number) {
  return o.strength && zoom < DIVISION_ZOOM && frontLenses.includes(o.lens)
}
export function frontSize(o: Options, span: number, selected: boolean, zoom: number) {
  if (o.frontScope === 'selected' && !selected) return
  if (span >= 130) return 'large'
  if (o.frontScope === 'major') return
  if (selected && span >= 65) return 'large'
  if (selected || span >= (zoom < 0.55 ? 60 : 24)) return 'small'
}

// A short qualifier distinguishes metrics that share a silhouette. These are
// also used on the map when several classes of the same weapon are compared.
const counters: Record<string, [Sign, string?]> = {
  soldiers: ['soldier'],
  divisions: ['division'],
  required: ['soldier', msg.requiredSymbol],
  fill: ['gauge'],
  tanks: ['tank'],
  light_tanks: ['tank', msg.lightSymbol],
  medium_tanks: ['tank', msg.mediumSymbol],
  heavy_tanks: ['tank', msg.heavySymbol],
  other_tanks: ['tank', '+'],
  field_artillery: ['gun'],
  field_guns: ['gun', msg.towedSymbol],
  field_spg: ['gun', msg.spgSymbol],
  field_rockets: ['gun', msg.rocketSymbol],
  field_anti_tank: ['gun', msg.antiTankSymbol],
  field_anti_air: ['gun', msg.aa],
  field_tank_destroyer: ['tank', msg.tdSymbol],
  field_tank_aa: ['tank', msg.spaaSymbol],
  field_infantry: ['rifle'],
  field_support: ['crate'],
  field_motorized: ['truck'],
  field_mechanized: ['apc'],
  planes: ['plane'],
  wings: ['wing'],
  fighters: ['plane', msg.fighterSymbol],
  cas: ['plane', msg.casSymbol],
  bombers: ['plane', msg.bombersSymbol],
  tac_bombers: ['plane', msg.tacticalSymbol],
  nav_bombers: ['plane', msg.navalSymbol],
  strat_bombers: ['plane', msg.strategicSymbol],
  other_planes: ['plane', '+'],
}
export const counterSign = (key: string) => counters[key]?.[0]
// Totals are part of each front record even in campaigns that predate
// separate equipment counts. Offer only the breakdowns in this archive.
const groups: [string, string[], string[]][] = [
  [msg.manpower, ['soldiers', 'divisions', 'required', 'fill'], []],
  [msg.tanks, ['tanks'], ['light_tanks', 'medium_tanks', 'heavy_tanks', 'other_tanks']],
  [
    msg.artilleryAndLaunchers,
    ['field_artillery'],
    [
      'field_guns',
      'field_spg',
      'field_rockets',
      'field_anti_tank',
      'field_anti_air',
      'field_tank_destroyer',
      'field_tank_aa',
    ],
  ],
  [msg.equipmentAndTransport, [], ['field_infantry', 'field_support', 'field_motorized', 'field_mechanized']],
  [
    msg.airForce,
    ['planes', 'wings'],
    ['fighters', 'cas', 'bombers', 'tac_bombers', 'nav_bombers', 'strat_bombers', 'other_planes'],
  ],
]
export function counterGroups(series: Series): [string, string[]][] {
  const available = new Set([...(series.groundKeys || []), ...(series.airKeys || [])])
  return groups.map(([name, base, detail]) => [name, [...base, ...detail.filter((k) => available.has(k))]])
}
export function counterOptions(series: Series, query: URLSearchParams, defaults: Options) {
  const keys = new Set(counterGroups(series).flatMap(([, group]) => group))
  const key = query.get('counter')
  const counter = key && keys.has(key) ? key : defaults.counter
  const extra = query.get('extra')?.split(',') ?? defaults.extra
  return { counter, extra: [...new Set(extra)].filter((k) => keys.has(k) && k !== counter).slice(0, 3) }
}

export type Stat = { key: string; sign: Sign; qualifier?: string; exact: string; short: string }
export function stats(o: Options, a: Counts, b = a, t = 0): Stat[] {
  const amount = (k: string) => lerp(a[k] || 0, b[k] || 0, t)
  return [o.counter, ...o.extra].map((key) => {
    const [sign, qualifier] = counters[key]
    if (key === 'fill') {
      const required = amount('required')
      const percent = required ? fmt((100 * amount('soldiers')) / required, 1) + '%' : '—'
      return { key, sign, exact: percent, short: percent }
    }
    const v = Math.round(amount(key))
    return { key, sign, qualifier, exact: fmt(v), short: abbreviated(v) }
  })
}
