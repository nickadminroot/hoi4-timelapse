import { clamp, fmt, type Moment, type Occurrence, type Replay } from '../src/data'
import { language, msg } from '../src/i18n'
import { eventClock, episodeKey, lastFrame, stage, type Pocket } from '../src/episodes'
import { episodeBadge, type Badge } from '../src/eventBadge'
import { signs, type Sign } from '../src/symbols'
import type { Box, Point, Placement, Size } from '../src/eventPulse'

type Marker = { frame: number; hours?: number; province: number; tag: string; icon: Sign; text: string }
export type Feature = {
  key: string
  sides?: string[]
  offset?: [number, number]
  hold?: number
  resultLeadHours?: number
  marker?: Marker
}
export type Cut = { from: number; to: number; seconds: number; events?: Feature[] }
export function shotTime(r: Replay, cut: Cut, clockAt: (t: number) => number, n: number, hours = 0) {
  if (
    hours !== 0 &&
    (!Number.isSafeInteger(hours) ||
      hours < 0 ||
      n >= cut.to ||
      !(hours < r.meta.frames[n].hours - r.meta.frames[n - 1].hours) ||
      r.meta.frames[n].run !== r.meta.frames[n - 1].run)
  )
    throw Error('Time outside save interval: ' + n)
  const target = r.clock[n - 1] + hours
  // Invert the scene's pacing curve once, so even a battle shorter than
  // one film frame gets a readable result without stretching the game clock.
  let a = 0,
    b = 1
  for (let i = 0; i < 30; i++) {
    const t = (a + b) / 2
    if (clockAt(t) < target) a = t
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
        spec.resultLeadHours != null ||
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
      const start = shotTime(r, cut, clockAt, frame, spec.marker.hours),
        until = Math.min(cut.seconds, start + (spec.hold ?? 4))
      if (until <= start) throw Error('No screen time for marker: ' + spec.key)
      const badge: Badge = { icon, title: '', rows: [[{ flags: [tag] }, text]], small: [{ flags: [tag] }] }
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
        (e.episode || e.raid) &&
        e.frame <= cut.to &&
        lastFrame(e) >= cut.from &&
        r.meta.frames[e.frame - 1].run === r.meta.frames[cut.from - 1].run,
    )
    if (items.length !== 1 || !items[0].province) throw Error('Check event and save range: ' + spec.key)
    const e = items[0],
      ep = e.episode!,
      last = lastFrame(e),
      lead = spec.resultLeadHours ?? 0
    if (
      lead !== 0 &&
      (!ep?.end ||
        last <= cut.from ||
        last > cut.to ||
        !Number.isSafeInteger(lead) ||
        lead < 0 ||
        !(lead < r.meta.frames[last - 1].hours - r.meta.frames[last - 2].hours))
    )
      throw Error('Invalid result time: ' + spec.key)
    // A journal entry can coincide with the preceding save. Explicit
    // direction overrides the automatic cue, including a zero lead.
    const target =
      spec.resultLeadHours == null && last > cut.from && last === e.frame
        ? eventClock(r, e)
        : r.clock[last - 1] - lead
    const end =
      target < r.clock[last - 1]
        ? shotTime(r, cut, clockAt, last - 1, target - r.clock[last - 2])
        : second(last),
      start = e.frame === last ? end : second(e.frame)
    // Keep results readable even for encounters known only from the ship log.
    const until = e.raid
      ? start + (spec.hold ?? 3.6)
      : ep.end
        ? end + (spec.hold ?? Math.max(2.4, 2.75 - (end - start)))
        : lastFrame(e) >= cut.to
          ? cut.seconds
          : end
    return { spec, e, frame: e.frame, start, end, until, placement: undefined as Placement | undefined }
  })
}
export type PocketArmor = {
  samples: Record<number, number>
  lost?: number
  lostAt?: number[]
  out?: number
  unknown?: number
}
const tankCount = (n = 0) => (n > 0 ? ` (${fmt(n)} ${language === 'ru' ? 'танк.' : 'arm.'})` : '')

// Unresolved pockets may still contain divisions when the recording ends.
// Use the same cut-off for the on-map tally and its visibility audit.
export function observedLosses(ep: Pocket, frame: number) {
  return ep.roster.flatMap((u) =>
    u.status === 'lost' && u.until != null && u.until <= frame ? [u.until] : [],
  )
}

export function incidentBadge(r: Replay, m: Moment, e: Occurrence, spec: Feature, armor?: PocketArmor) {
  // Film seconds, including a custom hold, decide how long to keep a result.
  const v = stage(r, m, e, Infinity)
  if (!v) return
  if (e.raid) return { id: v.province, badge: episodeBadge(e, v) }
  const ep = e.episode!
  if (ep.type === 'pocket' && v.finished) {
    // A simultaneous discovery and result can be reconstructed from the last
    // route being cut. No frame actually shows a closed ring in that case.
    if (ep.end === e.frame && !ep.samples.some((s) => s.count))
      v.title = language === 'ru' ? 'Вероятное отсечение' : 'Likely cut off'
    // At the result, the flag next to the loss count belongs to the troops
    // that disappeared. Other allies may all have escaped from this pocket.
    const lost = ep.roster.filter((unit) => unit.status === 'lost')
    if (lost.length && lost.length === ep.lost) v.parties = [[...new Set(lost.map((unit) => unit.tag))]]
  }
  if (ep.type === 'pocket' && armor) {
    if (v.finished) {
      for (const row of v.values) {
        if (row.sign === 'lost') row.value += tankCount(armor.lost)
        if (row.sign === 'escaped') row.value += tankCount(armor.out)
        if (row.sign === 'unknown') row.value += tankCount(armor.unknown)
      }
    } else {
      const sample = ep.samples.findLast((s) => s.frame <= m.left.i + 1)
      if (sample) v.values[0].value += tankCount(armor.samples[sample.frame])
    }
  }
  const badge = episodeBadge(e, v, '', spec.sides)
  // On a mixed breakout the escaping force is in the heading, not a row.
  if (armor && ep.type === 'pocket' && v.finished && ep.reason === 'escaped' && ep.lost && ep.out) {
    const total = (armor.lost ?? 0) + (armor.out ?? 0) + (armor.unknown ?? 0)
    badge.title = msg.escapedDivisions(
      fmt(ep.out) + tankCount(armor.out),
      fmt(ep.roster.length) + tankCount(total),
    )
  }
  // The recording can end before relief or destruction. Keep the active
  // force visible and report only actual losses up to the current save.
  if (ep.type === 'pocket' && !ep.end) {
    const lost = observedLosses(ep, m.left.i + 1)
    if (lost.length) {
      const tanks = tankCount(armor?.lostAt?.filter((at) => at <= m.left.i + 1).length)
      badge.rows.push([{ icon: 'lost' }, msg.divisionOutcome(msg.losses, '≈' + fmt(lost.length) + tanks)])
    }
  }
  if ('ships' in v && v.ships) badge.title = ''
  return { id: v.province, badge }
}

// Keep imported metadata untouched. A supplement may reclassify an existing
// pocket or add one below the importer's display threshold, never a sea battle.
export function withPockets(events: Occurrence[], additions: Occurrence[]) {
  const keys = new Set<string>()
  for (const e of additions) {
    const key = episodeKey(e)
    if (!e.province || e.episode?.type !== 'pocket' || !e.episode.samples.length || keys.has(key))
      throw Error('Invalid pocket supplement: ' + key)
    keys.add(key)
  }
  return [...events.filter((e) => !keys.has(episodeKey(e))), ...additions]
}

// At a busy front, all ten positions adjacent to a pin can be occupied.
// Search the edges of the obstacles instead of dropping the result or
// moving it in time. Coordinates are in logical movie pixels.
export function freeCaption(point: Point, size: Size, bounds: Size, marks: Box[], fits: (b: Box) => boolean) {
  const xs = [point.x],
    ys = [point.y]
  for (const mark of marks) {
    for (const d of [-1, 1]) {
      xs.push(mark.x + d * ((mark.w + size.w) / 2 + 7))
      ys.push(mark.y + d * ((mark.h + size.h) / 2 + 7))
    }
  }
  let nearest: Box | undefined,
    cost = Infinity
  for (const x of xs)
    for (const y of ys) {
      const box = {
        ...size,
        x: clamp(x, size.w / 2 + 6, bounds.w - size.w / 2 - 6),
        y: clamp(y, size.h / 2 + 6, bounds.h - size.h / 2 - 6),
      }
      const distance = Math.hypot(box.x - point.x, box.y - point.y)
      if (distance < cost && fits(box)) {
        nearest = box
        cost = distance
      }
    }
  return nearest
}
