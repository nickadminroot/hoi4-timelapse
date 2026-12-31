import { msg } from './i18n'
import type { Dict, Frame, Meta, Series } from './data'

export const camps = ['F:A', 'F:B'] as const
export type CampPlan = {
  anchor: string
  groups?: { code: string; leader: string }[]
  comparison?: string[]
  entries?: Dict<number>
  identity?: Dict<[cosmetic: string, original: string, party: string]>
  navy?: Dict<Dict<[lost: number, sunk: number, convoys: number]>>
  actors: string[]
  spans: Dict<[first: number, last: number, side: string][]>
  conflicts: [frame: number, a: string, b: string][]
}
export function campCodes(plan: CampPlan): readonly string[] {
  return plan.groups?.map(({ code }) => code) ?? camps
}
function customName(names: Dict<string> | undefined, code: string) {
  const text = names?.[code]
  return typeof text === 'string' && text.trim()
}
export function campNames(country: string, names?: Dict<string>): Dict<string> {
  return {
    'F:A': customName(names, 'F:A') || msg.countryAndAllies(country),
    'F:B': customName(names, 'F:B') || msg.opponentsOf(country),
  }
}
export function campAt(plan: CampPlan, code: string, frame: number) {
  return plan.spans[code]?.find(([a, b]) => frame >= a && frame <= b)?.[2]
}
export function changes(plan: CampPlan, meta: Meta) {
  return plan.actors
    .flatMap((tag) => {
      const spans = plan.spans[tag] || []
      return spans.flatMap(([frame, , side], j) => {
        if (plan.entries?.[tag] === frame) return [{ tag, frame, from: '', side }]
        const prev = spans[j - 1]
        if (
          !prev ||
          prev[1] + 1 !== frame ||
          prev[2] === side ||
          meta.frames[frame - 2].run !== meta.frames[frame - 1].run
        )
          return []
        return [{ tag, frame, from: prev[2], side }]
      })
    })
    .sort((a, b) => a.frame - b.frame || a.tag.localeCompare(b.tag))
}

// Instantaneous quantities move with the country. Production between saves
// belongs to the previous day's producers. Logs are dated at observation.
// These fields are defined for individual countries only in timeline.py.
const national = new Set([
  'political_power',
  'stability',
  'war_support',
  'command_power',
  'army_experience',
  'navy_experience',
  'air_experience',
  'technology_count',
  'completed_focus_count',
])
function timing(field: string) {
  if (national.has(field)) return 'country'
  if (field.startsWith('est_')) return 'start'
  if (
    /^(observed_|made_|loss_|air_(fight|aa|accidents|train|bombed|kamikaze|victories)|aa_victories|ships_built|convoys_built)/.test(
      field,
    )
  )
    return 'end'
  return 'now'
}
function curves(meta: Meta, series: Series, plan: CampPlan, codes: readonly string[]) {
  const { fields, values } = series,
    modes = fields.map(timing)
  const rates = [
    ['fill', 'soldiers', 'required', 100],
    ['mil_rate', 'mil_ic', 'active_mil', 1],
    ['naval_rate', 'naval_ic', 'active_dock', 1],
    ['civ_rate', 'civ_ic', 'active_civ', 1],
  ] as const
  const ratios = rates.map(([k, x, y, s]) => [fields.indexOf(k), fields.indexOf(x), fields.indexOf(y), s])
  const actors = plan.actors.filter((tag) => plan.spans[tag] && values[tag])
  const index = new Map(codes.map((code, i) => [code, i]))
  const timelines = actors.map((tag) => {
    const side = new Int32Array(meta.frames.length).fill(-1)
    for (const [a, b, c] of plan.spans[tag]) side.fill(index.get(c) ?? -1, a - 1, b)
    return side
  })
  const totals = codes.map(() => new Float64Array(fields.length))
  const navy = ['ships_lost', 'ships_sunk', 'convoys_lost'].map((key) => fields.indexOf(key))
  for (const code of Object.keys(values)) if (code.startsWith('F:')) delete values[code]
  for (const code of codes) values[code] = []
  for (const [i, f] of meta.frames.entries()) {
    const fresh = !i || meta.frames[i - 1].run !== f.run
    if (fresh) for (const total of totals) total.fill(NaN)
    // A camp may exist in a different run only. Allocate rows lazily so
    // absent camps leave gaps without materialising all their fields.
    const rows = new Array<(number | null)[]>(codes.length)
    for (let n = 0; n < actors.length; n++) {
      const now = timelines[n][i],
        then = fresh ? now : timelines[n][i - 1]
      if (now < 0 && then < 0) continue
      const source = values[actors[n]],
        row = source[i],
        previous = fresh ? null : source[i - 1]
      if (!row) continue
      if (now >= 0) rows[now] ??= Array(fields.length).fill(null)
      for (let k = 0; k < fields.length; k++) {
        const value = row[k]
        if (value == null || modes[k] === 'country') continue
        if (modes[k] === 'now') {
          if (now >= 0) rows[now][k] = (rows[now][k] ?? 0) + value
        } else {
          const side = modes[k] === 'start' || now < 0 ? then : now
          if (side >= 0) {
            const sum = totals[side][k]
            const delta = value - (previous?.[k] ?? 0)
            totals[side][k] = (Number.isNaN(sum) ? 0 : sum) + Math.max(0, delta)
          }
        }
      }
    }
    for (const [j, code] of codes.entries()) {
      const row = rows[j]
      if (!row) {
        values[code].push(null)
        continue
      }
      for (let k = 0; k < fields.length; k++) {
        if (!Number.isNaN(totals[j][k])) row[k] = totals[j][k]
      }
      if (plan.navy) {
        const records = plan.navy[code]?.[i + 1]
        navy.forEach((k, column) => {
          if (k >= 0) row[k] = records?.[column] ?? 0
        })
      }
      for (const [k, x, y, s] of ratios)
        if (k >= 0) row[k] = row[y] && row[x] != null ? (row[x]! * s) / row[y]! : null
      values[code].push(row)
    }
  }
}

function renamed<T>(entries: Dict<T>, side: (k: string) => string) {
  return Object.fromEntries(Object.entries(entries).map(([k, v]) => [side(k), v]))
}
// Keep actual opponents distinct on an irreducible three-way front.
function frontSide(plan: CampPlan, frame: number, a: string, b: string) {
  const left = campAt(plan, a, frame),
    right = campAt(plan, b, frame)
  return (code: string) => (left === right ? code : (campAt(plan, code, frame) ?? code))
}
export function groupFrame(d: Frame, meta: Meta, plan: CampPlan) {
  // Keep belligerents outside the plan together on the map even if their
  // local alliance has no campaign total.
  const localSides = new Map<string, string>()
  const present = new Set<string>()
  for (const [tag, nation] of Object.entries(d.nations)) {
    const side = campAt(plan, tag, d.frame)
    if (!side && nation[1]) localSides.set(tag, nation[0])
    nation[0] = side ?? tag
    if (side) present.add(side)
  }
  d.coalitions = {}
  for (const side of plan.groups ? campCodes(plan) : present)
    if (present.has(side)) d.coalitions[side] = meta.factions[side].name
  const byFront = new Map<number, (code: string) => string>()
  for (const f of d.fronts) {
    const side = frontSide(plan, d.frame, f.a, f.b)
    byFront.set(f.id, side)
    f.a = side(f.a)
    f.b = side(f.b)
    f.totals = renamed(f.totals, side)
    if (f.regionStats) f.regionStats = renamed(f.regionStats, side)
    if (f.recentLosses) f.recentLosses = renamed(f.recentLosses, side)
    for (const part of f.sections || []) if (part.side) part.side = side(part.side)
  }
  for (const u of d.stacks) u[2] = byFront.get(u[3])?.(u[2]) ?? campAt(plan, u[2], d.frame) ?? u[1]
  return localSides
}

// A synthetic camp has no in-game leader. Pick one opponent for the
// recording, counting soldiers only during that country's opposing periods.
export function opposition(plan: CampPlan, series: Series) {
  const soldiers = series.fields.indexOf('soldiers')
  let best = -1,
    leader: string | undefined
  for (const code of plan.actors) {
    if (code === plan.anchor) continue
    let total = -1
    for (const [start, end, side] of plan.spans[code] ?? []) {
      if (side !== camps[1]) continue
      total = Math.max(0, total)
      for (let i = start - 1; i < end; i++) total += series.values[code]?.[i]?.[soldiers] ?? 0
    }
    if (total > best) {
      best = total
      leader = code
    }
  }
  return leader
}

// The preview and the timeline use the same stable names. Count actual
// countries across the recording, excluding the in-game faction aliases.
export function campFactions(
  plan: CampPlan,
  series: Series,
  name: (tag: string) => string,
  customNames?: Dict<string>,
): Meta['factions'] {
  const color = 0xb8b8b8
  if (!plan.groups) {
    const names = campNames(name(plan.anchor), customNames)
    return {
      'F:A': { name: names['F:A'], leader: plan.anchor, color },
      'F:B': { name: names['F:B'], leader: opposition(plan, series), color },
    }
  }
  const leaders = new Map(plan.groups.map(({ code, leader }) => [code, leader]))
  const allies = new Set<string>()
  for (const tag of plan.actors)
    for (const [, , code] of plan.spans[tag] ?? []) if (leaders.get(code) !== tag) allies.add(code)
  const factions: Meta['factions'] = {}
  for (const { code, leader } of plan.groups) {
    const country = name(leader)
    const label =
      customName(customNames, code) || (allies.has(code) ? msg.countryAndAllies(country) : country)
    factions[code] = { name: label, leader, color }
  }
  return factions
}

// Apply once to the newly decoded timeline. Disk snapshots stay untouched.
export function groupReplay(
  meta: Meta,
  series: Series,
  plan: CampPlan,
  country: string | ((tag: string) => string),
  customNames?: Dict<string>,
) {
  const codes = campCodes(plan)
  curves(meta, series, plan, codes)
  const name =
    typeof country === 'function' ? country : (tag: string) => (tag === plan.anchor ? country : tag)
  // Original IDs and names are still needed by fronts in independent wars.
  meta.tags = [...meta.tags, ...codes]
  meta.factions = { ...meta.factions, ...campFactions(plan, series, name, customNames) }
  for (const track of Object.values(series.fronts)) {
    for (const point of track.points) {
      const [a, b] = Object.keys(point[2])
      point[2] = renamed(point[2], frontSide(plan, point[0], a, b))
    }
    const first = track.points[0]
    if (first) {
      // Independent belligerents can belong to the same analytical camp.
      track.opponents = [track.a, track.b]
      const side = frontSide(plan, first[0], track.a, track.b)
      track.a = side(track.a)
      track.b = side(track.b)
    }
  }
  meta.events = meta.events.filter((e) => !e.kind.startsWith('faction_'))
  for (const e of meta.events) {
    for (const k of ['a', 'b'] as const)
      if (e[k]?.startsWith('F:'))
        e[k] = campAt(plan, e[k], e.frame) ?? campAt(plan, e[k], e.frame - 1) ?? e[k]
  }
  for (const { tag, frame, side } of changes(plan, meta))
    meta.events.push({
      frame,
      kind: 'camp_change',
      importance: 2,
      a: tag,
      b: side,
      province: null,
      front: null,
      value: null,
    })
  meta.events.sort((a, b) => a.frame - b.frame)
}
