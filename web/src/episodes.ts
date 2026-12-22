import type { Sign } from './symbols'
import { eventHold, eventHours } from './eventPulse'
import { clamp, fmt, type Occurrence, type Replay, type Moment } from './data'

type Sample = { frame: number; province: number }
type ArmySample = Sample & { count: number; people: number; ring: boolean; lost: number }
type SeaSample = Sample & { count: number[]; duration: number; lost: number[] }
export type Pocket = {
  type: 'pocket'
  end: number | null
  reason: string
  samples: ArmySample[]
  lost: number
  unknown: number
  out: number
  roster: { id: number; tag: string; first: number; until: number | null; status: string }[]
}
export type Naval = {
  type: 'naval'
  end: number | null
  number: number
  reason: string
  samples: SeaSample[]
  parties: string[][]
  classes: Record<string, number>[]
  sunk: { frame: number; tag: string; name: string; kind: string; side: number }[]
  lost: number[]
}
export type Episode = Pocket | Naval
export const results: Record<string, string> = {
  relieved: 'Кольцо прорвано',
  escaped: 'Выход из окружения',
  destroyed: 'Котёл ликвидирован',
  joined: 'Котлы объединились',
  uncertain: 'Исход не установлен',
  ongoing: 'До конца записи',
  ended: 'Бой завершён',
}
export function location(r: Replay, e: Occurrence) {
  const id = e.province!,
    zone = r.labels.zone?.[id]
  if (e.episode?.type === 'naval') return (zone && r.labels.regions?.[zone]) || `Морская зона №${id}`
  return r.city(id)
}
export function navalLosses(v: number[]) {
  return `${v[0]} : ${v[1]}` + (v[2] ? ` · ещё ${v[2]}` : '')
}
export function forces(v: number[]) {
  return v.map((n) => n || '—').join(' : ')
}
export function starts(ep: Episode) {
  if (ep.type === 'pocket') return `${fmt(ep.samples[0].count)} див. · ${fmt(ep.samples[0].people)} чел.`
  return ep.samples.length ? `${forces(ep.samples[0].count)} кораблей` : 'Только журнал потерь'
}
export function outcome(ep: Episode) {
  if (ep.type === 'naval') return `Потоплено ${navalLosses(ep.lost)}`
  const parts = []
  if (ep.lost) parts.push(`≈${ep.lost} уничтожено`)
  if (ep.out) parts.push(`${ep.out} вышло`)
  if (ep.unknown) parts.push(`${ep.unknown} неясно`)
  return parts.join(' · ') || 'Потерь не выявлено'
}
export function lastFrame(e: Occurrence) {
  return e.episode?.end ?? e.episode?.samples.at(-1)?.frame ?? e.frame
}
export function episodeKey(e: Occurrence) {
  const ep = e.episode
  if (!ep) return ''
  // Battle IDs get reused across sea zones and runs, sometimes on the same day.
  return ep.type === 'naval' ? `sea-${ep.number}-${e.province}-${e.frame}` : `ring-${e.frame}-${e.province}`
}
export function site(e: Occurrence, frame: number) {
  return e.episode?.samples.findLast((s) => s.frame <= frame)?.province ?? e.province!
}
export function present(e: Occurrence, frame: number) {
  return frame >= e.frame && frame <= lastFrame(e)
}
// Use the replay clock for every animation, including rewinds and frame jumps.
// Only resolved episodes have an afterimage, and never on the next branch.
export function stage(r: Replay, m: Moment, e: Occurrence, linger = eventHold * eventHours) {
  const ep = e.episode
  if (!ep || !e.province || m.left.i + 1 < e.frame || r.meta.frames[e.frame - 1].run !== m.left.stamp.run)
    return
  const now = m.clock,
    start = r.clock[e.frame - 1],
    end = ep.end ? r.clock[ep.end - 1] : Infinity
  const age = now - start,
    closing = now - end
  if (closing >= linger || (!ep.end && m.left.i + 1 > lastFrame(e))) return
  const i = Math.max(
    0,
    ep.samples.findLastIndex((s) => s.frame <= m.left.i + 1),
  )
  const a = ep.samples[i],
    b = ep.samples[i + 1]
  const province = a?.province || e.province
  const finished = closing >= 0
  const ease = (x: number) => {
    const t = clamp(x, 0, 1)
    return t * t * (3 - 2 * t)
  }
  const intro = ease((finished ? closing : age) / 12)
  const opacity = 1 - ease((closing - 32) / 28)
  const t = b ? clamp((now - r.clock[a.frame - 1]) / (r.clock[b.frame - 1] - r.clock[a.frame - 1]), 0, 1) : 0
  const timing = {
    province,
    next: b?.province ?? province,
    t,
    finished,
    opacity,
    intro,
    age,
    closing,
  }
  const values: { sign: Sign; value: string }[] = []
  if (ep.type === 'pocket') {
    const sample = ep.samples[i]
    const parties = [e.members?.length ? e.members : [e.a]]
    const title = finished ? results[ep.reason] : sample.ring ? 'В окружении' : 'Отрезаны по суше'
    const sign: Sign = finished ? 'division' : sample.ring ? 'ring' : 'isolated'
    if (finished) {
      if (ep.lost) values.push({ sign: 'lost', value: '≈' + fmt(ep.lost) })
      if (ep.out) values.push({ sign: 'escaped', value: fmt(ep.out) })
      if (ep.unknown) values.push({ sign: 'unknown', value: fmt(ep.unknown) })
      if (!values.length) values.push({ sign: 'lost', value: '0' })
    } else
      values.push(
        { sign: 'division', value: fmt(sample.count) },
        { sign: 'soldier', value: fmt(sample.people) },
      )
    const detail = finished
      ? outcome(ep) + ` · всего ${fmt(ep.roster.length)} див.`
      : `${fmt(sample.count)} див. · ${fmt(sample.people)} чел.`
    return { ...timing, parties, sign, title, detail, values }
  }
  const sample = ep.samples[i],
    losses = finished || !sample ? ep.lost : sample.lost
  if (!finished && sample) values.push({ sign: 'ship', value: forces(sample.count) })
  if (finished || !sample || losses.some(Boolean))
    values.push({
      sign: 'sunk',
      value: `${losses[0]} : ${losses[1]}` + (losses[2] ? ` +${losses[2]}` : ''),
    })
  const title = finished ? 'Итог морского боя' : 'Морской бой'
  const detail = finished
    ? outcome(ep)
    : !sample
      ? 'Данные журнала потерь'
      : `${forces(sample.count)} кораблей` + (losses.some(Boolean) ? ` · потери ${navalLosses(losses)}` : '')
  const parties = [e.a, e.b].map((leader, j) => (ep.parties[j]?.length ? ep.parties[j] : [leader]))
  return { ...timing, parties, sign: 'battle' as const, title, detail, values }
}

// Keep the map caption short. The roster, full breakdown and original
// observations remain available in the hover hint and chronicle.
export function eventCaption(ep: Episode, frame: number) {
  const done = ep.end !== null && frame >= ep.end
  if (ep.type === 'naval') {
    const s = ep.samples[0]
    if (done) return ep.lost.some(Boolean) ? `Потоплено ${navalLosses(ep.lost)}` : 'Без потоплений'
    return s ? `Морской бой · ${forces(s.count)}` : 'Морской бой'
  }
  if (done) {
    if (ep.reason === 'destroyed')
      return ep.samples.some((s) => s.ring) ? 'Котёл ликвидирован' : 'Группа уничтожена'
    if (ep.reason === 'escaped') return `Вышло ${fmt(ep.out)} див.`
    if (!ep.samples.some((s) => s.ring) && ep.reason === 'relieved') return 'Сухопутная связь восстановлена'
    return results[ep.reason] ?? 'Исход не установлен'
  }
  // Announce the observed initial strength once. The live count belongs to
  // the tooltip, so reinforcements cannot rewrite a headline mid-fade.
  const sample = ep.samples[0]
  const n = sample.people ? fmt(sample.people) : `${fmt(sample.count)} див.`
  return sample.ring ? `${n} в окружении` : `Отрезаны по суше · ${n}`
}
