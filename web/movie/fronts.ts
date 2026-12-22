import type { Moment, Replay, Snapshot } from '../src/data'

type SideSpec = {
  label: string
  tag: string
  /** Exact combat sides (country or coalition IDs). Defaults to tag's side in each save. */
  codes?: string[]
  /** Preferred map position. Snap to this side's troops or contact provinces. */
  near?: [x: number, y: number]
}

/** One comparison per shot. Use persistent track numbers, including any detached
 * sections to include, never the local front numbers printed in a single save. */
export type FrontSpec = {
  title: string
  tracks: number[]
  sides: [SideSpec, SideSpec]
}
export type FilmSide = {
  label: string
  tag: string
  x: number
  y: number
  men: number
  tanks: number | null
  guns: number | null
  planes: number | null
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

// The base counters are explicit even at zero. A missing counter on any
// contributing front makes that sum unknown, not a smaller partial total.
function add(total: number | null, value: number | undefined) {
  return total !== null && value != null && Number.isFinite(value) ? total + value : null
}

type Pair = [FilmSide, FilmSide]
function initial({ label, tag }: SideSpec): FilmSide {
  return { label, tag, x: 0, y: 0, men: 0, tanks: 0, guns: 0, planes: 0 }
}

function sample(repo: Replay, snap: Snapshot, spec: FrontSpec): Pair | null {
  const [a, b] = spec.sides.map(({ tag, codes }) => codes ?? [snap.data.nations[tag]?.[0] ?? tag])
  const fronts = new Map<number, [string, string]>()
  const positions: [Position[], Position[]] = [[], []]
  const sides: Pair = [initial(spec.sides[0]), initial(spec.sides[1])]
  const locate = (side: number, id: number, men = 0) => {
    const p = repo.prov[id]
    if (p) positions[side].push([p[1], p[2], men])
  }
  for (const track of spec.tracks) {
    const f = snap.tracks.get(track)
    if (!f || fronts.has(f.id)) continue
    const forward = a.includes(f.a) && b.includes(f.b)
    const reverse = a.includes(f.b) && b.includes(f.a)
    if (forward === reverse) continue // unmatched or ambiguous
    const codes: [string, string] = forward ? [f.a, f.b] : [f.b, f.a]
    fronts.set(f.id, codes)
    // Snapshot.regroup has applied the replay radius to divisions and retained
    // the assigned wings. Stacks below supply locations only, never more counts.
    for (const i of [0, 1]) {
      const n = f.totals[codes[i]],
        s = sides[i]
      if (!n || !Number.isFinite(n.soldiers)) return null
      s.men += n.soldiers
      s.tanks = add(s.tanks, n.tanks)
      s.guns = add(s.guns, n.field_artillery)
      s.planes = add(s.planes, n.planes)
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
  const sides = sample(repo, t >= 1 ? right : left, spec)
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
        for (const k of ['tanks', 'guns', 'planes'] as const) {
          const x = a[k],
            y = b[k]
          a[k] = x === null || y === null ? null : x + (y - x) * t
        }
      }
    }
  }
  return { title: spec.title, sides }
}
