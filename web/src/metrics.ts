import { blend, fmt, keyText, type Dict, type Replay, type Series } from './data'
import type { Subject, Player } from './player'
import { frontColors, plotColors } from './style'
import { costKey, costMetric, costSource, costUnit, weekPeople, triple } from './losses'

// Human-readable labels are separate from stable field IDs used by exports.
const groups: Dict<Dict<string>> = {
  Армия: {
    field_guns: 'Буксируемые орудия',
    field_spg: 'Артиллерийские САУ',
    field_rockets: 'Реактивная артиллерия',
    other_tanks: 'Прочие танки',
    soldiers: 'Личный состав',
    organisation: 'Организация',
    strength: 'Прочность',
    divisions: 'Дивизии',
    required: 'Людей по штату',
    fill: 'Укомплектованность',
    manpower: 'Людские резервы',
    exile_manpower: 'Резервы в изгнании',
    tanks: 'Танки',
    light_tanks: 'Лёгкие танки',
    medium_tanks: 'Средние танки',
    heavy_tanks: 'Тяжёлые танки',
    field_artillery: 'Артиллерия',
    length: 'Длина линии',
  },
  'Боевые характеристики': {
    soft_attack: 'Противопехотная атака',
    hard_attack: 'Противотанковая атака',
    defense: 'Защита',
    breakthrough: 'Прорыв',
    air_attack: 'Воздушная атака дивизий',
    hardness: 'Доля техники',
    mobile_share: 'Доля подвижных батальонов',
    combat_width: 'Ширина фронта дивизий',
    suppression: 'Подавление',
    line_battalions: 'Линейные батальоны',
    mobile_battalions: 'Подвижные батальоны',
    supply_demand: 'Потребление снабжения',
  },
  'Урон за 7 суток': {
    org_damage: 'Урон организации на земле',
    str_damage: 'Урон прочности на земле',
    air_org_damage: 'Урон авиации по организации',
    air_str_damage: 'Урон авиации по прочности',
  },
  Авиация: {
    air_power: 'Превосходство в воздухе',
    tac_bombers: 'Тактические бомбардировщики',
    nav_bombers: 'Морские бомбардировщики',
    strat_bombers: 'Стратегические бомбардировщики',
    other_planes: 'Прочие самолёты',
    planes: 'Самолёты',
    wings: 'Авиакрылья',
    air_crew: 'Личный состав крыльев',
    fighters: 'Истребители',
    cas: 'Штурмовики',
    bombers: 'Бомбардировщики',
    mission_planes: 'Участвуют в операциях',
    mission_wings: 'Крылья на задании',
    mission_superiority: 'Вклад в превосходство',
    air_victories: 'Победы в воздухе',
    aa_victories: 'Сбито огнём ПВО',
  },
  Флот: {
    ships: 'Боевые корабли',
    sailors: 'Личный состав флота',
    submarines: 'Подлодки',
    convoys: 'Конвои',
    ships_built: 'Построено кораблей',
    convoys_built: 'Построено конвоев',
    observed_hulls: 'Новые корпуса',
    observed_refits: 'Переоснащения',
    ships_sunk: 'Потоплено вражеских кораблей',
  },
  Потери: {
    front_losses: 'Накопленные потери людей',
    week_casualties: 'Потери людей · 7 дн.',
    loss_per_battle: 'Потери за бой · последние 10',
    reported_losses: 'Потери по отчётам',
    estimated_losses: 'Оценка потерь без отчёта',
    planes_lost: 'Потери самолётов за 7 суток',
    front_battles: 'Учтено боёв',
    observed_casualties: 'Потери людей',
    war_casualties: 'Потери в текущих войнах',
    unknown_casualties: 'Потери без атрибуции',
    observed_equipment: 'Потери снаряжения',
    logged_equipment: 'Снаряжение в журнале потерь',
    ships_lost: 'Потеряно кораблей',
    convoys_lost: 'Потеряно конвоев',
    loss_tank: 'Танки',
    loss_plane: 'Самолёты',
    air_fight_lost: 'В воздушных боях',
    air_aa_lost: 'От огня ПВО',
    air_accidents: 'В авиакатастрофах',
    air_train_lost: 'От бронепоездов',
    air_bombed_lost: 'Под бомбардировками',
    air_kamikaze: 'Камикадзе',
  },
  Промышленность: {
    military: 'Военные заводы',
    dockyards: 'Верфи',
    civilian: 'Гражданские фабрики',
    factories: 'Все предприятия',
    healthy_mil: 'Исправные военные заводы',
    healthy_civ: 'Исправные фабрики',
    healthy_dock: 'Исправные верфи',
    active_mil: 'Занятые военные заводы',
    active_dock: 'Занятые верфи',
    active_civ: 'Фабрики на стройках',
    offsite_mil: 'Военные заводы вне карты',
    offsite_dock: 'Верфи вне карты',
    offsite_civ: 'Фабрики вне карты',
  },
  Выработка: {
    mil_ic: 'Военная выработка',
    naval_ic: 'Выработка верфей',
    civ_ic: 'Строительная выработка',
    total_ic: 'Суммарная выработка',
    repair_ic: 'Из неё на ремонт',
    mil_rate: 'На военный завод',
    naval_rate: 'На верфь',
    civ_rate: 'На занятую фабрику',
    est_mil_ic: 'Военная выработка за всё время',
    est_naval_ic: 'Флот за всё время',
    est_civ_ic: 'Строительство за всё время',
    est_total_ic: 'Всего IC за всё время',
  },
  Торговля: {
    civ_after_trade: 'Фабрики после сделок',
    trade_in: 'Фабрики от экспорта',
    trade_out: 'Фабрики за импорт',
    trade_balance: 'Баланс по торговле',
    license_in: 'Получено за лицензии',
    license_out: 'Уплачено за лицензии',
    market_in_ic: 'Получено CIC на рынке',
    market_out_ic: 'Уплачено CIC на рынке',
    cic_bank: 'Резерв CIC',
  },
  Территория: {
    controlled: 'Подконтрольные провинции',
    occupied: 'Оккупированные провинции',
    owned: 'Владение провинциями',
    under_control: 'Подконтрольные регионы',
  },
  Топливо: {
    unit_fuel: 'Топливо в дивизиях',
    fuel_demand: 'Расход топлива за сутки боя',
    fuel: 'Запас топлива',
    max_fuel: 'Вместимость хранилищ',
    fuel_gain_24h: 'Получено за сутки',
    fuel_consumed_24h: 'Потрачено за сутки',
  },
  Государство: {
    stability: 'Стабильность',
    war_support: 'Поддержка войны',
    political_power: 'Политическая власть',
    command_power: 'Командный ресурс',
    army_experience: 'Опыт армии',
    air_experience: 'Опыт авиации',
    navy_experience: 'Опыт флота',
    research_slots: 'Ячейки исследований',
    technology_count: 'Изучено технологий',
    completed_focus_count: 'Завершено фокусов',
  },
}
const products: Dict<string> = {
  air_base: 'Авиабазы',
  civilian_factory: 'Гражданские фабрики',
  dockyard: 'Верфи',
  fuel_silo: 'Нефтехранилища',
  infrastructure: 'Инфраструктура',
  military_factory: 'Военные заводы',
  naval_fort: 'Береговые укрепления',
  land_fort: 'Наземные укрепления',
  other: 'Прочие постройки',
  port: 'Порты',
  refinery: 'НПЗ',
  anti_air_building: 'ПВО',
  radar_station: 'Радары',
  air_transport: 'Транспортные самолёты',
  anti_air: 'Зенитные орудия',
  anti_tank: 'Противотанковые орудия',
  armor: 'Бронетехника',
  tank: 'Танки',
  artillery: 'Артиллерия',
  capital_ship: 'Крупные корабли',
  carrier: 'Авианосцы',
  cas: 'Штурмовики',
  convoy: 'Конвои',
  fighter: 'Истребители',
  flame: 'Огнемётная техника',
  heavy_fighter: 'Тяжёлые истребители',
  infantry: 'Пехотное снаряжение',
  maritime_patrol_plane: 'Патрульные самолёты',
  mechanized: 'Бронетранспортёры',
  motorized: 'Грузовики',
  naval_bomber: 'Морские бомбардировщики',
  scout_plane: 'Разведчики',
  screen_ship: 'Корабли охранения',
  strategic_bomber: 'Стратегические бомбардировщики',
  submarine: 'Подлодки',
  support: 'Дополнительное оснащение',
  tactical_bomber: 'Тактические бомбардировщики',
  train: 'Поезда',
  tank_aa: 'ЗСУ',
  tank_destroyer: 'ПТ-САУ',
  plane: 'Самолёты',
  aluminium: 'Алюминий',
  chromium: 'Хром',
  coal: 'Уголь',
  oil: 'Нефть',
  rubber: 'Резина',
  steel: 'Сталь',
  tungsten: 'Вольфрам',
}
const families: Dict<string> = {
  loss_: 'Потери',
  field_: 'Армия',
  store_: 'На складах',
  made_equipment_: 'Произведено',
  made_construction_: 'Построено',
  produced_: 'Добыча',
  available_: 'Сырьё в наличии',
  balance_: 'Баланс сырья',
}
const book = new Map<string, { group: string; name: string }>()
for (const [group, items] of Object.entries(groups))
  for (const [k, name] of Object.entries(items)) book.set(k, { group, name })
export function metric(k: string) {
  if (k === triple) return { group: 'Сводка', name: 'Накопленные потери' }
  if (costKey(k)) return costMetric(k)
  let result = book.get(k)
  if (result) return result
  const prefix = Object.keys(families).find((x) => k.startsWith(x)) || '',
    suffix = k.slice(prefix.length)
  result = { group: families[prefix] || 'Прочее', name: products[suffix] || keyText(suffix) }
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
  costKey(k)
    ? costUnit(k) === '%'
    : ['stability', 'war_support', 'fill', 'hardness', 'mobile_share'].includes(k)
export const places = (k: string) =>
  costKey(k)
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
  if (k === 'loss_per_battle') return 'чел./бой'
  if (costKey(k)) return costUnit(k)
  if (k.endsWith('_losses')) return 'чел.'
  if (k === 'fuel_demand') return 'ед./сутки'
  if (k.startsWith('market') || k === 'cic_bank') return 'CIC'
  if (k.startsWith('est_')) return 'IC'
  if (k.endsWith('_ic') || k.endsWith('_rate')) return 'IC/день'
  if (k === 'length') return 'км'
  if (/soldiers|manpower|required|casualties|sailors|air_crew/.test(k)) return 'чел.'
  return ''
}
export const display = (k: string, x: number | null) =>
  fmt(x, places(k)) + (x != null && percent(k) ? '%' : '')
const definitions: Dict<string> = {
  organisation: 'Сумма текущих очков организации дивизий в сейве.',
  strength: 'Сумма оставшихся очков прочности дивизий в сейве.',
  unit_fuel: 'Фактический запас топлива в дивизиях на дату сейва.',
  fuel_demand:
    'Расчёт на 24 часа боя без движения по технике, шаблонам и правилам партии. Сейв не даёт почасового расхода каждого подразделения.',
  hardness:
    'Средняя доля техники по линейным батальонам. Оценка по фактической комплектации, без бонусов технологий и страны.',
  mobile_share: 'Доля линейных батальонов, которым по штату нужны грузовики, БТР, бронеавтомобили или танки.',
  mobile_battalions: 'Линейные батальоны с моторизованной или бронированной техникой по штату.',
  front_losses:
    'С начала фронта. К потерям людей из уникальных отчётов добавлена оценка по завершившимся боям без отчёта. Бои между сейвами могут отсутствовать.',
  reported_losses:
    'Люди, потерянные с начала фронта по отчётам из всех сейвов. Повторы из разных театров учтены один раз.',
  estimated_losses:
    'С начала фронта по боям без отчёта. Используем сохранённые потери или оценку по урону прочности и числу людей на очко прочности, если она выше.',
  loss_per_battle:
    'Средние людские потери в последних 10 завершённых боях или во всех, если боёв меньше. Включают оценки для боёв без отчёта.',
  front_battles: 'Число учтённых завершённых боёв с начала фронта, включая бои с оценкой потерь.',
  air_power:
    'Сумма игровых очков превосходства выполняющих задания крыльев во всех воздушных регионах фронта. Один регион может включать несколько фронтов.',
  planes_lost:
    'Свои потери по всем причинам за последние 7 суток по воздушным регионам фронта. Пропуск в журнале даёт прочерк.',
}
export function origin(k: string, scope: Subject) {
  if (k === triple)
    return 'Люди, наземная техника и авиация. IC — оценка стоимости восполнения по доступным журналам. У каждого графика своя шкала.'
  if (costKey(k)) return costSource(k, scope.kind === 'front')
  if (k === weekPeople)
    return (
      'Прирост за последние 7 игровых суток. ' +
      (scope.kind === 'front'
        ? definitions.front_losses
        : 'Наблюдаемые потери людей по войнам с начала ветки.')
    )
  if (definitions[k]) return definitions[k]
  if (k.endsWith('_damage'))
    return `Урон, нанесённый ${k.startsWith('air_') ? 'авиацией' : 'наземными частями'} противнику за 7 суток. Сумма приростов урона в активных боях. Урон между последним наблюдением и концом боя может отсутствовать.`
  if (['combat_width', 'suppression', 'supply_demand', 'line_battalions'].includes(k))
    return 'Сумма по батальонам и ротам поддержки из действующих шаблонов дивизий и правил партии.'
  if (['soft_attack', 'hard_attack', 'defense', 'breakthrough', 'air_attack'].includes(k))
    return 'Оценка суммы базовых характеристик дивизий по батальонам, модулям и наличной технике. Без бонусов технологий, страны, командования и условий боя.'
  if (k === 'length')
    return 'Сумма рёбер захваченных провинций вдоль линии соприкосновения. Длина в игровых км.'
  if (k === 'fill') return 'Доля занятых мест в дивизиях. Фактическая численность делится на штатную.'
  if (scope.kind === 'front')
    return ['planes', 'wings', 'fighters', 'cas', 'bombers', 'other_planes'].includes(k) ||
      k.endsWith('_bombers')
      ? 'По ближайшей точке фронта от базы. Ограничений по расстоянию и суше нет.'
      : 'Дивизии по боевой стороне и ближайшей точке допустимого фронта в радиусе отсечения.'
  if (scope.kind === 'garrison')
    return 'Дивизии района без доступного фронта в выбранном радиусе. Пустой район даёт ноль.'
  if (k.startsWith('est_'))
    return 'Оценка от начала ветки. Скорость на каждом сейве умножена на число игровых суток до следующего, включая доли дня.'
  if (k.startsWith('made_'))
    return 'Прирост игровых счётчиков с начала ветки. При сбросе счётчика учитывается его новое значение.'
  if (k.startsWith('store_'))
    return 'Сумма положительных остатков на складе страны. Отрицательные записи и рынок доступны в досье.'
  if (k.startsWith('mission_'))
    return 'Действующие операции с учётом фактического участия крыльев в заданиях.'
  if (k === 'loss_plane' || /^air_(fight|aa|accidents|train|bombed|kamikaze|victories)|^aa_victories/.test(k))
    return 'Из журнала авиации с начала ветки. Пропуски при редких сохранениях разобраны в досье.'
  if (k.includes('casualties') && k !== 'observed_casualties')
    return 'Сумма по конфликтам, записанным в текущем сейве. При завершении войны может снижаться.'
  if (k.startsWith('observed_') || k.startsWith('loss_'))
    return 'Сумма наблюдавшихся изменений с начала ветки. Пропущенные между сейвами записи игра может не сохранить.'
  if (k === 'civ_after_trade')
    return 'Исправные фабрики с учётом оплаты за ресурсы и лицензии. До вычета занятых фабрик и товаров народного потребления.'
  if (k.endsWith('_rate'))
    return 'Суммарная скорость линий, делённая на число занятых предприятий. Без занятых предприятий значение отсутствует.'
  if (k.endsWith('_ic') && !k.startsWith('market'))
    return 'Сумма сохранённых скоростей действующих линий в день. Строительство включает ремонт.'
  if (k === 'soldiers' || k === 'tanks' || k.startsWith('field_'))
    return 'В составе дивизий по стране происхождения на момент сохранения. Склады учитываются отдельно.'
  if (k === 'planes' || k === 'fighters' || k === 'bombers' || k === 'cas')
    return 'Фактическое оснащение авиакрыльев. Специализация взята из роли крыла.'
  if (metric(k).group === 'Государство') return 'По данным страны. Показатель не суммируется для альянса.'
  return 'По данным каждого сохранения. Для альянсов учитывается состав на соответствующую дату.'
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
