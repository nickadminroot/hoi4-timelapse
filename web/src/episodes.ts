import { raidLabel, raidPlace, raidOutcome, raidIcon } from './raids'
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
type LostDivision = Pocket['roster'][number] & {
  tank: boolean | null
  province: number
  people: number
}
export type JournalLoss = Omit<Pocket, 'type' | 'roster'> &
  ({ type: 'overrun' } | { type: 'loss' }) & {
    battles?: {
      hours: number
      frame: number
      province: number
      people: number
      opposing: number
      tags: string[]
      enemy: string[]
      attacker: boolean
      stockMatch: number
      before: number
      group: number
      ids: number[]
    }[]
    hours: number
    roster: LostDivision[]
    nearby: (LostDivision & { hours: number })[]
    inPocket: number
  }
export type Episode = Pocket | Naval | JournalLoss

// HOI4 has no leap days. A report can predate its save by several weeks.
export function battleDate(hours: number) {
  const year = 365 * 24
  return addHours(`${Math.floor(hours / year) - 5000}-01-01 00:00`, hours % year)
}
export function overrunTotals(ep: JournalLoss, nearby = ep.nearby) {
  const tanks = ep.roster.filter((u) => u.tank).length
  const total = ep.lost + nearby.length
  const armor = tanks + nearby.filter((u) => u.tank).length
  const direct = (ep.type === 'loss' ? '≈ ' : '') + msg.overrunLoss(ep.lost, tanks)
  const area = nearby.length ? `${msg.overrunArea} ≈ ${msg.overrunLoss(total, armor)}` : ''
  return { direct, area, total, armor, tanks }
}
export const results: Record<string, string> = {
  overrun: msg.overrun,
  loss: msg.battleLoss,
  relieved: msg.encirclementBroken,
  escaped: msg.breakout,
  destroyed: msg.pocketEliminated,
  joined: msg.pocketsMerged,
  uncertain: msg.outcomeUnknown,
  ongoing: msg.untilRecordingEnds,
  ended: msg.battleEnded,
}
export function location(r: Replay, e: Occurrence) {
  if (e.raid) return raidPlace(r, e)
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
  if (ep.type === 'overrun' || ep.type === 'loss') return overrunTotals(ep).direct
  if (ep.type === 'pocket') return msg.divisionsAndTroops(fmt(ep.samples[0].count), fmt(ep.samples[0].people))
  return ep.samples.length ? msg.shipCount(forces(ep.samples[0].count)) : msg.lossLogOnly
}
export function outcome(ep: Episode) {
  if (ep.type === 'overrun' || ep.type === 'loss') {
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
  if (e.raid) return `raid-${e.a}-${e.raid.id}-${e.frame}`
  if (!ep) return ''
  if (ep.type === 'overrun' || ep.type === 'loss')
    return `${ep.type}-${e.frame}-${e.province}-${ep.hours}-${e.members?.join('-')}${ep.type === 'loss' ? '-' + ep.roster[0].id : ''}`
  // Battle IDs get reused across sea zones and runs, sometimes on the same day.
  return ep.type === 'naval' ? `sea-${ep.number}-${e.province}-${e.frame}` : `ring-${e.frame}-${e.province}`
}
export function site(e: Occurrence, frame: number) {
  return e.episode?.samples.findLast((s) => s.frame <= frame)?.province ?? e.province!
}
export function present(e: Occurrence, frame: number) {
  return frame >= e.frame && frame <= lastFrame(e)
}
// A land report dates the end of the combat, often well before the next
// save. Keep the save index for links, and never backdate into another run.
export function eventClock(r: Replay, e: Occurrence) {
  const i = e.frame - 1,
    ep = e.episode
  const hours = e.raid?.hours ?? (ep?.type === 'overrun' || ep?.type === 'loss' ? ep.hours : undefined)
  if (i > 0 && hours != null) {
    const left = r.meta.frames[i - 1],
      right = r.meta.frames[i]
    if (left.run === right.run && left.hours <= hours && hours < right.hours)
      return r.clock[i - 1] + hours - left.hours
  }
  return r.clock[i]
}
// Use the replay clock for every animation, including rewinds and frame jumps.
// Only resolved episodes have an afterimage, and never on the next branch.
export function stage(
  r: Replay,
  m: Moment,
  e: Occurrence,
  linger = eventHold * eventHours,
  selected = false,
) {
  const ep = e.episode
  if ((!ep && !e.raid) || !e.province || r.meta.frames[e.frame - 1].run !== m.left.stamp.run) return
  const now = m.clock,
    start = eventClock(r, e),
    end = !ep || ep.end === e.frame ? start : ep.end ? r.clock[ep.end - 1] : Infinity
  if (now < start) return
  // Opening a card at its original save should still locate an old report.
  const pinned = selected && now === r.clock[e.frame - 1] && start < now
  const age = now - start,
    closing = pinned ? 0 : now - end
  if (closing >= linger || (ep && !ep.end && m.left.i + 1 > lastFrame(e))) return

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
  if (e.raid) {
    const sign = raidIcon(e.raid.raidType),
      detail = raidOutcome(e.raid.result)
    const title = [raidLabel(r, e.raid, true), raidPlace(r, e)].filter(Boolean).join(' · ')
    values.push({ sign, value: detail })
    return { ...timing, parties: [e.a, e.b].filter(Boolean).map((tag) => [tag]), sign, title, detail, values }
  }
  if (!ep) return
  const i = Math.max(
    0,
    ep.samples.findLastIndex((s) => s.frame <= m.left.i + 1),
  )
  if (ep.type === 'overrun' || ep.type === 'loss') {
    const { tanks } = overrunTotals(ep)
    values.push({
      sign: 'lost',
      value: (ep.type === 'loss' ? '≈' : '') + fmt(ep.lost),
    })
    if (tanks) values.push({ sign: 'tank', value: fmt(tanks) })
    return {
      ...timing,
      parties: [e.members?.length ? e.members : [e.a]],
      sign: ep.type === 'loss' ? ('lost' as const) : ('overrun' as const),
      title: results[ep.type],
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
