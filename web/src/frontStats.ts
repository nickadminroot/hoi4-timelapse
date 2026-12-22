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
  required: ['soldier', 'шт'],
  fill: ['gauge'],
  tanks: ['tank'],
  light_tanks: ['tank', 'Л'],
  medium_tanks: ['tank', 'С'],
  heavy_tanks: ['tank', 'Т'],
  other_tanks: ['tank', '+'],
  field_artillery: ['gun'],
  field_guns: ['gun', 'Б'],
  field_spg: ['gun', 'САУ'],
  field_rockets: ['gun', 'Р'],
  field_anti_tank: ['gun', 'ПТ'],
  field_anti_air: ['gun', 'ПВО'],
  field_tank_destroyer: ['tank', 'ПТ'],
  field_tank_aa: ['tank', 'ЗСУ'],
  field_infantry: ['rifle'],
  field_support: ['crate'],
  field_motorized: ['truck'],
  field_mechanized: ['apc'],
  planes: ['plane'],
  wings: ['wing'],
  fighters: ['plane', 'И'],
  cas: ['plane', 'Ш'],
  bombers: ['plane', 'Б'],
  tac_bombers: ['plane', 'ТАБ'],
  nav_bombers: ['plane', 'МБ'],
  strat_bombers: ['plane', 'СБ'],
  other_planes: ['plane', '+'],
}
export const counterSign = (key: string) => counters[key]?.[0]
// Totals are part of each front record even in campaigns that predate
// separate equipment counts. Offer only the breakdowns in this archive.
const groups: [string, string[], string[]][] = [
  ['Личный состав', ['soldiers', 'divisions', 'required', 'fill'], []],
  ['Танки', ['tanks'], ['light_tanks', 'medium_tanks', 'heavy_tanks', 'other_tanks']],
  [
    'Артиллерия и установки',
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
  ['Снаряжение и транспорт', [], ['field_infantry', 'field_support', 'field_motorized', 'field_mechanized']],
  [
    'Авиация',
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
