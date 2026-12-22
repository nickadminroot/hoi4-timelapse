import type { Occurrence } from './data'
import { short } from './common'
import type { Player } from './player'
export const eventTypes: Record<string, string> = {
  pocket_siege: 'Котёл',
  naval_battle: 'Морское сражение',
  camp_change: 'Смена лагеря',
  faction_join: 'Вступление в альянс',
  faction_leave: 'Выход из альянса',
  war_start: 'Начало боевых действий',
  war_end: 'Прекращение боевых действий',
  capital_lost: 'Потеря столичного региона',
  capital_return: 'Возвращение столицы',
  capital_control: 'Смена контроля над столицей',
  capital_move: 'Перенос столицы',
  territory_gain: 'Переход территорий',
  territory_return: 'Возврат территорий',
  front_open: 'Новый фронт',
  front_close: 'Закрытие фронта',
  front_peak: 'Пик численности на фронте',
}
export function eventName(p: Player, e: Occurrence) {
  const name = (k: string) => short(p.repo.name(k))
  return `${eventTypes[e.kind] || e.kind} · ${e.state ? p.repo.state(e.state) : [name(e.a), e.b && name(e.b)].filter(Boolean).join(e.kind.includes('faction') || e.kind === 'camp_change' ? ' → ' : ' × ')}`
}
