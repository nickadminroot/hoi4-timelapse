import { clamp, fmt, dateLabel, type Dict, type Moment, type Occurrence, type Replay } from '../src/data'
import { episodeKey, lastFrame, navalLosses, forces, results } from '../src/episodes'

export type Feature = { key: string; sides?: string[]; offset?: [number, number]; hold?: number }
export type Cut = { from: number; to: number; seconds: number; events?: Feature[] }
export function incidents(r: Replay, cut: Cut, clockAt: (t: number) => number) {
  function second(n: number) {
    // Invert the scene's pacing curve once, so even a battle shorter than
    // one film frame gets a readable result without stretching the game clock.
    let a = 0,
      b = 1
    for (let i = 0; i < 30; i++) {
      const t = (a + b) / 2
      if (clockAt(t) < r.clock[n - 1]) a = t
      else b = t
    }
    return cut.seconds * a
  }
  return (cut.events ?? []).map((spec) => {
    const items = r.meta.events.filter(
      (e) =>
        episodeKey(e) === spec.key &&
        e.episode &&
        e.frame <= cut.to &&
        lastFrame(e) >= cut.from &&
        r.meta.frames[e.frame - 1].run === r.meta.frames[cut.from - 1].run,
    )
    if (items.length !== 1 || !items[0].province) throw Error('Check event and shot range: ' + spec.key)
    const e = items[0],
      ep = e.episode!,
      start = second(e.frame),
      end = second(lastFrame(e))
    return { spec, e, start, until: end + (ep.end ? (spec.hold ?? 4.2) : 0) }
  })
}
export function incidentText(r: Replay, m: Moment, e: Occurrence, spec: Feature, names: Dict<string>) {
  const ep = e.episode!,
    frame = m.left.i + 1
  const party = (tags: string[]) => tags.map((k) => names[k] || r.name(k, m.left)).join(' и ')
  const done = ep.end !== null && frame >= ep.end
  const date = done ? dateLabel(r.meta.frames[ep.end! - 1].date, 'mini') : ''
  const index = ep.samples.findLastIndex((v) => v.frame <= frame)
  if (ep.type === 'naval') {
    const s = ep.samples[index],
      sunk = done ? ep.lost : s?.lost,
      tags = spec.sides || ep.parties.map(party)
    // The roster is cumulative and includes ships withdrawn or sunk.
    const ships = s ? `Корабли  ${forces(s.count)}` : 'Из журнала потерь'
    const result = sunk?.some(Boolean)
      ? `Потоплено  ${navalLosses(sunk)}`
      : done
        ? 'Без потоплений'
        : 'Идёт морской бой'
    return {
      id: e.province!,
      next: e.province!,
      mix: 0,
      lines: [tags.join('  /  '), ships, done ? `${date}  ·  ${result}` : result],
      sign: 'battle' as const,
    }
  }
  const s = ep.samples[Math.max(0, index)],
    next = ep.samples[index + 1]
  const tags = spec.sides?.[0] || party(e.members?.length ? e.members : [e.a])
  const title = done
    ? ep.samples.some((v) => v.ring)
      ? results[ep.reason]
      : 'Итог'
    : s.ring
      ? 'В котле'
      : 'Отрезаны по суше'
  const outcome = [
    ep.lost ? `≈${fmt(ep.lost)} потеряно` : '',
    ep.out ? `${fmt(ep.out)} вышло` : '',
    ep.unknown ? `${fmt(ep.unknown)} неясно` : '',
  ].filter(Boolean)
  const count = done
    ? `${date}  ·  Всего ${fmt(ep.roster.length)} див.`
    : `${fmt(s.count)} див.  ·  ${fmt(s.people)} чел.`
  return {
    id: s.province,
    next: next?.province ?? s.province,
    mix: next
      ? clamp((m.clock - r.clock[s.frame - 1]) / (r.clock[next.frame - 1] - r.clock[s.frame - 1]), 0, 1)
      : 0,
    sign: s.ring ? ('ring' as const) : ('isolated' as const),
    lines: [
      tags + '  ·  ' + title.toLowerCase(),
      count,
      done ? outcome.join('  ·  ') : s.lost ? `Потеряно ≈${fmt(s.lost)} див.` : '',
    ],
  }
}
