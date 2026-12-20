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
  return ep.type === 'naval' ? `sea-${ep.number}` : `ring-${e.frame}-${e.province}`
}
export function site(e: Occurrence, frame: number) {
  return e.episode?.samples.findLast((s) => s.frame <= frame)?.province ?? e.province!
}
export function present(e: Occurrence, frame: number) {
  return frame >= e.frame && frame <= lastFrame(e)
}
// Use the replay clock for every animation, including rewinds and frame jumps.
// Only resolved episodes have an afterimage, and never on the next branch.
export function stage(r: Replay, m: Moment, e: Occurrence) {
  const ep = e.episode
  if (!ep || !e.province || m.left.i + 1 < e.frame || r.meta.frames[e.frame - 1].run !== m.left.stamp.run)
    return
  const now = m.clock,
    start = r.clock[e.frame - 1],
    end = ep.end ? r.clock[ep.end - 1] : Infinity
  const age = now - start,
    closing = now - end
  if (closing >= 60 || (!ep.end && m.left.i + 1 > lastFrame(e))) return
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
  let title: string, detail: string
  if (ep.type === 'pocket') {
    const s = ep.samples[i],
      party = e.members?.slice(0, 2).join(' + ')
    title =
      (party ? party + ' · ' : '') +
      (finished ? results[ep.reason] : s.ring ? 'В окружении' : 'Отрезаны по суше')
    detail = finished
      ? ep.lost === ep.roster.length
        ? `Уничтожено ≈${ep.lost} из ${ep.roster.length} див.`
        : outcome(ep)
      : `${s.count} див. · ${fmt(s.people)} чел.`
  } else {
    const s = ep.samples[i]
    title = `${e.a}  ×  ${e.b} · ${finished ? 'Итог боя' : 'Морской бой'}`
    detail = finished
      ? outcome(ep)
      : !s
        ? 'Данные журнала потерь'
        : `${forces(s.count)} кораблей` + (s.lost.some(Boolean) ? ` · потери ${navalLosses(s.lost)}` : '')
  }
  return { province, next: b?.province ?? province, t: b ? m.t : 0, finished, opacity, intro, title, detail }
}
