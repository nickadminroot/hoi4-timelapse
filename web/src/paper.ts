import { frontSize, stats, type Stat } from './frontStats'
import { drawLine, statLine, type StatLine } from './statLine'
import { clamp, empty, lerp } from './data'
import type { Counts, Front, Moment, Options, Point, Replay, Snapshot } from './data'
import type { Mark, Overlay } from './overlay'
import { motionWindow, trajectory, tiltAt } from './paperMotion'

export type Tilt = { u: number; v: number; w: number; h: number }
type Line = Point & { angle: number; dx: number; dy: number; span: number; main: Front['edges'] }
type Location = Point & { angle: number; size: number }
function onSide(repo: Replay, s: Snapshot, side: string, x: number, y: number) {
  const { w, ids } = repo.raster,
    id = ids[Math.floor(y) * w + (((Math.floor(x) % w) + w) % w)]
  const tag = repo.codes[s.controller[id]]
  return (s.localSides?.get(tag) ?? s.data.nations[tag]?.[0]) === side
}
const cache = new WeakMap<Front, Map<string, Location & { zoom: number; digits: number }>>()

// Only search discrete placements at observed dates, in map coordinates.
export function locateFigure(
  repo: Replay,
  s: Snapshot,
  f: Front,
  g: Line,
  side: string,
  zoom: number,
  digits: number,
): Location {
  let labels = cache.get(f)
  if (!labels) {
    labels = new Map()
    cache.set(f, labels)
  }
  const prev = labels.get(side)
  if (prev && prev.zoom === zoom && prev.digits === digits && prev.angle === g.angle) return prev
  const { w } = repo.raster,
    owns = (x: number, y: number) => onSide(repo, s, side, x, y)
  // Orient the fitted line by the order of the provinces on each contact.
  const angle = g.angle
  const u = Math.cos(angle),
    v = Math.sin(angle)
  const sign = (u * g.dy - v * g.dx < 0 ? -1 : 1) * (side === f.a ? 1 : -1)
  const size = clamp(11 + 0.55 * Math.sqrt(g.span * zoom) + 3 * Math.log2(zoom), 13, 44)
  let best: Location = { x: g.x, y: g.y, angle, size },
    cost = Infinity
  // Sample the footprint, favouring the centre and penalising digits that
  // cross into water, a neutral country or the territory of the opponent.
  const test = (x: number, y: number, fs: number, penalty: number) => {
    if (penalty >= cost || !owns(x, y)) return
    const em = fs / zoom,
      half = (digits * 0.326 + 0.21) * em
    for (let i = -6; i <= 6; i++) {
      const along = i / 6
      const a = x + along * half * u,
        b = y + along * half * v
      if (!owns(a, b)) penalty += 4
      if (!owns(a + v * 0.54 * em, b - u * 0.54 * em)) penalty += 1.8
      if (!owns(a - v * 0.54 * em, b + u * 0.54 * em)) penalty += 1.8
      if (penalty >= cost) return
    }
    best = { x, y, angle, size: fs }
    cost = penalty
  }
  for (const ratio of [1, 0.84, 0.7]) {
    const fs = Math.max(12, size * ratio),
      base = (1 - fs / size) * 16
    if (base >= cost) break
    for (const distance of [1.95, 2.35, 2.8, 3.4, 4, 5, 1.5, 1.15, 0.6, 0, -0.6, -1.15]) {
      const normal = (sign * distance * fs) / zoom
      for (const step of [0, 0.65, -0.65, 1.3, -1.3, 2, -2, 3, -3]) {
        const shift = (step * fs) / zoom
        test(
          g.x - v * normal + u * shift,
          g.y + u * normal + v * shift,
          fs,
          base + Math.abs(distance - 1.95) + Math.abs(step) * 1.6,
        )
      }
    }
    if (fs === 12) break
  }
  // A small pocket or a narrow isthmus may have no room along the normal.
  // In that case anchor the figure to a province bordering the main section.
  if (cost > 8)
    for (const [, a, b] of g.main) {
      const [, x, y] = repo.prov[side === f.a ? a : b],
        xx = x + w * Math.round((g.x - x) / w)
      const fs = Math.max(12, size * 0.77),
        penalty = 7 + (Math.hypot(g.x - xx, g.y - y) * zoom) / size
      test(xx + 0.5, y + 0.5, fs, penalty)
      if (cost > 12)
        for (const step of [-1, 1]) {
          test(xx + (u * step * fs) / zoom, y + (v * step * fs) / zoom, fs, penalty + 1)
          test(xx - (v * step * fs) / zoom, y + (u * step * fs) / zoom, fs, penalty + 1)
        }
    }
  labels.set(side, { ...best, zoom, digits })
  return best
}

type Figure = Mark & {
  main: StatLine
  detail?: StatLine
  detailSize: number
  expansion: number
  normal?: number
  angle: number
  size: number
  tilt: Tilt
  stretch: number
}
function figure(
  view: Overlay,
  f: Front,
  side: string,
  x: number,
  y: number,
  size: number,
  angle: number,
  cells: Stat[],
  compact: boolean,
  expansion: number,
  stretch = 1,
): Figure {
  // Roboto Condensed has tabular figures in canvas. Measure at a fixed
  // size and scale the entire line so fractional zoom and changing totals
  // cannot round the advances, icon or spacing differently on each frame.
  const value = (compact ? cells[0].short : cells[0].exact).replace(/[\u202f\u00a0 ](?=\d{3}(?:\D|$))/g, '.')
  const main = statLine(view, [{ ...cells[0], exact: value }], 32, {
    compact: false,
    main: true,
    plain: cells[0].key === 'soldiers',
  })
  main.paper = true
  const detail =
    expansion && cells.length > 1 ? statLine(view, cells.slice(1), 16, { paper: true }) : undefined
  const detailSize = clamp(size * 0.62, 13, 20)
  const u = Math.cos(angle),
    v = Math.sin(angle)
  const tw =
      Math.max(
        ((main.width * size) / main.size) * 1.1,
        detail ? (detail.width * detailSize) / detail.size : 0,
      ) *
        stretch +
      5,
    th = size + 3 + (detail ? (detailSize + 4) * expansion : 0)
  return {
    x,
    y,
    angle,
    main,
    detail,
    detailSize,
    expansion,
    stats: cells,
    size,
    stretch,
    w: Math.abs(u) * tw + Math.abs(v) * th,
    h: Math.abs(v) * tw + Math.abs(u) * th,
    tilt: { u, v, w: tw, h: th },
    sel: { kind: 'front', track: f.track },
    type: 'front',
    tag: side,
  }
}
function place(
  view: Overlay,
  s: Snapshot,
  f: Front,
  side: string,
  g: Line,
  cells: Stat[],
  compact: boolean,
  large: boolean,
) {
  const {
    repo,
    cam: { scale: zoom },
  } = view
  const n = (compact ? cells[0].short : cells[0].exact).replace(/[\u202f\u00a0 ]/g, '').length
  const p = locateFigure(repo, s, f, g, side, zoom, n + 1.25 + 0.45 * Math.floor((n - 1) / 3))
  const { x, y } = view.toScreen(p.x, p.y),
    { size, angle } = p
  const box = figure(view, f, side, x, y, size, angle, cells, compact, 0),
    { u, v, w } = box.tilt
  // Check both rows against the territory of the same side. Prefer a single
  // number over moving the totals far from a pocket just to fit the details.
  if (large && cells.length > 1 && size >= 16) {
    for (const ratio of [1, 0.86]) {
      const full = figure(view, f, side, x, y, size * ratio, angle, cells, compact, 1, ratio === 1 ? 1 : 0.92)
      for (const normal of [0, 0.85, -0.85, 1.7, -1.7, 2.55, -2.55, 3.4, -3.4]) {
        for (const along of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
          const ox = (along * u - normal * v) * size,
            oy = (along * v + normal * u) * size
          full.x = x + ox
          full.y = y + oy
          if (!view.fits(full, 4)) continue
          if (
            [-0.4, 0, 0.4].every((d) =>
              [-0.47, -0.25, 0, 0.25, 0.47].every((k) =>
                onSide(
                  repo,
                  s,
                  side,
                  p.x + (ox + k * u * full.tilt.w - d * v * full.tilt.h) / zoom,
                  p.y + (oy + k * v * full.tilt.w + d * u * full.tilt.h) / zoom,
                ),
              ),
            )
          )
            return full
        }
      }
    }
  }
  // A panel, the viewport or a nearby label can cover the best anchor.
  // Search along the front first. On tiny islands only the centre may fit.
  const fits = view.fits(box, 3)
  const inside = (ox: number, oy: number, t: number) =>
    onSide(repo, s, side, p.x + (ox + t * u * w) / zoom, p.y + (oy + t * v * w) / zoom)
  const footprint = (ox: number, oy: number) =>
    [0, -0.4, 0.4, -0.2, 0.2, -0.47, 0.47].every((k) => inside(ox, oy, k))
  if (fits && footprint(0, 0)) return box
  for (const normal of [0, 1.25, -1.25, 2.5, -2.5])
    for (const along of [0, 1, -1, 2, -2, 3, -3]) {
      const ox = (along * u - normal * v) * size,
        oy = (along * v + normal * u) * size
      box.x = x + ox
      box.y = y + oy
      if (view.fits(box, 3) && footprint(ox, oy)) return box
    }
  // At world scale a whole pocket can be narrower than a single word.
  // Keep the centre in the pocket and condense the digits before giving up.
  if (inside(0, 0, 0)) {
    for (const width of [0.87, 0.74, 0.67]) {
      const fs = width < 0.7 ? Math.max(10, size * 0.82) : size,
        condensed = figure(view, f, side, x, y, fs, angle, cells, compact, 0, width)
      for (const offset of [0, 0.2, -0.2, 0.4, -0.4])
        for (const shift of [0, 0.15, -0.15, 0.32, -0.32, 0.5, -0.5, 1, -1]) {
          const ox = (u * shift - v * offset) * size,
            oy = (v * shift + u * offset) * size
          condensed.x = x + ox
          condensed.y = y + oy
          if (
            view.fits(condensed, 3) &&
            [0, -0.4, 0.4, -0.2, 0.2].every((t) => inside(ox, oy, (t * condensed.tilt.w) / w))
          )
            return condensed
        }
    }
    const last = figure(view, f, side, x, y, Math.max(10, size * 0.82), angle, cells, compact, 0, 0.74)
    if (view.fits(last, 3)) return last
  }
}

type Layout = Map<string, { n: Counts; box?: Figure }>
const layouts = new WeakMap<Overlay, WeakMap<Snapshot, { key: string; labels: Layout }>>()

// Solve collisions once per observed date. Keep only the latest viewport
// per save, and let the replay evict its snapshots normally.
export function paperFronts(
  view: Overlay,
  m: Moment,
  rows: Front[],
  selected: (f: Front) => boolean,
  geometry: (repo: Replay, f: Front) => Line,
  section: (f: Front) => Front,
  totals: (s: Snapshot, f: Front, side: string) => Counts,
  o: Options,
) {
  const { cam, repo } = view
  const marks = view.marks
  const pads = marks.filter((m) => m.episode == null)
  const padCount = pads.length
  const settings = JSON.stringify([
    cam.x,
    cam.y,
    cam.scale,
    view.w,
    view.h,
    pads,
    repo.radius,
    o.filter,
    o.counter,
    o.extra,
    o.compact,
    o.frontScope,
  ])
  let cache = layouts.get(view)
  if (!cache) layouts.set(view, (cache = new WeakMap()))
  const layout = (s: Snapshot) => {
    const key = settings + '/' + s.data.fronts.find(selected)?.track
    const hit = cache.get(s)
    if (hit?.key === key) return hit.labels
    view.marks = [...pads]
    const labels: Layout = new Map()
    const score = (f: Front) => f.length + Number(selected(f)) * 20000
    for (const f of [...s.data.fronts].sort((a, b) => score(b) - score(a))) {
      const local = section(f),
        g = geometry(repo, local),
        span = g.span * view.cam.scale,
        p = view.toScreen(g.x, g.y)
      const size = frontSize(o, span, selected(f), view.cam.scale)
      const visible = size && view.contains(p.x, p.y, Math.min(span * 0.38, 130))
      // A partial archive may lack the orientation history. Keep labels
      // horizontal there instead of interpolating raw axes across ±90°.
      const line = visible ? { ...g, angle: view.labelTilts(f.track).get(s.i) ?? 0 } : g
      for (const side of [f.a, f.b]) {
        const n = totals(s, f, side)
        if (!n.divisions && !n.planes) continue
        const box = visible
          ? place(view, s, local, side, line, stats(o, n), o.compact, size === 'large')
          : undefined
        labels.set(`${f.track}/${side}`, { n, box })
        if (box) {
          const { u, v } = box.tilt
          box.normal = Math.sign((box.y - p.y) * u - (box.x - p.x) * v)
          view.marks.push(box)
        }
      }
    }
    cache.set(s, { key, labels })
    return labels
  }
  const snapshots = motionWindow(repo, m)
  const frames = snapshots.map((s) => s && layout(s))
  view.marks = pads
  for (const f of rows) {
    const next = m.right.tracks.get(f.track)
    const sides = next && next !== f ? new Set([f.a, f.b, next.a, next.b]) : [f.a, f.b]
    let tilt: number | undefined
    for (const side of sides) {
      const key = `${f.track}/${side}`
      const a = frames[3]?.get(key),
        b = frames[4]?.get(key)
      const p = a?.box,
        q = b?.box
      const alpha = p ? (q ? 1 : 1 - m.t) : q ? m.t : 0
      if (alpha < 0.01) continue
      tilt ??= tiltAt(view.labelTilts(f.track), snapshots, repo.clock, m)
      const pose = trajectory(
        frames.map((labels) => labels?.get(key)?.box),
        repo.clock,
        m,
        repo.raster.w * cam.scale,
        tilt,
      )
      // Positions use the neighbourhood, numbers only the two observations.
      // A change of party on the same front is not a drop in strength to zero.
      const previous = m.left.tracks.get(f.track)
      const entered = previous && previous.a !== side && previous.b !== side
      const left = next && next.a !== side && next.b !== side
      const cells = stats(o, (entered ? b : a)?.n || empty, (left ? a : b)?.n || empty, m.t)
      const expansion = lerp(p?.expansion ?? q!.expansion, q?.expansion ?? p!.expansion, m.t)
      const box = figure(
        view,
        f,
        side,
        pose.x,
        pose.y,
        pose.size,
        pose.angle,
        cells,
        o.compact,
        expansion,
        pose.stretch,
      )
      if (!view.fits(box, 1)) continue
      // Keep a coast or a small notch under one glyph from blinking the
      // whole number. A route through open water must still disappear.
      const wx = cam.x + (box.x - view.w / 2) / cam.scale,
        wy = cam.y + (box.y - view.h / 2) / cam.scale
      let coverage = 0
      for (const k of [0, -0.2, 0.2, -0.4, 0.4]) {
        const d = (k * box.tilt.w) / cam.scale
        const x = wx + d * box.tilt.u,
          y = wy + d * box.tilt.v
        if (onSide(repo, m.left, side, x, y) || onSide(repo, m.right, side, x, y)) coverage++
      }
      if (!coverage) continue
      view.marks.push(box)
      drawNumber(view, box, alpha * Math.min(1, coverage / 3), selected(f))
    }
  }
  marks.push(...pads.slice(padCount))
  view.marks = marks
}
function drawNumber(view: Overlay, box: Figure, alpha: number, selected: boolean) {
  const c = view.ctx
  c.save()
  c.globalAlpha = alpha
  c.translate(box.x, box.y)
  c.rotate(box.angle)
  c.scale(box.stretch, 1)
  const transform = c.getTransform(),
    px = box.size * Math.hypot(transform.c, transform.d)
  c.shadowBlur = px * (selected ? 0.21 : 0.17)
  c.shadowOffsetY = px * 0.065
  c.save()
  const scale = box.size / box.main.size
  c.translate(0, box.detail ? -((box.detailSize + 4) * box.expansion) / 2 : 0)
  c.scale(scale * 1.1, scale)
  drawLine(view, box.main, 0, 0, '#fff')
  c.restore()
  if (box.detail) {
    c.shadowBlur = px * 0.1
    c.shadowOffsetY = 1
    c.globalAlpha = alpha * box.expansion
    c.translate(0, (box.size + 4) / 2)
    c.scale(box.detailSize / box.detail.size, box.detailSize / box.detail.size)
    drawLine(view, box.detail, 0, 0, '#fff9e8')
  }
  c.restore()
}
