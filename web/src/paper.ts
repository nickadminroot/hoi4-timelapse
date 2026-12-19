import { clamp, lerp } from './data'
import type { Front, Moment, Point, Replay, Snapshot } from './data'
import type { Mark, Overlay } from './overlay'

export type Tilt = { u: number; v: number; w: number; h: number }
type Line = Point & { angle: number; dx: number; dy: number; span: number; main: Front['edges'] }
type Location = Point & { angle: number; size: number }
function onSide(repo: Replay, s: Snapshot, side: string, x: number, y: number) {
  const { w, ids } = repo.raster,
    id = ids[Math.floor(y) * w + (((Math.floor(x) % w) + w) % w)]
  return s.data.nations[repo.codes[s.controller[id]]]?.[0] === side
}
const font = (size: number) => `740 ${size}px "Manrope Variable", sans-serif`
const cache = new WeakMap<Front, Map<string, Location & { zoom: number; digits: number }>>()

// Work in map coordinates at each observed date. Tween the two solutions
// instead of re-running the discrete placement search while a front moves.
function locate(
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
  if (prev && prev.zoom === zoom && prev.digits === digits) return prev
  const { w } = repo.raster,
    owns = (x: number, y: number) => onSide(repo, s, side, x, y)
  // Orient the fitted line by the order of the provinces on each contact.
  // Keep almost vertical labels reading in the same direction on both sides.
  const angle = g.angle < -0.44 * Math.PI ? g.angle + Math.PI : g.angle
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
    for (const distance of [1.15, 1.55, 2, 2.55, 3.2, 4, 5]) {
      const normal = (sign * distance * fs) / zoom
      for (const step of [0, 0.65, -0.65, 1.3, -1.3, 2, -2, 3, -3]) {
        const shift = (step * fs) / zoom
        test(
          g.x - v * normal + u * shift,
          g.y + u * normal + v * shift,
          fs,
          base + (distance - 1.15) + Math.abs(step) * 1.15,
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

type Figure = Mark & { text: string; angle: number; size: number; tilt: Tilt; stretch: number }
function figure(
  view: Overlay,
  f: Front,
  side: string,
  x: number,
  y: number,
  size: number,
  angle: number,
  amount: number,
  stretch = 1,
): Figure {
  const text = Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const u = Math.cos(angle),
    v = Math.sin(angle),
    c = view.ctx
  c.font = font(size)
  const tw = c.measureText(text).width * stretch + 5,
    th = size + 3
  return {
    x,
    y,
    angle,
    text,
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
function place(view: Overlay, s: Snapshot, f: Front, side: string, g: Line, amount: number) {
  const {
      repo,
      cam: { scale: zoom },
    } = view,
    n = Math.round(amount).toString().length
  const p = locate(repo, s, f, g, side, zoom, n + 0.45 * Math.floor((n - 1) / 3))
  const { x, y } = view.toScreen(p.x, p.y),
    { size, angle } = p
  const box = figure(view, f, side, x, y, size, angle, amount),
    { u, v, w } = box.tilt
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
  if (fits && inside(0, 0, 0)) {
    for (const width of [0.87, 0.74, 0.67]) {
      const fs = width < 0.7 ? Math.max(10, size * 0.82) : size,
        compact = figure(view, f, side, x, y, fs, angle, amount, width)
      for (const offset of [0, 0.2, -0.2, 0.4, -0.4])
        for (const shift of [0, 0.15, -0.15, 0.32, -0.32, 0.5, -0.5, 1, -1]) {
          const ox = (u * shift - v * offset) * size,
            oy = (v * shift + u * offset) * size
          compact.x = x + ox
          compact.y = y + oy
          if (
            view.fits(compact, 3) &&
            [0, -0.4, 0.4, -0.2, 0.2].every((t) => inside(ox, oy, (t * compact.tilt.w) / w))
          )
            return compact
        }
    }
    return figure(view, f, side, x, y, Math.max(10, size * 0.82), angle, amount, 0.74)
  }
}

// Solve collisions at the two saved dates independently. If the order by
// length changes, a shorter front must not shove another label mid-tween.
export function paperFronts(
  view: Overlay,
  m: Moment,
  rows: Front[],
  selected: (f: Front) => boolean,
  geometry: (repo: Replay, f: Front) => Line,
  amount: (s: Snapshot, f: Front, side: string) => number,
) {
  const layout = (s: Snapshot) => {
    const pads = view.marks.length,
      labels = new Map<string, { amount: number; box?: Figure }>()
    const score = (f: Front) => f.length + Number(selected(f)) * 20000
    for (const f of [...s.data.fronts].sort((a, b) => score(b) - score(a))) {
      const g = geometry(view.repo, f),
        span = g.span * view.cam.scale,
        p = view.toScreen(g.x, g.y)
      const visible =
        view.contains(p.x, p.y, Math.min(span * 0.38, 130)) &&
        (selected(f) || span >= (view.cam.scale < 0.55 ? 48 : 24))
      for (const side of [f.a, f.b]) {
        const n = amount(s, f, side)
        if (n < 0.5) continue
        const box = visible ? place(view, s, f, side, g, n) : undefined
        labels.set(`${f.track}/${side}`, { amount: n, box })
        if (box) view.marks.push(box)
      }
    }
    view.marks.length = pads
    return labels
  }
  const left = layout(m.left),
    right = m.t ? layout(m.right) : left
  for (const f of rows)
    for (const side of [f.a, f.b]) {
      const key = `${f.track}/${side}`,
        a = left.get(key),
        b = right.get(key)
      const p = a?.box || b?.box,
        q = b?.box || p
      if (!p || !q) continue
      const next = m.right.tracks.get(f.track),
        changed = next && next.a !== side && next.b !== side
      const n = changed ? a?.amount || 0 : lerp(a?.amount || 0, b?.amount || 0, m.t)
      let alpha = a?.box ? (b?.box || changed ? 1 : 1 - m.t) : m.t
      // A fitted axis has two equivalent directions. Take the shorter turn,
      // fading the glyphs at the instant the direction of reading flips.
      const turn = Math.round((q.angle - p.angle) / Math.PI) * Math.PI
      if (turn) alpha *= clamp(Math.abs(m.t - 0.5) * 6, 0, 1)
      if (n < 0.5 || alpha < 0.01) continue
      const angle = lerp(p.angle, q.angle - turn, m.t) + (m.t > 0.5 ? turn : 0)
      const { cam, repo } = view,
        world = repo.raster.w * cam.scale
      const dx = q.x - p.x - world * Math.round((q.x - p.x) / world)
      const x = p.x + m.t * dx,
        y = lerp(p.y, q.y, m.t)
      const box = m.t
        ? figure(view, f, side, x, y, lerp(p.size, q.size, m.t), angle, n, lerp(p.stretch, q.stretch, m.t))
        : p
      if (m.t) {
        if (!view.fits(box, 1)) continue
        // A disappearing pocket can move the anchor across the sea or a third
        // country. Fade at the shore rather than assigning troops to a neutral.
        const wx = cam.x + (x - view.w * 0.5) / cam.scale,
          wy = cam.y + (y - view.h * 0.5) / cam.scale
        let coverage = 0
        for (const offset of [0, -0.2, 0.2, -0.4, 0.4]) {
          const distance = (offset * box.tilt.w) / cam.scale
          const a = wx + box.tilt.u * distance,
            b = wy + box.tilt.v * distance
          if (onSide(repo, m.left, side, a, b) || onSide(repo, m.right, side, a, b)) coverage++
          else if (offset === 0) break
        }
        if (!coverage) continue
        alpha *= Math.min(1, 0.25 * coverage)
      }
      view.marks.push(box)
      drawNumber(view.ctx, box, alpha, selected(f))
    }
}
function drawNumber(c: CanvasRenderingContext2D, box: Figure, alpha: number, selected: boolean) {
  c.save()
  c.globalAlpha = alpha
  c.translate(box.x, box.y)
  c.rotate(box.angle)
  c.scale(box.stretch, 1)
  c.font = font(box.size)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  const transform = c.getTransform(),
    px = box.size * Math.hypot(transform.c, transform.d)
  c.shadowColor = '#211c16a8'
  c.shadowBlur = px * 0.18
  c.shadowOffsetY = px * 0.065
  c.strokeStyle = selected ? '#54321893' : '#322c2538'
  c.lineWidth = box.size * (selected ? 0.135 : 0.085)
  c.strokeText(box.text, 0, 0)
  c.shadowColor = 'transparent'
  c.fillStyle = '#fff'
  c.fillText(box.text, 0, 0)
  c.restore()
}
