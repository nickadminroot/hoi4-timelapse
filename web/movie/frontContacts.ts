import type { Snapshot } from '../src/data'
import type { Overlay } from '../src/overlay'
import type { FrontPage } from './frontHistory'
import type { Incident } from './staticFrontData'

export type Contacts = { line: number[] | null; rings: number; cutOff: number }

// Count formations actually in the border provinces once, independently of
// the much wider catchment used for the theatre's strength and supply.
export function contactUnits(snap: Snapshot, tracks: number[], codes: string[]) {
  const edges = new Set<number>(),
    places = new Set<number>(),
    fronts = new Set<number>()
  for (const track of tracks) {
    const f = snap.tracks.get(track)
    if (!f) continue
    fronts.add(f.id)
    for (const [edge, a, b] of f.edges) {
      edges.add(edge)
      places.add(a)
      places.add(b)
    }
  }
  const line = codes.map(() => 0)
  const stacks = new Map<number, number>()
  for (const [p, , side, front, count] of snap.data.stacks) {
    const j = codes.indexOf(side)
    if (!places.has(p) || !fronts.has(front) || j < 0 || !count) continue
    line[j] += count
    stacks.set(p, j)
  }
  return { line: edges.size ? line : null, edges, stacks }
}

export function drawContacts(
  layer: Overlay,
  snap: Snapshot,
  page: FrontPage,
  sides: { color: string }[],
  events: Incident[],
): Contacts {
  const { ctx: c, repo } = layer,
    sample = page.row.samples[page.i]
  const { line, edges, stacks } = contactUnits(snap, sample.tracks ?? [page.row.track], page.codes)
  const path = new Path2D()
  for (const edge of edges) {
    const pts = repo.atlas.borders[edge] ?? []
    for (let j = 0; j < pts.length; j += 4) {
      const a = layer.toScreen(pts[j], pts[j + 1]),
        b = layer.toScreen(pts[j + 2], pts[j + 3])
      if (Math.abs(a.x - b.x) > layer.w) continue
      path.moveTo(a.x, a.y)
      path.lineTo(b.x, b.y)
    }
  }
  c.save()
  c.lineCap = 'round'
  c.strokeStyle = '#222d39'
  c.lineWidth = 4
  c.stroke(path)
  c.strokeStyle = '#fff0af'
  c.lineWidth = 2
  c.stroke(path)
  for (const [p, j] of stacks) {
    const { x, y } = layer.project(p)
    c.fillStyle = '#fffef6'
    c.fillRect(x - 3.5, y - 3.5, 7, 7)
    c.fillStyle = sides[j].color
    c.fillRect(x - 2.5, y - 2.5, 5, 5)
  }
  let rings = 0,
    cutOff = 0
  for (const e of events) {
    if (e.start > sample.n) continue
    const ring = e.type === 'ring' && sample.n >= (e.ringStart ?? e.sample.frame)
    if (ring) rings++
    else cutOff++
    const { x, y } = layer.project(e.origin ?? e.sample.province)
    const live = e.end >= sample.n,
      size = live ? 10 : 5
    c.beginPath()
    c.arc(x, y, size, 0, 2 * Math.PI)
    c.fillStyle = ring ? '#ad3521' : '#ae6205'
    c.fill()
    c.strokeStyle = '#fff6dd'
    c.lineWidth = 1.8
    c.stroke()
    c.beginPath()
    c.moveTo(x - size / 2, y - size / 2)
    c.lineTo(x + size / 2, y + size / 2)
    c.moveTo(x - size / 2, y + size / 2)
    c.lineTo(x + size / 2, y - size / 2)
    c.stroke()
    layer.marks.push({ x, y, w: size * 2, h: size * 2 })
  }
  c.restore()
  return { line, rings, cutOff }
}
