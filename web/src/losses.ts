import { campAt, type CampPlan } from './camps'
import type { Dict, Meta, Series, Stamp } from './data'

type Amounts = Dict<number>
type Inventory = [army: number, wings: number, groundStores: number, airStores: number, missing: number]
export type LossData = {
  assets?: [frame: number, tag: string, faction: string, ...stock: Inventory][]
  stores?: boolean
  countries: [frame: number, tag: string, faction: string, changes: Amounts][]
  fronts: [frame: number, track: number, code: string, changes: Amounts][]
  air: boolean
  regions: boolean
}

const ground = {
  ground: 'Наземная техника',
  battle: 'Наземные бои',
  attrition: 'Износ и прочие причины',
  wear: 'Износ вне боя',
  combat_wear: 'Износ в бою',
  training: 'Учения',
  logistics: 'Снабжение',
  recovered: 'Возвращённая техника',
  infantry: 'Пехотное оружие',
  support: 'Доп. оснащение',
  armor: 'Бронетехника',
  guns: 'Артиллерия, ПТО и ПВО',
  transport: 'Транспорт',
  other: 'Прочее снаряжение',
}
const air = {
  air: 'Авиация',
  dogfight: 'Воздушные бои',
  aa: 'Огонь ПВО',
  accident: 'Аварии',
  bombed: 'На аэродромах',
  kamikaze: 'Камикадзе',
  fighter: 'Истребители',
  cas: 'Штурмовики',
  bomber: 'Бомбардировщики',
  misc_air: 'Прочие самолёты',
}
const combined = { total: 'Техника и авиация' }
const industry = {
  output: 'Военная выработка',
  balance: 'Выработка минус потери',
  share: 'Потери к выработке',
}
const coverage = { unpriced_ground: 'Без цены · техника', unpriced_air: 'Без цены · самолёты' }
const holdings: Dict<string> = {
  field_ground_ic: 'Снаряжение дивизий',
  field_air_ic: 'Авиация в крыльях',
  field_total_ic: 'Армия и авиация в строю',
  store_ground_ic: 'Наземное снаряжение на складах',
  store_air_ic: 'Самолёты на складах',
  store_total_ic: 'Все запасы на складах',
  assets_unpriced: 'Без цены в строю и на складах',
}
export const assetKey = (k: string) => Object.hasOwn(holdings, k)
function holdingValue(key: string, [army, wings, land, air, missing]: Inventory = [0, 0, 0, 0, 0]) {
  switch (key) {
    case 'field_ground_ic':
      return army
    case 'field_air_ic':
      return wings
    case 'field_total_ic':
      return army + wings
    case 'store_ground_ic':
      return land
    case 'store_air_ic':
      return air
    case 'store_total_ic':
      return land + air
    default:
      return missing
  }
}
const components: Dict<string> = { ...ground, ...air, ...combined, ...industry, ...coverage }
const weekly = (key: string) => key.startsWith('week_')
const component = (key: string) => key.slice(5, -3)
export const costKey = (key: string) => /^(week|loss)_.+_ic$/.test(key) || assetKey(key)
export const costUnit = (key: string) =>
  key.includes('unpriced') ? 'шт.' : key.includes('share_') ? '%' : 'IC'
export const lostCost = (key: string) =>
  costKey(key) && !assetKey(key) && !['recovered', 'output', 'balance'].includes(component(key))
export const weekPeople = 'week_casualties'
export const defaultCurves = ['front_losses', 'loss_ground_ic', 'loss_air_ic']
export const triple = 'loss_charts'
export const curveTitles = ['Люди', 'Техника · IC', 'Авиация · IC']
export const curvesFor = (front: boolean) =>
  front ? defaultCurves : ['observed_casualties', ...defaultCurves.slice(1)]
export const chartOptions = (keys: string[], front = true) =>
  curvesFor(front).every((k) => keys.includes(k)) ? [triple, ...keys] : keys
export const weeklyRows = [weekPeople, 'week_ground_ic', 'week_air_ic']
export const costGroups = [
  'Потери в IC · 7 суток',
  'Потери в IC · накопленные',
  'Производство и потери',
  'Полнота оценки',
  'В строю и на складах',
]
export function costMetric(key: string) {
  if (assetKey(key))
    return {
      group: key === 'assets_unpriced' ? costGroups[3] : costGroups[4],
      name: holdings[key] + ' · ' + costUnit(key),
    }
  const k = component(key),
    week = weekly(key)
  const group = k in industry ? costGroups[2] : k in coverage ? costGroups[3] : costGroups[week ? 0 : 1]
  const name = components[k] + ' · ' + costUnit(key) + (week ? ' · 7 дн.' : ' · всего')
  return { group, name }
}
export function costSource(key: string, front: boolean) {
  if (key === 'assets_unpriced')
    return 'Количество единиц без доступной цены в частях и на складах. В стоимость они не включены.'
  if (assetKey(key))
    return (
      (key.startsWith('store_')
        ? 'Положительные остатки на складах без техники в частях.'
        : 'Фактическое снаряжение дивизий и авиакрыльев по стране происхождения, без складов.') +
      ' Оценка на дату сейва по последней известной цене модели на производственной линии, базовой стоимости или аналогам. Для альянса берётся его состав на эту дату.'
    )
  const k = component(key)
  const period = weekly(key)
    ? 'За 7 игровых суток по датам наблюдений. '
    : front
      ? 'С начала фронта. '
      : 'С начала ветки. '
  if (k in coverage)
    return period + 'Количество потерянных единиц без доступной цены. В сумму IC они не включены.'
  if (k in industry)
    return (
      period +
      'Военная выработка по скорости линий между сейвами. В сравнении учтены наземная техника и авиация, без трофеев и ленд-лиза. При нулевой выработке доля не определена.'
    )
  let text = period + 'Оценка стоимости восполнения в IC. '
  if (!(k in air))
    text +=
      'Журналы стран и уникальные боевые отчёты. Цены линий, базовые цены и аналоги из правил партии. Возврат техники показан отдельно. '
  if (k in air || k === 'total')
    text +=
      'Свои потери по воздушным регионам. Цена взвешена по моделям крыльев того же класса в регионе, стране или мире. '
  if (front)
    text +=
      'Место боя берётся из отчёта. Остальные потери распределены по составу частей до 1 000 км и участкам линии в воздушных регионах. Тыл и учения остаются у страны. '
  if (['wear', 'combat_wear', 'training'].includes(k)) text += 'Расшифровка кода причины предварительная. '
  return text + 'Пропуски журналов и техника без оценки могут занижать сумму.'
}
function costFields(planes: boolean, front: boolean) {
  const keys = [
    'ground',
    ...(planes ? ['air', 'total'] : []),
    ...Object.keys(ground).slice(1),
    ...(planes ? Object.keys(air).slice(1) : []),
    'unpriced_ground',
    ...(planes ? ['unpriced_air'] : []),
    ...(front || !planes ? [] : Object.keys(industry)),
  ]
  return keys
    .filter((k) => !front || k !== 'training')
    .flatMap((k) => ['loss_' + k + '_ic', 'week_' + k + '_ic'])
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
function lookback(frames: Stamp[]) {
  let start = 0
  return frames.map((f, i) => {
    if (!i || frames[i - 1].run !== f.run) start = i
    while (start < i && frames[start].hours <= f.hours - week) start++
    return start
  })
}
function reading(key: string, total: Amounts, prior: Amounts) {
  const k = component(key),
    recent = weekly(key)
  const change = (name: string) => amount(total, name) - (recent ? amount(prior, name) : 0)
  if ((k in air || k === 'total' || k === 'balance' || k === 'share') && recent && change('air_gap') > 0)
    return null
  if (k === 'balance') return change('output') - change('total')
  if (k === 'share') return change('output') > 0 ? (100 * change('total')) / change('output') : null
  const n = change(k)
  if (!n && ((k === 'ground' && change('unpriced_ground')) || (k === 'air' && change('unpriced_air'))))
    return null
  return Math.abs(n) < 1e-6 ? 0 : n
}

// Materialize only the selected national columns. A long campaign may have
// hundreds of mostly inactive countries and dozens of equipment categories.
export class CountryLosses {
  keys: string[]
  private assets = new Map<string, Map<number, Inventory>>()
  private days = new Map<string, Map<number, Amounts>>()
  private cache = new Map<string, (number | null)[]>()
  private start: number[]
  constructor(
    private meta: Meta,
    private series: Series,
    data: LossData | undefined,
    plan?: CampPlan,
  ) {
    this.start = lookback(meta.frames)
    this.keys = data ? costFields(data.air, false) : []
    if (data?.assets)
      this.keys.push(...Object.keys(holdings).filter((k) => data.stores || !k.startsWith('store_')))
    if (series.fields.includes('observed_casualties')) this.keys.unshift(weekPeople)
    // Inventories follow their current owner. Unlike debits, they are never
    // carried over from one save to another, even if the previous value was high.
    for (const [frame, tag, faction, ...stock] of data?.assets || []) {
      const side = plan ? campAt(plan, tag, frame) : faction
      for (const code of side && side !== tag ? [tag, side] : [tag]) {
        let rows = this.assets.get(code)
        if (!rows) this.assets.set(code, (rows = new Map()))
        const row = rows.get(frame)
        if (row) for (let j = 0; j < stock.length; j++) row[j] += stock[j]
        else rows.set(frame, code === tag ? stock : [...stock])
      }
    }
    for (const [frame, tag, faction, amounts] of data?.countries || []) {
      const side = plan ? campAt(plan, tag, frame) : faction
      for (const code of side && side !== tag ? [tag, side] : [tag]) {
        let rows = this.days.get(code)
        if (!rows) this.days.set(code, (rows = new Map()))
        const row = rows.get(frame)
        if (row) add(row, amounts)
        else rows.set(frame, { ...amounts })
      }
    }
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
    if (!rows) return []
    if (assetKey(key)) {
      const assets = this.assets.get(code)
      return this.meta.frames.map((f, i) => (rows[i] ? holdingValue(key, assets?.get(f.frame)) : null))
    }
    const people = this.series.fields.indexOf('observed_casualties'),
      output = this.series.fields.indexOf('est_mil_ic')
    const totals: Amounts[] = []
    let total: Amounts = {}
    return this.meta.frames.map((f, i) => {
      const fresh = !i || this.meta.frames[i - 1].run !== f.run
      if (fresh) total = {}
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
      const prior = j >= 0 && this.meta.frames[j].run === f.run ? totals[j] : {}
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
  const fields = data ? costFields(data.air && data.regions, true) : []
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
        const total = { ...before, people: target.front_losses ?? 0 }
        const delta = byDay.get(`${track}/${frame}/${code}`)
        if (delta) add(total, delta)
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
