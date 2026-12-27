import type { DesignSeries, DesignStage, Formation } from './designData'
import { fmt } from './data'
import { language } from './i18n'

const tr = (ru: string, en: string) => (language === 'ru' ? ru : en)

export function facts(s: DesignSeries, d: DesignStage) {
  const rows: [string, string][] = []
  if (s.kind === 'division') {
    rows.push([tr('Дивизии в боях', 'Divisions in combat'), fmt(d.combat)])
    if (d.shared != null)
      rows.push([
        tr('Из них воевали и в прошлом составе', 'Also fought with previous template'),
        fmt(d.shared),
      ])
    return rows
  }
  if (d.ic != null && d.ic > 0)
    rows.push([
      s.kind === 'ship' ? tr('Морской IC', 'Naval IC') : tr('Выработка · IC', 'Output · IC'),
      '≈ ' + fmt(d.ic, d.ic < 1 ? 2 : 0),
    ])
  if (s.kind === 'ship') {
    if (d.hulls != null || d.ic) rows.push([tr('Построено · шт.', 'New ships'), fmt(d.hulls)])
  } else if (d.ic || d.produced != null) {
    const count = (v: number | null) => (d.estimatedProduction && v != null ? '≈ ' : '') + fmt(v)
    if (d.converted) {
      rows.push([tr('Новых · шт.', 'New builds'), count(d.produced)])
      rows.push([tr('Переделано · шт.', 'Converted'), count(d.converted)])
    } else {
      const label =
        d.converted == null ? tr('Готово · шт.', 'Completed') : tr('Выпущено · шт.', 'Units built')
      rows.push([label, count(d.produced)])
    }
  }
  if (d.factories)
    rows.push([
      s.kind === 'ship' ? tr('Верфи · пик', 'Peak dockyards') : tr('Заводы · пик', 'Peak factories'),
      fmt(d.factories),
    ])
  if (d.combat)
    rows.push([
      s.kind === 'air'
        ? tr('На заданиях · пик', 'On missions · peak')
        : s.kind === 'tank'
          ? tr('В боях · пик машин', 'In combat · peak')
          : tr('Корабли в бою', 'Ships in combat'),
      fmt(d.combat),
    ])
  return rows
}
function dated(s: DesignSeries) {
  return s.stages.every((d) => d.effects?.frame === d.first)
}
type StatRow = { label: string; values: string[] }
export type StatGroup = { heading: string; rows: StatRow[] }
function formationStats(s: DesignSeries, qualifier: string): StatGroup[] {
  function stat(key: keyof Formation['stats'], label: string, places = 1) {
    return { label, values: s.stages.map((d) => fmt(d.formation?.stats[key], places)) }
  }
  return [
    {
      heading: dated(s) ? tr('Шаблон с бонусами', 'Template with modifiers') : tr('Шаблон', 'Template'),
      rows: [
        stat('width', tr('Ширина фронта', 'Combat width')),
        stat('manpower', tr('Личный состав', 'Manpower'), 0),
        stat('hp', tr('Макс. прочность', 'Max. HP')),
        stat('maxOrganisation', tr('Макс. организация', 'Max. organisation')),
        stat('supply', tr('Расход снабжения', 'Supply use'), 2),
      ],
    },
    {
      heading: dated(s)
        ? tr('Снаряжение и бонусы', 'Equipment and modifiers') + qualifier
        : tr('По снаряжению', 'Equipped') + qualifier,
      rows: [
        stat('softAttack', tr('Против пехоты', 'Soft attack')),
        stat('hardAttack', tr('Против бронетехники', 'Hard attack')),
        stat('airAttack', tr('ПВО', 'Air attack')),
        stat('defense', tr('Защита', 'Defence')),
        stat('breakthrough', tr('Прорыв', 'Breakthrough')),
        stat('ic', tr('Снаряжение · IC', 'Equipment · IC'), 0),
      ],
    },
  ]
}
export function statGroups(s: DesignSeries, video = false): StatGroup[] {
  const qualifier = video ? '' : tr(' · оценка', ' · estimate')
  if (s.kind === 'division')
    return formationStats(s, qualifier)
      .map((g) => ({ ...g, rows: g.rows.filter((r) => r.values.some((v) => v !== '—')) }))
      .filter((g) => g.rows.length)
  const keys = new Map(s.stages.flatMap((d) => (d.stats ?? []).map((stat) => [stat.key, stat] as const)))
  const rows = [...keys.values()].map(({ key, label, unit }) => ({
    label: label + (unit ? ' · ' + unit : ''),
    values: s.stages.map((d) => {
      const v = d.stats?.find((r) => r.key === key)?.value
      return fmt(v, v != null && (Math.abs(v) < 10 || key === 'build_cost_ic') ? 2 : 1)
    }),
  }))
  return rows.length
    ? [
        {
          heading: dated(s)
            ? tr('С учётом бонусов', 'With modifiers') + qualifier
            : video
              ? tr('Характеристики', 'Stats')
              : tr('Характеристики · оценка', 'Estimated stats'),
          rows,
        },
      ]
    : []
}
