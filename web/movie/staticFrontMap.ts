import { wrap } from '../src/contours'
import { clamp, type Replay, type Snapshot } from '../src/data'
import type { History } from './frontHistory'
import type { View } from './scene'
import { deltaX, type HistorySource, type Incident, type Position } from './staticFrontData'

export type Point = { x: number; y: number }
type Segment = { a: Point; b: Point }
export type Shift = Segment & { index: number }
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

// Use the shortest arc containing the actual atlas vertices, including
// islands and the markers of incidents between two of the key dates.
export function extent(repo: HistorySource, steps: Position[], events: Incident[]) {
  const { atlas, prov } = repo
  const xs = new Set<number>()
  let top = Infinity,
    bottom = -Infinity
  function add(x: number, y: number) {
    xs.add(wrap(x, atlas.width))
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  const ids = new Set(steps.flatMap(({ edges }) => edges.map(([edge]) => edge)))
  for (const edge of ids) {
    const vertices = atlas.borders[edge] ?? []
    for (let i = 0; i < vertices.length; i += 2) add(vertices[i], vertices[i + 1])
  }
  for (const { sample } of events) {
    const p = prov[sample.province]
    if (p) add(p[1] + 0.5, p[2] + 0.5)
  }
  if (!xs.size) return
  const sorted = [...xs].sort((a, b) => a - b)
  let left = sorted[0],
    gap = left + atlas.width - sorted.at(-1)!
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i] - sorted[i - 1]
    if (d > gap) {
      left = sorted[i]
      gap = d
    }
  }
  const w = atlas.width - gap,
    h = bottom - top
  return { x: wrap(left + w / 2, atlas.width), y: (top + bottom) / 2, w, h }
}
export function projection(
  repo: Replay,
  bounds: NonNullable<ReturnType<typeof extent>>,
  w: number,
  h: number,
) {
  const { width, height } = repo.atlas
  const z = Math.min((w - 148) / Math.max(1, bounds.w), (h - 144) / Math.max(1, bounds.h), 22)
  const margin = h / (2 * z)
  const view: View = [
    bounds.x,
    margin * 2 > height ? height / 2 : clamp(bounds.y, margin, height - margin),
    z,
  ]
  const project = (x: number, y: number) => ({
    x: w / 2 + deltaX(x, view[0], width) * z,
    y: h / 2 + (y - view[1]) * z,
  })
  const province = (id: number) => project(repo.prov[id][1] + 0.5, repo.prov[id][2] + 0.5)
  const segments = (edge: number) => {
    const verts = repo.atlas.borders[edge] ?? [],
      result: Segment[] = []
    for (let i = 0; i < verts.length; i += 4) {
      const a = project(verts[i], verts[i + 1]),
        b = project(verts[i + 2], verts[i + 3])
      if (Math.abs(a.x - b.x) <= (width * z) / 2) result.push({ a, b })
    }
    return result
  }
  const pixel = (p: Point) => {
    const x = Math.floor(view[0] + (p.x - w / 2) / z),
      y = Math.floor(view[1] + (p.y - h / 2) / z)
    return repo.raster.ids[y * width + wrap(x, width)]
  }
  return { w, h, view, province, segments, pixel }
}
export type Projection = ReturnType<typeof projection>

// Resample by arc length first. The atlas stores horizontal and vertical
// pixel runs of very different lengths, so averaging its raw vertices would
// pull a curve towards the most jagged patches. The binomial filter has a
// finite support and the quadratic B-spline stays in its local convex hull.
export function smoothLine(points: Point[], closed: boolean, spacing: number) {
  const ends = [0]
  for (let i = 1; i < points.length; i++) ends.push(ends[i - 1] + distance(points[i - 1], points[i]))
  const length = ends.at(-1)!
  if (!length) return []
  // Keep even the smallest closed pockets open, and pin both ends of each
  // shared section to the exact vertices where the dates diverge.
  const n = Math.max(closed ? 14 : 5, Math.ceil(length / spacing))
  let j = 1
  const samples = Array.from({ length: n + 1 }, (_, i) => {
    const t = (i * length) / n
    while (j < ends.length - 1 && ends[j] < t) j++
    return interpolate(points[j - 1], points[j], (t - ends[j - 1]) / (ends[j] - ends[j - 1] || 1))
  })
  const weights = [1, 6, 15, 20, 15, 6, 1]
  if (closed) samples.pop()
  return samples.map((_, i) => {
    if (!closed && (i === 0 || i === n)) return i === 0 ? points[0] : points.at(-1)!
    let x = 0,
      y = 0
    for (const [k, w] of weights.entries()) {
      const offset = i + k - 3
      const q = samples[closed ? (offset + n) % n : clamp(offset, 0, n)]
      x += q.x * w
      y += q.y * w
    }
    return { x: x / 64, y: y / 64 }
  })
}
const key = (p: Point) => `${p.x},${p.y}`
function curve(raw: Segment[], junctions: Set<string>, spacing: number) {
  const links = new Map<string, Segment[]>()
  for (const s of raw)
    for (const p of [s.a, s.b]) {
      const id = key(p),
        list = links.get(id)
      if (list) list.push(s)
      else links.set(id, [s])
    }
  const visited = new Set<Segment>(),
    path = new Path2D(),
    segments: Segment[] = []
  const stop = (p: Point) => links.get(key(p))!.length !== 2 || junctions.has(key(p))
  function walk(start: Point, next: Segment) {
    const points = [start]
    let p = start
    while (!visited.has(next)) {
      visited.add(next)
      p = key(p) === key(next.a) ? next.b : next.a
      points.push(p)
      if (stop(p)) break
      const pair = links.get(key(p))!
      next = pair[0] === next ? pair[1] : pair[0]
    }
    const closed = !stop(start) && key(p) === key(start)
    const controls = smoothLine(points, closed, spacing)
    if (!controls.length) return
    let a = closed ? interpolate(controls.at(-1)!, controls[0], 0.5) : controls[0]
    path.moveTo(a.x, a.y)
    for (const [i, q] of controls.entries()) {
      const after = controls[i + 1] ?? (closed ? controls[0] : q)
      const b = interpolate(q, after, 0.5)
      path.quadraticCurveTo(q.x, q.y, b.x, b.y)
      // Sample this very curve for leader clearance and arrow tips. Keep the
      // original raster segments for verifying who controlled the ground.
      const mid = interpolate(interpolate(a, q, 0.5), interpolate(q, b, 0.5), 0.5)
      segments.push({ a, b: mid }, { a: mid, b })
      a = b
    }
    if (closed) path.closePath()
  }
  for (const s of raw) for (const p of [s.a, s.b]) if (!visited.has(s) && stop(p)) walk(p, s)
  for (const s of raw) if (!visited.has(s)) walk(s.a, s)
  return { path, segments }
}
export function contours(map: Projection, steps: Position[]) {
  const masks = new Map<number, number>()
  steps.forEach((p, i) => {
    for (const [edge] of p.edges) masks.set(edge, (masks.get(edge) ?? 0) | (1 << i))
  })
  const groups = new Map<number, Segment[]>()
  for (const [edge, mask] of masks) {
    if (!groups.has(mask)) groups.set(mask, [])
    groups.get(mask)!.push(...map.segments(edge))
  }
  // Split at every change of date mask, then build each shared piece once.
  const ends = new Map<string, number>(),
    junctions = new Set<string>()
  for (const [mask, raw] of groups)
    for (const s of raw)
      for (const p of [s.a, s.b]) {
        const id = key(p)
        if (ends.has(id) && ends.get(id) !== mask) junctions.add(id)
        ends.set(id, mask)
      }
  const spacing = clamp(map.view[2] * 1.6, 4.5, 10)
  return [...groups].map(([mask, raw]) => ({
    indices: steps.flatMap((_, i) => (mask & (1 << i) ? [i] : [])),
    ...curve(raw, junctions, spacing),
  }))
}

const interpolate = (a: Point, b: Point, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
})
export function along(a: Point, b: Point, spacing: number) {
  const steps = Math.max(1, Math.ceil(distance(a, b) / spacing))
  return Array.from({ length: steps + 1 }, (_, i) => interpolate(a, b, i / steps))
}
export function nearest(p: Point, line: Segment[]) {
  let best = Infinity,
    point = p
  for (const { a, b } of line) {
    const x = b.x - a.x,
      y = b.y - a.y
    const t = clamp(((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1), 0, 1)
    const d = (p.x - a.x - x * t) ** 2 + (p.y - a.y - y * t) ** 2
    if (d < best) {
      point = interpolate(a, b, t)
      best = d
    }
  }
  return point
}

// A displacement is not a route taken by a unit. Require the entire strip
// between two nearby sections to have changed from one opponent to the
// other in the saves themselves. Reject sea, neutral and unchanged cells.
export function transferred(
  map: Pick<Projection, 'pixel' | 'view'>,
  a: Point,
  b: Point,
  change: (id: number) => number,
) {
  let side = 0
  const count = Math.ceil((3 * distance(a, b)) / map.view[2])
  for (let i = 0; i < count; i++) {
    const current = change(map.pixel(interpolate(a, b, (i + 0.5) / count)))
    if (!current || (side && current !== side)) return false
    side = current
  }
  return side !== 0
}
function owners(repo: Replay, snap: Snapshot, codes: string[]) {
  const sides = repo.codes.map((code) => {
    const group = snap.data.nations[code]?.[0]
    return codes.indexOf(codes.includes(group) ? group : (snap.localSides?.get(code) ?? code))
  })
  return (province: number) => sides[snap.controller[province]]
}
export async function shifts(repo: Replay, row: History, map: Projection, steps: Position[]) {
  const arrows: Shift[] = []
  for (let index = 1; index < steps.length; index++) {
    const from = steps[index - 1],
      to = steps[index]
    if (from.span !== to.span || from.edges === to.edges) continue
    const before = row.samples[from.i],
      after = row.samples[to.i]
    if (before.codes.some((code, j) => after.codes[j] !== code)) continue
    const old = from.edges.flatMap(([e]) => map.segments(e)),
      next = to.edges.flatMap(([e]) => map.segments(e))
    if (!old.length || !next.length) continue
    await Promise.all([repo.fetch(from.n - 1), repo.fetch(to.n - 1)])
    const start = repo.at(row.hours[from.i])?.left,
      end = repo.at(row.hours[to.i])?.left
    if (start?.stamp.frame !== from.n || end?.stamp.frame !== to.n) continue
    const original = owners(repo, start, before.codes),
      final = owners(repo, end, after.codes)
    const change = (id: number) => {
      const u = original(id),
        v = final(id)
      return repo.prov[id]?.[5] && u >= 0 && v >= 0 ? v - u : 0
    }
    const seen = new Set<string>(),
      candidates: Shift[] = []
    for (const segment of old) {
      const a = interpolate(segment.a, segment.b, 0.5)
      const cell = `${Math.round(a.x / 9)},${Math.round(a.y / 9)}`
      if (seen.has(cell)) continue
      seen.add(cell)
      const b = nearest(a, next),
        len = distance(a, b)
      if (len < 42 || len > 0.43 * Math.max(map.w, map.h)) continue
      if (distance(a, nearest(b, old)) > Math.max(16, len * 0.4)) continue
      if (!transferred(map, a, b, change)) continue
      // Corners and ends of separate fronts can be near each other. Require
      // the outside neighbour of each endpoint to be the intended opponent.
      const middle = map.pixel(interpolate(a, b, 0.5))
      const beyond = (0.7 * map.view[2]) / len
      if (
        original(map.pixel(interpolate(a, b, -beyond))) !== final(middle) ||
        final(map.pixel(interpolate(a, b, 1 + beyond))) !== original(middle)
      )
        continue
      candidates.push({ a, b, index })
    }
    candidates.sort((a, b) => distance(b.a, b.b) - distance(a.a, a.b))
    let count = 0
    for (const s of candidates) {
      const center = interpolate(s.a, s.b, 0.5)
      if (arrows.some((p) => distance(center, interpolate(p.a, p.b, 0.5)) < (p.index === index ? 200 : 78)))
        continue
      if (arrows.some((p) => along(p.a, p.b, 10).some((q) => distance(q, nearest(q, [s])) < 26))) continue
      arrows.push(s)
      if (++count >= 3) break
    }
  }
  return arrows
}
