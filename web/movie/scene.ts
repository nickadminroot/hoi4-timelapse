import { episodeKey } from '../src/episodes'
import { clamp, lerp, type Dict, type Replay } from '../src/data'
import type { Roster } from './roster'
import type { Interval } from './reconstruction'
import type { Side } from './finaleData'
import type { ChartScale } from '../src/chartWindow'
import type { FrontSpec } from './fronts'
import { incidents, shotTime, type Cut, type Feature } from './events'

export type View = [x: number, y: number, scale: number]
export type City = [province: number, title?: string, dx?: number, dy?: number]
export type Inset = { slot?: InsetSlot; view: View; cities?: City[]; events?: Feature[] } & (
  | { from: number; to: number; fromHours?: number; toHours?: number; clip?: boolean }
  | { track: number; clip?: never }
  | { event: string; clip?: never }
)
export type Scene = Cut & {
  title: string
  chapters?: [second: number, title: string][]
  view: View
  legend: Dict<string>
  cities?: City[]
  industry?: boolean
  notes?: [fraction: number, name: string, text: string][]
  rosters?: Roster[]
  comments?: [frame: number, text: string, seconds?: number, offset?: number, heading?: string][]
  plot?: string[]
  plotArea?: string
  plotScale?: Partial<ChartScale>
  plotView?: View
  front?: FrontSpec
  insets?: Inset[]
  pace?: [number, number][]
  reconstruction?: Interval[]
}
export const productionCharts = {
  all: 'production',
  air: 'aircraftProduction',
  tanks: 'tankProduction',
  general: 'equipmentProduction',
} as const
export const comparisons = [...Object.values(productionCharts), 'navalProduction', 'casualties'] as const
export type AnnualMetric = (typeof comparisons)[number] | 'equipment' | 'aircraft' | 'navalLoss'
export type EconomyMetric = 'industry' | 'construction' | 'fuel' | 'resources'
export type FrontTheatre = {
  tracks: number[]
  regions?: number[]
  states?: number[]
  radius?: number
  from?: number
  to?: number
}
export type FrontChoice = [track: number | number[] | FrontTheatre, title: string]
export function frontSelection(choice: FrontChoice[0]): { tracks: number[]; theatre?: FrontTheatre } {
  if (typeof choice === 'number') return { tracks: [choice] }
  if (Array.isArray(choice)) return { tracks: choice }
  return { tracks: choice.tracks, theatre: choice }
}
export type NavalSides = [Side, Side] | [Side, Side, Side]
export type FinalePart = { title: string; seconds: number } & (
  | { side: Side }
  | ({
      side?: never
      category?: keyof typeof productionCharts
      navalSides?: NavalSides
      series?: string[]
    } & (
      | { compare: 'frontHistory'; fronts?: FrontChoice[] }
      | {
          compare?:
            | Exclude<AnnualMetric, 'aircraftProduction' | 'tankProduction' | 'equipmentProduction'>
            | 'camps'
            | 'lendLease'
            | 'trade'
            | 'fronts'
            | 'honours'
            | 'designs'
            | 'bombing'
            | 'naval'
            | EconomyMetric
          fronts?: [number, string][]
        }
    ))
)
export type PlayerPeriod = { from: number; to: number; players: string[] }
export type Plan = {
  quick?: boolean
  playerPeriods?: Dict<[number, number][]>
  pocketEvents?: import('../src/data').Occurrence[]
  playerCountries?: string[]
  botMinShare?: number
  playerMinShare?: number
  resolution?: '1080p' | '2160p'
  playerFronts?: Record<number, PlayerPeriod[]>
  finale?: FinalePart[]
  language?: import('../src/i18n').Language
  scene: Scene
  colors?: Dict<string>
  fps: number
}
export const W = 1920,
  H = 1080
// On the standard atlas the Irish coast starts at x=363 and Baku is at x=1849.
export const europe: View = [3014, 591, 1.565]
export const column = { x: 21, width: 308, top: 248, step: 91 }
export const insetHeight = 5 * column.step - 8
export const lowerInset = { height: 4 * column.step - 8, top: column.top + 5 * column.step }
// The theatre column leaves both halves of the charts visible. Short
// off-map encounters can still use either of the original chart slots.
export const insetSlots = {
  top: { x: column.x, y: column.top, width: column.width, height: insetHeight },
  bottom: { x: column.x, y: lowerInset.top, width: column.width, height: lowerInset.height },
  upperLeft: { x: 351, y: 18, width: 384, height: 556 },
  lowerRight: { x: 1540, y: 772, width: 362, height: 290 },
  lowerLeft: { x: 351, y: 588, width: 384, height: 474 },
} as const
export type InsetSlot = keyof typeof insetSlots
export const camera = ([x, y, scale]: View) => ({ x, y, scale })
export const smooth = (v: number) => {
  const t = clamp(v, 0, 1)
  return t * t * (3 - 2 * t)
}

export function pacing(clock: number[], scene: Cut & Pick<Scene, 'pace'>) {
  const { from, to, pace = [] } = scene
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || !(from < to && to <= clock.length))
    throw Error('Invalid save range')
  const points = [[0, from], ...pace, [1, to]]
  for (let i = 1; i < points.length; i++) {
    const [t, n] = points[i]
    if (!(Number.isFinite(t) && t > points[i - 1][0] && n >= points[i - 1][1] && Number.isInteger(n)))
      throw Error('Invalid pacing')
  }
  return (t: number) => {
    for (let i = 1; i < points.length; i++) {
      const [until, b] = points[i]
      if (t > until) continue
      const [first, a] = points[i - 1]
      return lerp(clock[a - 1], clock[b - 1], (t - first) / (until - first))
    }
    return clock[to - 1]
  }
}

export function schedule(repo: Replay, scene: Scene) {
  const clockAt = pacing(repo.clock, scene)
  const second = (n: number) => shotTime(repo, scene, clockAt, n)
  const features = (events?: Feature[]) => incidents(repo, { ...scene, events }, clockAt)
  // A director can move any raid to an inset or override the hold time.
  // Other resolved operations appear automatically on the main map.
  const directed = new Set([
    ...(scene.events ?? []).map((e) => e.key),
    ...(scene.insets ?? []).flatMap((s) => [
      ...('event' in s ? [s.event] : []),
      ...(s.events ?? []).map((e) => e.key),
    ]),
  ])
  const raids = (repo.meta?.events ?? []).flatMap((e) =>
    e.raid && e.province && e.frame >= scene.from && e.frame <= scene.to && !directed.has(episodeKey(e))
      ? [{ key: episodeKey(e) }]
      : [],
  )
  const events = features([...(scene.events ?? []), ...raids])
  const insets = (scene.insets ?? [])
    .map((spec) => {
      const timing = ['event', 'track', 'from'].filter((key) => key in spec)
      const hasStart = 'from' in spec,
        hasEnd = 'to' in spec
      if (timing.length !== 1 || hasStart !== hasEnd)
        throw Error('Choose an event, a track, or a save range for each inset')
      if (spec.clip && !hasStart) throw Error('Clipping requires an explicit inset interval')
      let start: number, end: number
      let cues = features(spec.events)
      if ('event' in spec) {
        const trigger =
          cues.find((item) => item.spec.key === spec.event) ?? features([{ key: spec.event }])[0]
        if (!cues.includes(trigger)) cues = [trigger, ...cues]
        start = trigger.start
        end = trigger.until
      } else {
        let from: number, to: number
        if ('track' in spec) {
          const points = repo.series.fronts[spec.track]?.points.filter(
            ([n]) => n >= scene.from && n <= scene.to,
          )
          if (!points?.length) throw Error(`No front ${spec.track} in this interval`)
          from = points[0][0]
          to = Math.min(points.at(-1)![0] + 1, scene.to)
        } else ({ from, to } = spec)
        if (
          !Number.isInteger(from) ||
          !Number.isInteger(to) ||
          !(from >= scene.from && from <= to && to <= scene.to)
        )
          throw Error('Invalid inset interval')
        start = shotTime(repo, scene, clockAt, from, hasStart ? spec.fromHours : 0)
        end = shotTime(repo, scene, clockAt, to, hasStart ? spec.toHours : 0)
        if (end < start) throw Error('Invalid inset interval')
      }
      // Leave enough time to read a battle result even if its front disappeared.
      // A director cut has an explicit boundary. A hold on the final save
      // belongs to the last shot, including when playback lands on it by seeking.
      let until = Math.min(scene.seconds, Math.max(start + 3, end, ...cues.map((c) => c.until)))
      if (spec.clip) until = spec.to === scene.to ? scene.seconds : end
      return { spec, cues, start, until }
    })
    .sort((a, b) => a.start - b.start)
  const ends = new Map<InsetSlot, number>()
  for (const cut of insets) {
    const slot = cut.spec.slot ?? 'top'
    if (!Object.hasOwn(insetSlots, slot)) throw Error('Invalid inset slot')
    if (cut.start >= cut.until) throw Error('Inset starts at the end of the scene')
    if (cut.start < (ends.get(slot) ?? 0)) throw Error(`Overlapping insets at ${cut.start.toFixed(2)} s`)
    ends.set(slot, cut.until)
    if (cut.spec.clip) {
      if (cut.cues.some((c) => c.start >= cut.until || c.until <= cut.start))
        throw Error('Event outside inset interval')
    } else if (cut.cues.some((c) => c.start < cut.start)) throw Error('Inset begins after its event')
  }
  const keys = new Set<string>()
  for (const { spec } of [...events, ...insets.flatMap((c) => c.cues)]) {
    if (keys.has(spec.key)) throw Error('Duplicate event: ' + spec.key)
    keys.add(spec.key)
  }
  const comments = [
    ...(scene.notes ?? []).map(([t, , text]) => ({
      start: t * scene.seconds,
      text,
      seconds: undefined,
      heading: undefined,
    })),
    ...(scene.comments ?? []).map(([n, text, seconds, offset = 0, heading]) => {
      if (!Number.isInteger(n) || n < scene.from || n > scene.to) throw Error(`Comment outside scene: ${n}`)
      // An offset moves only the caption. Battles and map labels keep their game dates.
      const start = second(n) + offset
      if (!Number.isFinite(offset) || start < 0 || start >= scene.seconds)
        throw Error(`Invalid comment timing: ${text}`)
      if (heading !== undefined && (typeof heading !== 'string' || !heading.trim() || /[\r\n]/.test(heading)))
        throw Error(`Invalid comment heading: ${heading}`)
      return { start, text, seconds, heading }
    }),
  ].sort((a, b) => a.start - b.start)
  const captions = comments.map(({ start, text, seconds, heading }, i) => {
    const hold = seconds ?? clamp(text.length / 13 + 1, 3.75, 7)
    const end = Math.min(start + hold, comments[i + 1]?.start ?? scene.seconds, scene.seconds)
    if (!(start >= 0 && end > start && text.trim() && Number.isFinite(hold)))
      throw Error(`Invalid comment timing: ${text}`)
    return { start, end, text, heading }
  })
  return { clockAt, second, events, insets, captions }
}
export type Schedule = ReturnType<typeof schedule>
export function insetAt({ insets }: Pick<Schedule, 'insets'>, sec: number, slot: InsetSlot = 'top') {
  const cut = insets.find((c) => (c.spec.slot ?? 'top') === slot && c.start <= sec && sec < c.until)
  if (!cut) return
  const opacity = smooth(Math.min(sec - cut.start, cut.until - sec) / 0.48)
  return { cut, opacity }
}

// Keep little words with the next noun. Use balanced lines so a short comment
// doesn't leave its last word stranded against the left edge of the frame.
export function wrap(text: string, width: number, measure: (s: string) => number) {
  // Explicit line breaks let the director keep a name or date together.
  // Canvas fits a small overhang with fillText(..., maxWidth).
  if (text.includes('\n')) {
    const rows = text
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())
    // An unbroken handle can occupy its own line. Canvas fits it to the
    // column without inserting spaces or changing the player's spelling.
    if (rows.length > 4 || rows.some((row) => measure(row) > width * (/\s/.test(row) ? 1.08 : 1.2)))
      throw Error(`Shorten the comment: ${text}`)
    return rows
  }
  const words = text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(\d) (?=\d{3}\b)/g, '$1\u202f')
    .replace(/(^| )(в|к|с|у|о|а|и|на|из|от|до|по|за|не|во|со|для|без) /giu, '$1$2\u00a0')
    .split(' ')
  const lines: string[] = []
  while (words.length) {
    const rest = words.join(' ')
    if (measure(rest) <= width) {
      lines.push(rest)
      break
    }
    const total = measure(rest),
      target = total / Math.ceil(total / width)
    let best = 1,
      cost = Infinity
    for (let n = 1; n <= words.length; n++) {
      const w = measure(words.slice(0, n).join(' '))
      if (w > width) break
      const penalty =
        Math.abs(w - target) + Math.max(0, total - w - (Math.ceil(total / width) - 1) * width) * 4
      if (penalty < cost) {
        best = n
        cost = penalty
      }
    }
    lines.push(words.splice(0, best).join(' '))
  }
  if (lines.length > 4) throw Error(`Shorten the comment: ${text}`)
  return lines
}
