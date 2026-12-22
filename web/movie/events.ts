import { clamp, fmt, dateLabel, type Dict, type Moment, type Occurrence, type Replay } from '../src/data'
import { episodeKey, eventCaption, forces, lastFrame, navalLosses } from '../src/episodes'
import type { Placement } from '../src/eventPulse'

export type Feature = { key: string; sides?: string[]; offset?: [number, number]; hold?: number }
export type Cut = { from: number; to: number; seconds: number; events?: Feature[] }
export function shotTime(r: Replay, cut: Cut, clockAt: (t: number) => number, n: number) {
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
export function incidents(r: Replay, cut: Cut, clockAt: (t: number) => number) {
  const second = (n: number) => shotTime(r, cut, clockAt, n)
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
    // A log-only encounter has no opening phase. Allow the delayed type to
    // remain readable for two seconds even when start and end coincide.
    const until = ep.end ? end + (spec.hold ?? Math.max(2.4, 2.75 - (end - start))) : end
    return { spec, e, start, end, until, placement: undefined as Placement | undefined }
  })
}
export function incidentText(r: Replay, m: Moment, e: Occurrence, spec: Feature, names: Dict<string>) {
  const ep = e.episode!,
    frame = m.left.i + 1
  const party = (tags: string[]) => tags.map((k) => names[k] || r.name(k, m.left)).join(' и ')
  const done = ep.end !== null && frame >= ep.end
  const date = done ? dateLabel(r.meta.frames[ep.end! - 1].date, 'mini') : ''
  const index = ep.samples.findLastIndex((v) => v.frame <= frame)
  const caption = eventCaption(ep, frame)
  if (ep.type === 'naval') {
    const s = ep.samples[done ? index : 0],
      tags = spec.sides || ep.parties.map(party)
    // A brief opening caption uses the initial observation. Only the
    // result may include the final roster and confirmed loss totals.
    const result = done
      ? `${date} · ${caption}`
      : s?.lost.some(Boolean)
        ? `Потоплено ${navalLosses(s.lost)}`
        : ''
    return {
      id: e.province!,
      next: e.province!,
      mix: 0,
      lines: [tags.join(' / ') + (result && s ? ` · ${forces(s.count)}` : ''), result ? '' : caption, result],
    }
  }
  const s = ep.samples[Math.max(0, index)],
    next = ep.samples[index + 1]
  const tags = spec.sides?.[0] || party(e.members?.length ? e.members : [e.a])
  const detail = [
    date,
    ep.lost ? `Потеряно ≈${fmt(ep.lost)} див.` : '',
    ep.out && ep.reason !== 'escaped' ? `Вышло ${fmt(ep.out)} див.` : '',
    ep.unknown ? `${fmt(ep.unknown)} неясно` : '',
  ].filter(Boolean)
  return {
    id: s.province,
    next: next?.province ?? s.province,
    mix: next
      ? clamp((m.clock - r.clock[s.frame - 1]) / (r.clock[next.frame - 1] - r.clock[s.frame - 1]), 0, 1)
      : 0,
    lines: [`${tags} · ${caption}`, done ? detail.join(' · ') : ''],
  }
}
