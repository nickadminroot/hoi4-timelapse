import { msg } from './i18n'
import type { Sign } from './symbols'
import { eventHold, eventHours } from './eventPulse'
import { addHours, clamp, fmt, type Occurrence, type Replay, type Moment } from './data'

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
type LostDivision = Pocket['roster'][number] & { tank: boolean | null; province: number; people: number }
export type Overrun = Omit<Pocket, 'type' | 'roster'> & {
  type: 'overrun'
  hours: number
  roster: LostDivision[]
  nearby: (LostDivision & { hours: number })[]
  inPocket: number
}
export type Episode = Pocket | Naval | Overrun

// HOI4 has no leap days. A report can predate its save by several weeks.
export function battleDate(hours: number) {
  const year = 365 * 24
  return addHours(`${Math.floor(hours / year) - 5000}-01-01 00:00`, hours % year)
}
export function overrunTotals(ep: Overrun, nearby = ep.nearby) {
  const tanks = ep.roster.filter((u) => u.tank).length
  const total = ep.lost + nearby.length
  const armor = tanks + nearby.filter((u) => u.tank).length
  const direct = msg.overrunLoss(ep.lost, tanks)
  const area = nearby.length ? `${msg.overrunArea} ≈ ${msg.overrunLoss(total, armor)}` : ''
  return { direct, area, total, armor, tanks }
}
export const results: Record<string, string> = {
  overrun: msg.overrun,
  relieved: msg.encirclementBroken,
  escaped: msg.breakout,
  destroyed: msg.pocketEliminated,
  joined: msg.pocketsMerged,
  uncertain: msg.outcomeUnknown,
  ongoing: msg.untilRecordingEnds,
  ended: msg.battleEnded,
}
export function location(r: Replay, e: Occurrence) {
  const id = e.province!,
    zone = r.labels.zone?.[id]
  if (e.episode?.type === 'naval') return (zone && r.labels.regions?.[zone]) || msg.seaZone(id)
  return r.city(id)
}
export function navalLosses(v: number[]) {
  return `${v[0]} : ${v[1]}` + (v[2] ? msg.moreCount(v[2]) : '')
}
export function forces(v: number[]) {
  return v.map((n) => n || '—').join(' : ')
}
export function starts(ep: Episode) {
  if (ep.type === 'overrun') return overrunTotals(ep).direct
  if (ep.type === 'pocket') return msg.divisionsAndTroops(fmt(ep.samples[0].count), fmt(ep.samples[0].people))
  return ep.samples.length ? msg.shipCount(forces(ep.samples[0].count)) : msg.lossLogOnly
}
export function outcome(ep: Episode) {
  if (ep.type === 'overrun') {
    const { direct, area } = overrunTotals(ep)
    return [direct, area].filter(Boolean).join(' · ')
  }
  if (ep.type === 'naval') return msg.sunkCount(navalLosses(ep.lost))
  const parts = []
  if (ep.lost) parts.push(msg.estimatedDestroyed(ep.lost))
  if (ep.out) parts.push(msg.escapedCount(ep.out))
  if (ep.unknown) parts.push(msg.unknownCount(ep.unknown))
  return parts.join(' · ') || msg.noLossesDetected
}
export function lastFrame(e: Occurrence) {
  return e.episode?.end ?? e.episode?.samples.at(-1)?.frame ?? e.frame
}
export function episodeKey(e: Occurrence) {
  const ep = e.episode
  if (!ep) return ''
  if (ep.type === 'overrun') return `overrun-${e.frame}-${e.province}-${ep.hours}-${e.members?.join('-')}`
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
  // Samples track the province with the most troops. The map pin
  // marks the original incident, including during the result hold.
  const province = e.province
  const finished = closing >= 0
  const ease = (x: number) => {
    const t = clamp(x, 0, 1)
    return t * t * (3 - 2 * t)
  }
  const intro = ease(age / 12)
  const opacity = 1 - ease((closing - 32) / 28)
  const timing = { province, finished, opacity, intro, age, closing }
  const values: { sign: Sign; value: string }[] = []
  if (ep.type === 'overrun') {
    const { tanks } = overrunTotals(ep)
    values.push({ sign: 'lost', value: fmt(ep.lost) })
    if (tanks) values.push({ sign: 'tank', value: fmt(tanks) })
    return {
      ...timing,
      parties: [e.members?.length ? e.members : [e.a]],
      sign: 'overrun' as const,
      title: msg.overrun,
      detail: outcome(ep),
      values,
    }
  }
  if (ep.type === 'pocket') {
    const sample = ep.samples[i]
    // The roster includes later reinforcements. Show the flags of the
    // current group until the result, which covers the full episode.
    const frame = m.left.i + 1
    const present = new Set(
      ep.roster.filter((u) => u.first <= frame && (u.until == null || u.until > frame)).map((u) => u.tag),
    )
    const members = e.members?.length ? e.members : [e.a]
    // Preserve flag order when one contingent leaves the group.
    const tags = new Set([...members, ...present])
    const parties = [finished || !present.size ? members : [...tags].filter((tag) => present.has(tag))]
    const ring = finished ? ep.samples.some((s) => s.ring) : sample.ring
    let title = ring ? msg.episodesEncircled : msg.cutOffByLand
    if (finished) {
      title = results[ep.reason] ?? results.uncertain
      if (!ring && ep.reason === 'destroyed') title = msg.groupDestroyed
      if (!ring && ep.reason === 'relieved') title = msg.landConnectionRestored
      if (!ring && ep.reason === 'escaped') title = msg.groupRejoinedFriendlyForces
    }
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
      ? outcome(ep) + msg.totalDivisions(fmt(ep.roster.length))
      : msg.divisionsAndTroops(fmt(sample.count), fmt(sample.people))
    return { ...timing, parties, sign, title, detail, values }
  }
  const sample = ep.samples[i]
  // A battle may be known only from individual ship-loss reports, which
  // need not arrive together. Never show a later report on an earlier date.
  const losses = finished ? ep.lost : (sample?.lost ?? [0, 0, 0])
  if (!finished && !sample) for (const ship of ep.sunk) if (ship.frame <= m.left.i + 1) losses[ship.side]++
  if (!finished && sample) values.push({ sign: 'ship', value: forces(sample.count) })
  if (finished || !sample || losses.some(Boolean))
    values.push({
      sign: 'sunk',
      value: `${losses[0]} : ${losses[1]}` + (losses[2] ? ` +${losses[2]}` : ''),
    })
  const detail = finished
    ? outcome(ep)
    : !sample
      ? msg.recordedSinkings(navalLosses(losses))
      : msg.shipCount(forces(sample.count)) + (losses.some(Boolean) ? msg.lossCount(navalLosses(losses)) : '')
  const parties = [e.a, e.b].map((leader, j) => (ep.parties[j]?.length ? ep.parties[j] : [leader]))
  return {
    ...timing,
    parties,
    sign: 'battle' as const,
    title: msg.navalBattle,
    detail,
    values,
    losses,
    ships: sample?.count,
  }
}

export type Stage = NonNullable<ReturnType<typeof stage>>
