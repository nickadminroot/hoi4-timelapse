import type { Series } from './data'
import { counterSign } from './frontStats'
import { display, frontFields, label, metric } from './metrics'
import type { Sign } from './symbols'

export type FrontDisplay = { primary: string; rows: string[]; chart: string }
export const maxRows = 10

// The same menu and saved layout work on older campaigns with fewer columns.
export function frontDisplay(s: Series, saved?: Partial<FrontDisplay> | null): FrontDisplay {
  const fields = frontFields(s)
  const primary =
    saved?.primary && saved.primary !== 'length' && fields.includes(saved.primary)
      ? saved.primary
      : 'soldiers'
  const rows = Array.isArray(saved?.rows)
    ? saved.rows
    : ['field_artillery', 'tanks', 'planes', 'org_damage', 'air_org_damage']
  const chart =
    saved?.chart && fields.includes(saved.chart)
      ? saved.chart
      : fields.includes('front_losses')
        ? 'front_losses'
        : 'soldiers'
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
  field_artillery: 'Орудия',
  fill: 'По штату',
  soft_attack: 'Против пехоты',
  hard_attack: 'Против бронецелей',
  air_attack: 'Атака ПВО',
  combat_width: 'Ширина фронта',
  mobile_share: 'Подвижные части',
  line_battalions: 'Батальоны',
  mobile_battalions: 'Подв. батальоны',
  unit_fuel: 'Запас топлива',
  fuel_demand: 'Топливо / сутки',
  supply_demand: 'Снабжение',
  air_power: 'Прев. в воздухе',
  planes_lost: 'Потери самолётов · 7 дн.',
  loss_per_battle: 'Потери за бой',
  reported_losses: 'По отчётам',
  estimated_losses: 'Без отчёта',
  front_losses: 'Потери людей',
  org_damage: 'Урон по орг. · 7 дн.',
  str_damage: 'Урон по прочн. · 7 дн.',
  air_org_damage: 'Авиация по орг. · 7 дн.',
  air_str_damage: 'Авиация по прочн. · 7 дн.',
  field_anti_tank: 'Орудия ПТО',
  field_anti_air: 'Зенитки',
  field_infantry: 'Оружие пехоты',
  field_support: 'Доп. оснащение',
  field_guns: 'Букс. орудия',
  field_rockets: 'Реакт. артиллерия',
  field_spg: 'САУ',
  tac_bombers: 'Тактич. бомб.',
  strat_bombers: 'Страт. бомб.',
  nav_bombers: 'Морские бомб.',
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
  soft_attack: 'rifle',
  hard_attack: 'tank',
  suppression: 'shield',
  air_power: 'wing',
  planes_lost: 'plane',
  air_org_damage: 'plane',
  air_str_damage: 'plane',
  line_battalions: 'division',
}
export const inverse = (k: string) => k.endsWith('_losses') || k === 'planes_lost' || k === 'loss_per_battle'
export const rowSign = (k: string): Sign => icons[k] || counterSign(k) || (inverse(k) ? 'lost' : 'battle')
export const rowLabel = (k: string) => (inverse(k) ? '↓ ' : '') + (titles[k] || label(k))
export const chartLabel = (k: string) => label(k) + (k.endsWith('_damage') ? ' · 7 суток' : '')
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
  const approx = calculated(k) || (hasEstimate && (k === 'front_losses' || k === 'loss_per_battle'))
  return (approx && value ? '≈' : '') + display(k, value)
}
// Only the colour split is inverted. Values and trend lines always represent own losses.
export function advantage(k: string, a: number | null, b: number | null) {
  if (a == null || b == null) return null
  if (a + b === 0) return inverse(k) ? 0.5 : null
  return (inverse(k) ? b : a) / (a + b)
}
