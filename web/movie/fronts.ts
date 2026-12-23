import {
  empty,
  readCount,
  type Counts,
  type Front,
  type Moment,
  type Replay,
  type Snapshot,
} from '../src/data'
import { mixSupply, supplyKey } from '../src/supply'
import type { ChartScale } from '../src/chartWindow'
import { frontDisplay } from '../src/frontDisplay'
import { ledgerKey, defaultCurves, triple } from '../src/losses'

type SideSpec = {
  label?: string
  tag: string
  /** Exact combat sides (country or coalition IDs). Defaults to tag's side in each save. */
  codes?: string[]
  /** Preferred map position. Snap to this side's troops or contact provinces. */
  near?: [x: number, y: number]
}

/** One comparison per scene. Use persistent track numbers, including any detached
 * sections to include, never the local front numbers printed in a single save. */
export type FrontSpec = {
  title?: string
  tracks: number[]
  sides: [SideSpec, SideSpec]
  primary?: string
  rows?: string[]
  chart?: string | false
  chartScale?: Partial<ChartScale>
}
export type FilmSide = {
  label: string
  tag: string
  camp?: string
  x: number
  y: number
  men: number
  supply?: Partial<Counts>
  values: Record<string, number | null>
}

type Position = [x: number, y: number, men: number]
const delta = (d: number, width: number) => d - width * Math.round(d / width)

// A centroid alone can land in the sea or behind enemy lines. Choose a real
// province on this side, even for an encirclement or a front across the map seam.
function anchor(points: Position[], width: number, near?: SideSpec['near']) {
  let x = points[0][0],
    y = 0,
    weight = 0
  if (near) [x, y] = near
  else {
    const stationed = points.some((p) => p[2] > 0)
    for (const [px, py, men] of points) {
      const w = stationed ? men : 1
      if (!w) continue
      weight += w
      x += (delta(px - x, width) * w) / weight
      y += ((py - y) * w) / weight
    }
  }
  const distance = ([px, py]: Position) => delta(px - x, width) ** 2 + (py - y) ** 2
  return points.reduce((best, p) => (distance(p) < distance(best) ? p : best))
}

export function filmDisplay(repo: Replay, spec: FrontSpec) {
  const { primary, rows, chart } = spec
  return frontDisplay(repo.series, { primary, rows, chart: chart || undefined })
}

type Contribution = { f: Front; code: string; n: Counts }
// Sum physical stocks before dividing. A wing performing a mission in a region
// shared by several sections contributes just once to the combined front.
function totals(repo: Replay, list: Contribution[], keys: Set<string>) {
  const raw: Counts = { ...empty }
  let length = 0
  const regions = new Map<string, [number, number | null]>()
  const recent: [number, number][] = []
  for (const { f, code, n } of list) {
    length += f.length
    for (const [key, value] of Object.entries(n)) if (value != null) raw[key] = (raw[key] || 0) + value
    for (const [z, power, lost] of f.regionStats?.[code] ?? []) regions.set(`${code}/${z}`, [power, lost])
    recent.push(...(f.recentLosses?.[code] ?? []))
  }
  if (regions.size) {
    raw.air_power = raw.planes_lost = 0
    for (const [power, lost] of regions.values()) {
      raw.air_power += power
      raw.planes_lost += lost ?? 0
    }
  }
  const values: FilmSide['values'] = {}
  for (const key of keys) {
    if (key === 'length') values[key] = length * repo.c.scale
    else if (key === 'loss_per_battle') {
      const last = recent.sort(([a], [b]) => a - b).slice(-10)
      values[key] = last.length ? last.reduce((sum, [, v]) => sum + v, 0) / last.length : null
    } else if (
      key !== supplyKey &&
      key !== 'fill' &&
      key !== 'hardness' &&
      key !== 'mobile_share' &&
      list.some(({ n }) => readCount(n, key, repo.series) == null)
    ) {
      values[key] = null
    } else values[key] = readCount(raw, key, repo.series)
  }
  if (keys.has(supplyKey) && list.some(({ n }) => n.divisions && n.supply_need == null)) {
    values[supplyKey] = null
    raw.supply_gap = 1
  }
  return {
    values,
    supply: { supply_need: raw.supply_need, supply_met: raw.supply_met, supply_gap: raw.supply_gap },
  }
}

type Pair = [FilmSide, FilmSide]
function initial({ label, tag }: SideSpec): FilmSide {
  return { label: label ?? tag, tag, x: 0, y: 0, men: 0, values: {} }
}

function sample(repo: Replay, snap: Snapshot, spec: FrontSpec): Pair | null {
  const [a, b] = spec.sides.map(({ tag, codes }) => codes ?? [snap.data.nations[tag]?.[0] ?? tag])
  const fronts = new Map<number, [string, string]>()
  const positions: [Position[], Position[]] = [[], []]
  const contributions: Contribution[][] = [[], []]
  const { primary, rows, chart } = filmDisplay(repo, spec)
  const keys = new Set([
    primary,
    ...rows,
    ...(chart === triple ? defaultCurves : [chart]),
    'estimated_losses',
  ])
  const sides: Pair = [initial(spec.sides[0]), initial(spec.sides[1])]
  const locate = (side: number, id: number, men = 0) => {
    const p = repo.prov[id]
    if (p) positions[side].push([p[1], p[2], men])
  }
  const closed = [[], []] as [Counts[], Counts[]]
  for (const track of new Set(spec.tracks)) {
    const f = snap.tracks.get(track)
    if (!f) {
      // A closed sector has no troops left on this line. Keep only its
      // cumulative counters, for the same opponents and branch, after it ended.
      const last = repo.series.fronts?.[track]?.points.at(-1)
      if (!last || last[0] > snap.i || repo.meta.frames[last[0] - 1].run !== snap.stamp.run) continue
      const codes = Object.keys(last[2])
      const l = codes.filter((c) => a.includes(c) && !b.includes(c))
      const r = codes.filter((c) => b.includes(c) && !a.includes(c))
      if (l.length === 1 && r.length === 1) {
        closed[0].push(last[2][l[0]])
        closed[1].push(last[2][r[0]])
      }
      continue
    }
    if (fronts.has(f.id)) continue
    const forward = a.includes(f.a) && b.includes(f.b)
    const reverse = a.includes(f.b) && b.includes(f.a)
    if (forward === reverse) continue // unmatched or ambiguous
    const codes: [string, string] = forward ? [f.a, f.b] : [f.b, f.a]
    fronts.set(f.id, codes)
    // Snapshot.regroup has applied the replay radius to divisions and retained
    // the assigned wings. Stacks below supply locations only, never more counts.
    for (const i of [0, 1]) {
      const code = codes[i],
        n = f.totals[code]
      if (!n || !Number.isFinite(n.soldiers)) return null
      sides[i].men += n.soldiers
      contributions[i].push({ f, code, n })
    }
    for (const [, pa, pb] of f.edges) {
      locate(0, forward ? pa : pb)
      locate(1, forward ? pb : pa)
    }
  }
  if (!fronts.size) return null
  for (const [p, , side, id, divisions, men] of snap.data.stacks) {
    if (!divisions || !men) continue
    const i = fronts.get(id)?.indexOf(side)
    if (i !== 0 && i !== 1) continue
    // Units in transit or on foreign soil still count, but should not put a
    // strength label on the wrong side of the line.
    const controller = repo.codes[snap.controller[p]]
    if ((snap.data.nations[controller]?.[0] ?? controller) === side) locate(i, p, men)
  }
  for (const i of [0, 1]) {
    if (!positions[i].length) return null
    const [x, y] = anchor(positions[i], repo.atlas.width, spec.sides[i].near)
    const { values, supply } = totals(repo, contributions[i], keys)
    if (keys.has(supplyKey)) sides[i].supply = supply
    for (const k of keys) {
      if (
        !['reported_losses', 'estimated_losses', 'front_losses', 'front_battles'].includes(k) &&
        !(ledgerKey(k) && k.startsWith('loss_'))
      )
        continue
      if (values[k] != null) for (const sector of closed[i]) values[k] += sector[k] ?? 0
    }
    // An author can identify a whole camp by one member's tag. Use the
    // actual side of the matched fronts for the comparison and its graph.
    const code = contributions[i][0].code
    const single = contributions[i].every((c) => c.code === code)
    if (single && (code === 'F:A' || code === 'F:B')) sides[i].camp = code
    if (spec.sides[i].label == null)
      sides[i].label = [...new Set(contributions[i].map((c) => repo.name(c.code, snap)))].join(' + ')
    sides[i].values = values
    sides[i].x = x
    sides[i].y = y
  }
  return sides
}

/** Interpolate totals and anchors on one timeline. The first measured save opens
 * a comparison. Keep its final observation up to the save where contact ends. */
export function frontSummary(
  repo: Replay,
  m: Moment,
  spec: FrontSpec,
): { title: string; sides: Pair } | null {
  const { left, right, t } = m
  const snap = t >= 1 ? right : left
  const sides = sample(repo, snap, spec)
  if (!sides) return null
  if (t > 0 && t < 1 && left !== right && left.stamp.run === right.stamp.run) {
    // Aggregate *before* interpolation so a split, merger or change of allegiance
    // cannot duplicate troops. A closed front has no measured zero to fade to.
    const next = sample(repo, right, spec)
    if (next) {
      const width = repo.atlas.width
      for (const i of [0, 1]) {
        const a = sides[i],
          b = next[i]
        a.x += delta(b.x - a.x, width) * t
        if (a.x < 0) a.x += width
        if (a.x >= width) a.x -= width
        a.y += (b.y - a.y) * t
        a.men += (b.men - a.men) * t
        for (const [k, x] of Object.entries(a.values)) {
          const y = b.values[k]
          a.values[k] =
            k === supplyKey
              ? mixSupply(a.supply!, b.supply!, t)
              : x === null || y === null
                ? null
                : x + (y - x) * t
        }
      }
    }
  }
  const active = spec.tracks.map((track) => snap.tracks.get(track)).find((f) => f != null)
  const title = spec.title ?? (active ? repo.title(active, snap) : sides.map((s) => s.label).join(' · '))
  return { title, sides }
}
