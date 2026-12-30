import { campAt } from '../src/camps'
import type { Front, Occurrence, Replay } from '../src/data'
import { battleDate, overrunTotals, type Pocket } from '../src/episodes'
import type { History } from './frontHistory'
import { pocketLosses, type PocketUnits } from './pocketLosses'

export type HistorySource = Pick<
  Replay,
  'series' | 'meta' | 'clock' | 'plan' | 'frontLines' | 'atlas' | 'prov'
> &
  Partial<Pick<Replay, 'labels'>>

export type Position = {
  n: number
  i: number
  span: number
  edges: Front['edges']
}
export const deltaX = (x: number, base: number, w: number) => x - base - w * Math.round((x - base) / w)

// Geometry is sparse, including at the start of a player period. Only the
// observed saves are eligible for the key, never the intervening changes.
export function positions(row: History, repo: HistorySource) {
  if (row.members) {
    // Merge contacts, not provinces across time. A quiet theatre has no edges.
    const edges = new Map<number, Front['edges']>()
    for (const member of row.members)
      for (const step of positions(member, repo)) {
        if (!edges.has(step.n)) edges.set(step.n, [])
        edges.get(step.n)!.push(...step.edges)
      }
    let span = 0
    return row.samples.map(({ n, gap }, i) => ({
      n,
      i,
      span: gap ? ++span : span,
      edges: edges.get(n) ?? [],
    }))
  }
  const changes = repo.frontLines[row.track] ?? []
  let span = 0,
    cursor = -1
  return row.samples.map(({ n, period }, i): Position => {
    const before = row.samples[i - 1]
    if (i && (period !== before.period || n !== before.n + 1)) span++
    while (cursor + 1 < changes.length && changes[cursor + 1][0] <= n) cursor++
    return { n, i, span, edges: changes[cursor]?.[1] ?? [] }
  })
}

// Keep the bookends, then prefer new contact lines over yet another date
// in a long stalemate. Elapsed play time breaks ties between disjoint lines.
export function keyPositions(row: History, all: Position[], limit = 6) {
  // A repeated geometry stands for its first observed save, including on
  // resumption of play. Keep the last save as an explicit endpoint too.
  const available = all.filter(
    (p, i) =>
      p.edges.length &&
      (i === all.length - 1 || p.edges !== all[i - 1]?.edges || p.span !== all[i - 1]?.span),
  )
  if (!available.length) return []
  const first = available[0],
    last = available.at(-1)!
  const selected = new Set([first, last])
  const contacts = new Map<Position, Set<number>>()
  const ids = (p: Position) => {
    if (!contacts.has(p)) contacts.set(p, new Set(p.edges.map(([e]) => e)))
    return contacts.get(p)!
  }
  const duration = row.playHours.at(-1) || 1
  while (selected.size < limit) {
    // On a combined sheet show even brief secondary fronts when dates permit.
    const shown = new Set([...selected].flatMap((p) => row.samples[p.i].tracks ?? []))
    let best: Position | undefined,
      high = 0
    for (const p of available) {
      if (selected.has(p)) continue
      let difference = 1,
        separation = 1,
        covered = false
      for (const other of selected) {
        covered ||= other.span === p.span
        let common = 0
        for (const edge of ids(p)) if (ids(other).has(edge)) common++
        difference = Math.min(difference, 1 - (2 * common) / (ids(p).size + ids(other).size))
        separation = Math.min(separation, Math.abs(row.playHours[p.i] - row.playHours[other.i]) / duration)
      }
      const unseen = row.samples[p.i].tracks?.filter((id) => !shown.has(id)).length ?? 0
      const score = 3 * unseen + (covered ? 0 : 1) + difference * (0.65 + Math.sqrt(separation))
      if (score > high) {
        high = score
        best = p
      }
    }
    if (!best || high < 0.1) break
    selected.add(best)
  }
  return [...selected].sort((a, b) => a.n - b.n)
}

type Observation = Pocket['samples'][number]
export type Incident = {
  sample: Observation
  ringStart?: number
  type: 'ring' | 'land' | 'inferred' | 'overrun' | 'loss'
  overrun?: { date: string; area: string; inPocket: number }
  count: number
  tags: string[]
  remaining?: number
  total?: number
  start: number
  end: number
  reason: string
  lost: number
  out: number
  unknown: number
  parent?: number
  estimate: ReturnType<typeof pocketLosses>
}

// Most pocket records have neither a front id nor a track. Match opponents
// on the save itself, then check the province against *all* their active
// contacts. A surrounded force can be one province behind the perimeter or
// disappear between saves. Limit the fallback by the local province scale.
function distance(repo: HistorySource, province: number, edges: Front['edges']) {
  const p = repo.prov[province],
    width = repo.atlas.width
  let nearest = Infinity
  for (const [, a, b] of edges) {
    if (a === province || b === province) return 0
    const u = repo.prov[a],
      v = repo.prov[b]
    if (!p || !u || !v || !width) continue
    const span = Math.hypot(deltaX(u[1], v[1], width), u[2] - v[2])
    for (const q of [u, v]) {
      const d = Math.hypot(deltaX(p[1], q[1], width), p[2] - q[2])
      if (d <= 1.6 * span) nearest = Math.min(nearest, d)
    }
  }
  return nearest
}
function belongs(repo: HistorySource, row: History, p: Position, event: Occurrence, province: number) {
  const active = row.area ? undefined : row.samples[p.i].tracks
  const member = (id: number) =>
    active?.includes(id) ?? (row.members ? row.members.some((m) => m.track === id) : row.track === id)
  if (event.track != null) return member(event.track)
  const codes = row.samples[p.i].codes
  const sides = [event.a, event.b].map((code) =>
    repo.plan && !codes.includes(code) ? (campAt(repo.plan, code, event.frame) ?? code) : code,
  )
  if (!codes.every((code) => sides.includes(code))) return false
  // A liquidation may first be observed after the last contact has closed.
  if (
    row.area &&
    (row.area.states?.includes(repo.prov[province]?.[3]) ||
      row.area.regions?.includes(repo.labels?.zone?.[province] ?? 0))
  )
    return true
  const here = distance(repo, province, p.edges)
  if (!Number.isFinite(here)) return false
  for (const [key, track] of Object.entries(repo.series.fronts)) {
    if (member(+key)) continue
    const point = track.points.find(([n]) => n === p.n)
    if (!point || !codes.every((code) => Object.hasOwn(point[2], code))) continue
    const line = repo.frontLines[key]?.findLast(([n]) => n <= p.n)
    if (line && distance(repo, province, line[1]) <= here) return false
  }
  return true
}

export function incidents(
  repo: HistorySource,
  row: History,
  all: Position[],
  units: PocketUnits = {},
): Incident[] {
  const saves = new Map(all.map((p) => [p.n, p]))
  const found: { item: Incident; ids: Set<number> }[] = []
  for (const e of repo.meta.events) {
    const ep = e.episode
    if (
      !ep ||
      ep.type === 'naval' ||
      e.frame > row.last ||
      (ep.end ?? ep.samples.at(-1)?.frame ?? e.frame) < row.first
    )
      continue
    if (repo.meta.frames[e.frame - 1]?.run !== repo.meta.frames[row.first - 1]?.run) continue
    // A pocket may already exist when its own sector enters the PvP window.
    // Test the first visible contact of each member, just as on separate sheets.
    // Never adopt a pocket merely because it moves onto another line later.
    const seen = new Set<number>()
    const first = ep.samples.find((s) => {
      const p = saves.get(s.frame)
      if (!p) return false
      const tracks = (!row.area && row.samples[p.i].tracks) || [row.track]
      if (tracks.every((id) => seen.has(id))) return false
      for (const id of tracks) seen.add(id)
      return belongs(repo, row, p, e, s.province)
    })
    if (!first) continue
    const span = saves.get(first.frame)!.span
    const visible = ep.samples.filter((s) => s.frame >= first.frame && saves.get(s.frame)?.span === span)
    if (ep.type === 'overrun' || ep.type === 'loss') {
      const nearby = ep.nearby.filter((u) => u.until && saves.get(u.until)?.span === span)
      const { area, tanks } = overrunTotals(ep, nearby)
      const item: Incident = {
        sample: first,
        start: e.frame,
        end: e.frame,
        type: ep.type,
        overrun: { date: battleDate(ep.hours), area, inPocket: ep.inPocket },
        tags: e.members?.length ? e.members : [e.a],
        count: ep.lost,
        lost: ep.lost,
        reason: ep.reason,
        out: 0,
        unknown: 0,
        estimate: {
          people: first.people,
          peopleGap: false,
          ic: null,
          priceGap: true,
          tanks,
          lostTanks: tanks,
        },
      }
      found.push({ item, ids: new Set(ep.roster.map((u) => u.id)) })
      continue
    }
    // Prefer an actual ring to an earlier, possibly larger coastal group.
    // Both the count and the anchor are from the same observation.
    const ranked = [...visible].sort(
      (a, b) => Number(b.ring) - Number(a.ring) || b.count - a.count || a.frame - b.frame,
    )
    const sample = ranked.find((s) => belongs(repo, row, saves.get(s.frame)!, e, s.province))
    if (!sample) continue
    const inferred = ep.end === e.frame && !sample.count
    const start = first.frame
    const complete = ep.end != null && saves.get(ep.end)?.span === span && start === e.frame
    const end = complete ? ep.end! : visible.at(-1)!.frame
    const roster = ep.roster.filter(
      (u) => inferred || (u.first <= sample.frame && (u.until == null || u.until > sample.frame)),
    )
    const tags = roster.length ? roster.map((u) => u.tag) : e.members?.length ? e.members : [e.a]
    const lost = complete ? ep.lost : start === e.frame ? visible.at(-1)!.lost : 0
    const item: Incident = {
      sample,
      ringStart: visible.find((s) => s.ring)?.frame,
      start,
      end,
      tags: [...new Set(tags)],
      type: inferred ? 'inferred' : sample.ring ? 'ring' : 'land',
      count: inferred ? ep.roster.length : sample.count,
      remaining: complete ? undefined : visible.at(-1)!.count,
      total: complete ? ep.roster.length : undefined,
      reason: complete ? ep.reason : ep.end != null ? 'cut' : end < row.last ? 'uncertain' : 'ongoing',
      lost,
      estimate: pocketLosses(units, ep, roster, sample.frame, start, end, lost, inferred),
      out: complete ? ep.out : 0,
      unknown: complete ? ep.unknown : 0,
    }
    found.push({ item, ids: new Set(ep.roster.map((u) => u.id)) })
  }
  // The supplemental detection can rediscover the exact same roster. Keep
  // a distinct, smaller ring inside a siege and identify its enclosing row.
  found.sort(
    (a, b) =>
      a.item.start - b.item.start ||
      b.ids.size - a.ids.size ||
      a.item.sample.province - b.item.sample.province,
  )
  const kept: typeof found = []
  for (const entry of found) {
    const { item, ids } = entry
    const parent =
      ids.size && !item.overrun
        ? kept.findIndex(
            (other) =>
              !other.item.overrun && other.item.end >= item.end && [...ids].every((id) => other.ids.has(id)),
          )
        : -1
    if (parent >= 0) {
      if (kept[parent].ids.size === ids.size && kept[parent].item.type === item.type) continue
      item.parent = parent + 1
    }
    kept.push(entry)
  }
  return kept.map(({ item }) => item)
}

// The selected observation can be later than the start of the episode and
// earlier than the front summary. Keep only its small set of country marks,
// not a full snapshot per date, even for a long list of pockets.
export async function incidentCountries(
  repo: Replay,
  events: Incident[],
  flags: ReadonlyMap<string, HTMLImageElement>,
) {
  const byFrame = new Map<number, Incident[]>()
  for (const event of events) {
    const n = event.sample.frame
    if (!byFrame.has(n)) byFrame.set(n, [])
    byFrame.get(n)!.push(event)
  }
  const marks = new Map<Incident, (HTMLImageElement | string)[]>()
  for (const [n, group] of byFrame) {
    const i = n - 1
    const snap = await repo.fetch(i).then(
      () => repo.at(repo.clock[i])?.left,
      () => undefined,
    )
    const mark = (tag: string) => {
      const nation = snap?.data.nations[tag]
      const identity = repo.plan?.identity?.[`${tag}:${n}`]
      const src =
        snap && nation ? repo.flag(tag, snap) : repo.nationalFlag(tag, ...(identity ?? ['', '', '']))
      const image = src && flags.get(src)
      if (image) return image
      const name = repo.name(tag, snap)
      if (name && name !== tag) return name
      const cosmetic = nation?.[4] || identity?.[0]
      const original = nation?.[5] || identity?.[1]
      const labels = repo.labels.countries
      return (cosmetic && labels[cosmetic]) || (original && labels[original]) || tag
    }
    for (const e of group) marks.set(e, e.tags.map(mark))
  }
  return marks
}
