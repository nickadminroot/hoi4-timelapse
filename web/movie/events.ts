import { type Moment, type Occurrence, type Replay } from '../src/data'
import { episodeKey, lastFrame, stage } from '../src/episodes'
import { episodeBadge, type Badge } from '../src/eventBadge'
import { signs, type Sign } from '../src/symbols'
import type { Placement } from '../src/eventPulse'

type Marker = {
  frame: number
  province: number
  tag: string
  icon: Sign
  text: string
}
export type Feature = {
  key: string
  sides?: string[]
  offset?: [number, number]
  hold?: number
  marker?: Marker
}
export type Cut = {
  from: number
  to: number
  seconds: number
  events?: Feature[]
}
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
  return a === 0 ? 0 : cut.seconds * b
}
export function incidents(r: Replay, cut: Cut, clockAt: (t: number) => number) {
  const second = (n: number) => shotTime(r, cut, clockAt, n)
  return (cut.events ?? []).map((spec) => {
    if (spec.hold != null && !(Number.isFinite(spec.hold) && spec.hold >= 0))
      throw Error('Invalid event duration: ' + spec.key)
    if (spec.marker) {
      const { frame, province, tag, icon, text } = spec.marker
      if (
        !/^cue-.+/.test(spec.key) ||
        spec.sides ||
        !Number.isInteger(frame) ||
        frame < cut.from ||
        frame > cut.to ||
        !Number.isInteger(province) ||
        !r.prov[province] ||
        !r.meta.tags.includes(tag) ||
        !Object.hasOwn(signs, icon) ||
        typeof text !== 'string' ||
        !text.trim() ||
        /[\r\n]/.test(text) ||
        spec.hold === 0
      )
        throw Error('Check director marker: ' + spec.key)
      const start = second(frame),
        until = Math.min(cut.seconds, start + (spec.hold ?? 4))
      if (until <= start) throw Error('No screen time for marker: ' + spec.key)
      const badge: Badge = {
        icon,
        title: '',
        rows: [[{ flags: [tag] }, text]],
        small: [{ flags: [tag] }],
      }
      return {
        spec,
        frame,
        start,
        end: until,
        until,
        marker: { id: province, badge },
        placement: undefined as Placement | undefined,
      }
    }
    const items = r.meta.events.filter(
      (e) =>
        episodeKey(e) === spec.key &&
        e.episode &&
        e.frame <= cut.to &&
        lastFrame(e) >= cut.from &&
        r.meta.frames[e.frame - 1].run === r.meta.frames[cut.from - 1].run,
    )
    if (items.length !== 1 || !items[0].province) throw Error('Check event and save range: ' + spec.key)
    const e = items[0],
      ep = e.episode!,
      start = second(e.frame),
      end = second(lastFrame(e))
    // Keep results readable even for encounters known only from the ship log.
    const until = ep.end
      ? end + (spec.hold ?? Math.max(2.4, 2.75 - (end - start)))
      : lastFrame(e) >= cut.to
        ? cut.seconds
        : end
    return {
      spec,
      e,
      frame: e.frame,
      start,
      end,
      until,
      placement: undefined as Placement | undefined,
    }
  })
}
export function incidentBadge(r: Replay, m: Moment, e: Occurrence, spec: Feature) {
  // Film seconds, including a custom hold, decide how long to keep a result.
  const v = stage(r, m, e, Infinity)
  if (!v) return
  const badge = episodeBadge(e, v, '', spec.sides)
  if ('ships' in v && v.ships) badge.title = ''
  return {
    id: v.province,
    badge,
  }
}
