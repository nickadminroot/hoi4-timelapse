import { msg } from './i18n'
import { episodeLabels } from './episodeLabels'
import { drawRivers } from './rivers'
import { abbreviated, clamp, empty, equipment, fmt, lerp, mixTotals } from './data'
import type { Camera, Front, Moment, Occurrence, Options, Point, Replay, Selection, Snapshot } from './data'
import { color, include, hex, pigment, tint } from './style'
import { paperFronts, type Tilt } from './paper'
import { trackTilts } from './paperMotion'
import { stats, DIVISION_ZOOM, frontSize, showStrength, frontLenses, type Stat } from './frontStats'
import { drawLine, statLine, type StatLine } from './statLine'
import { worldX } from './renderer'
import { signs, type Sign } from './symbols'

export type RoutePoint = { frame: number; province: number; tag: string }
export type Path = { kind: string; points: RoutePoint[]; first: number; last: number; name: string }
const font = '"Manrope Variable", sans-serif',
  digits = '"Roboto Condensed Variable", sans-serif'
const printedInk = (repo: Replay, code: string, s: Snapshot) =>
  hex(tint(pigment(repo, code, s), 0x111416, 0.51))
const icons = Object.fromEntries(Object.entries(signs).map(([k, v]) => [k, new Path2D(v)])) as Record<
  Sign,
  Path2D
>
const delta = (x: number, c: number, w: number) => x - c - w * Math.round((x - c) / w)
export type Mark = {
  x: number
  y: number
  w: number
  h: number
  sel?: Selection
  type?: string
  tag?: string
  episode?: number
  stats?: Stat[]
  tilt?: Tilt
}
// The screen-aligned bounds reject most collisions. Also project onto the
// text axes: empty corners between two rotated figures must remain clickable.
function onAxes(a: Mark, b: Mark, gap: number) {
  if (!a.tilt) return true
  const { u, v, w, h } = a.tilt,
    dx = b.x - a.x,
    dy = b.y - a.y,
    t = b.tilt
  const cos = t ? Math.abs(u * t.u + v * t.v) : Math.abs(u),
    sin = t ? Math.abs(v * t.u - u * t.v) : Math.abs(v)
  const bw = t?.w ?? b.w,
    bh = t?.h ?? b.h
  return (
    Math.abs(u * dx + v * dy) < (w + bw * cos + bh * sin) / 2 + gap &&
    Math.abs(u * dy - v * dx) < (h + bh * cos + bw * sin) / 2 + gap
  )
}
const overlaps = (a: Mark, b: Mark, gap = 0) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap &&
  Math.abs(a.y - b.y) < (a.h + b.h) / 2 + gap &&
  onAxes(a, b, gap) &&
  onAxes(b, a, gap)
export const arrow = (repo: Replay, p: number, q: number, t: number) => {
  const a = repo.prov[p],
    b = repo.prov[q]
  if (!a && !b) return
  const width = repo.raster.w
  if (!a || !b || p === q) return { x: (a || b)[1], y: (a || b)[2] }
  return { x: worldX(a[1] + delta(b[1], a[1], width) * t, width), y: lerp(a[2], b[2], t) }
}
export function pathPos(repo: Replay, m: Moment, path: Path) {
  const p = path.points[m.left.stamp.frame - path.first],
    q = path.points[m.right.stamp.frame - path.first]
  if (!p) return
  return arrow(repo, p.province, q?.province || p.province, m.t)
}
// Representative point and normal computed from ordered sides of the actual contact.
type Contact = Pick<Front, 'edges'>
const geoms = new WeakMap<Contact, Geometry>()
type Geometry = Point & {
  dx: number
  dy: number
  span: number
  angle: number
  extent: number
  main: Front['edges']
}
// Each atlas edge is a connected contact between two provinces. Rejoin at
// shared vertices only, so a pocket touching the same province by a second
// edge cannot pull the label away from the principal line.
function longest(repo: Replay, edges: Front['edges']) {
  const w = repo.raster.w,
    parent = edges.map((_, i) => i),
    lengths = edges.map(() => 0),
    vertex = new Map<number, number>()
  const root = (i: number) => {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  for (const [i, [e]] of edges.entries()) {
    const a = repo.atlas.borders[e] || []
    for (let j = 0; j < a.length; j += 2) {
      const key = (a[j] % w) + w * a[j + 1],
        k = vertex.get(key)
      if (k === undefined) vertex.set(key, i)
      else parent[root(k)] = root(i)
      if (j % 4 === 0) lengths[i] += Math.abs(a[j + 2] - a[j]) + Math.abs(a[j + 3] - a[j + 1])
    }
  }
  const totals = new Float64Array(edges.length)
  for (const [i, length] of lengths.entries()) totals[root(i)] += length
  let largest = 0
  for (let i = 1; i < edges.length; i++) if (totals[i] > totals[largest]) largest = i
  return totals[largest] ? edges.filter((_, i) => root(i) === largest) : edges
}
type Section = { x: number; y: number; sx: number; sy: number; dx: number; dy: number }
// A continent-wide front may only have one arm in the shot. Fit that
// section's direction, retaining the original track and the *whole* total.
// Use the same camera for all samples so panning doesn't create momentum.
export function visibleSection(repo: Replay, f: Front, cam: Camera, w: number, h: number) {
  const main = frontCenter(repo, f),
    width = repo.raster.w
  const inside = (x: number, y: number, ratio: number) =>
    Math.abs(delta(x, cam.x, width)) * cam.scale < w * ratio && Math.abs(y - cam.y) * cam.scale < h * ratio
  if (inside(main.x, main.y, 0.33)) return f
  const edges = f.edges.filter(([, a, b]) => {
    const [, x, y] = repo.prov[a],
      [, u, v] = repo.prov[b]
    return inside(x + delta(u, x, width) * 0.5, (y + v) * 0.5, 0.39)
  })
  if (!edges.length || edges.length === f.edges.length) return f
  const local = { ...f, edges }
  frontCenter(repo, local, {
    x: cam.x,
    y: cam.y,
    sx: cam.scale / (w * 0.19),
    sy: cam.scale / (h * 0.21),
    dx: main.dx,
    dy: main.dy,
  })
  return local
}

export function frontCenter(repo: Replay, f: Contact, section?: Section) {
  if (geoms.has(f)) return geoms.get(f)!
  const main = section ? f.edges : longest(repo, f.edges),
    width = repo.raster.w,
    base = repo.prov[main[0][1]][1]
  const use = main.length === f.edges.length ? null : new Set(main)
  let xx = 0,
    yy = 0,
    xy = 0,
    left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  let x = 0,
    y = 0,
    dx = 0,
    dy = 0,
    minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    count = 0
  for (const edge of f.edges) {
    const [e, a, b] = edge,
      [, ax, ay] = repo.prov[a],
      [, bx, by] = repo.prov[b]
    const ddx = delta(ax, bx, width),
      ddy = ay - by,
      d = Math.hypot(ddx, ddy) || 1
    // An atlas being refreshed may not have every segment yet. A province
    // centre is an acceptable fallback anchor, never a segment to draw.
    const border = repo.atlas.borders[e],
      verts = border?.length ? border : [ax, ay, bx, by]
    for (let i = 0; i < verts.length; i += 4) {
      const x1 = base + delta(verts[i], base, width),
        x2 = base + delta(verts[i + 2], base, width),
        y1 = verts[i + 1],
        y2 = verts[i + 3]
      left = Math.min(left, x1, x2)
      right = Math.max(right, x1, x2)
      top = Math.min(top, y1, y2)
      bottom = Math.max(bottom, y1, y2)
      if (use && !use.has(edge)) continue
      minX = Math.min(minX, x1, x2)
      maxX = Math.max(maxX, x1, x2)
      minY = Math.min(minY, y1, y2)
      maxY = Math.max(maxY, y1, y2)
      let weight = Math.hypot(x1 - x2, y1 - y2) || 1
      if (section) {
        const ax = delta((x1 + x2) * 0.5, section.x, width) * section.sx,
          ay = ((y1 + y2) * 0.5 - section.y) * section.sy
        const alignment = (ddx * section.dx + ddy * section.dy) / d
        weight *= (0.03 + Math.max(0, alignment) ** 2) / (1 + (ax * ax + ay * ay) ** 2)
      }
      // Second moments along segments, independent of how they were split.
      xx += ((x1 * x1 + x1 * x2 + x2 * x2) * weight) / 3
      yy += ((y1 * y1 + y1 * y2 + y2 * y2) * weight) / 3
      xy += ((2 * x1 * y1 + x1 * y2 + x2 * y1 + 2 * x2 * y2) * weight) / 6
      x += (x1 + x2) * 0.5 * weight
      y += (y1 + y2) * 0.5 * weight
      dx += (ddx / d) * weight
      dy += (ddy / d) * weight
      count += weight
    }
  }
  x /= count
  y /= count
  const length = Math.hypot(dx, dy)
  if (length / count < 0.095) {
    dx = maxX - minX > maxY - minY ? 0 : -1
    dy = dx ? 0 : -1
  } else {
    dx /= length
    dy /= length
  }
  const angle = 0.5 * Math.atan2(2 * (xy / count - x * y), xx / count - x * x - (yy / count - y * y))
  if (section) {
    // Fit to one face of the line. On a bend, the weighted centre can
    // land inside the salient or even on the other side of the front.
    const u = Math.cos(angle),
      v = Math.sin(angle),
      sign = u * section.dy - v * section.dx < 0 ? -1 : 1
    let normal = 0,
      along = 0,
      total = 0
    for (const [, a, b] of main) {
      const [, ax, ay] = repo.prov[a],
        [, bx, by] = repo.prov[b],
        xx = delta(ax, bx, width),
        yy = ay - by
      const facing = (sign * (yy * u - xx * v)) / Math.max(0.01, Math.hypot(xx, yy))
      if (facing < 0.2) continue
      const h = delta(bx + xx * 0.5, x, width),
        k = by + yy * 0.5 - y
      const d = h * u + k * v,
        l = k * u - h * v
      // Prefer the contacts half a viewport radius towards the opposing
      // side. A minor bend of the bank then cannot select the return arm.
      const r2 = (d * section.sx * 1.8) ** 2 + (l * section.sy * 1.4 + sign * 1.3) ** 2
      const weight = facing ** 2 / (0.6 + r2) ** 2
      normal += l * weight
      along += d * weight
      total += weight
    }
    if (total > 0.1) {
      x += (along * u - normal * v) / total
      y += (normal * u + along * v) / total
      dx = -v * sign
      dy = u * sign
    }
  }
  const extent = Math.hypot(Math.max(x - left, right - x), Math.max(y - top, bottom - y))
  const result = {
    x,
    y,
    dx,
    dy,
    span: section
      ? Math.min(Math.hypot(maxX - minX, maxY - minY), 1 / section.sx)
      : Math.hypot(maxX - minX, maxY - minY),
    angle,
    extent,
    main,
  }
  geoms.set(f, result)
  return result
}
export function regionName(repo: Replay, id: number) {
  const k = repo.labels.zone?.[id]
  return (k && repo.labels.regions?.[k]) || ''
}
function sumFiltered(repo: Replay, s: Snapshot, f: Front | undefined, side: string, filter: string) {
  if (!f) return empty
  if (!filter || filter === side) return f.totals[side] || empty
  const a = { ...empty }
  for (const u of s.data.stacks)
    if (u[1] === filter && u[2] === side && u[3] === f.id) {
      a.divisions += u[4]
      a.soldiers += u[5]
      a.required += u[6]
      a.tanks += u[7]
      a.field_artillery += u[8]
      a.wings += u[9]
      a.planes += u[10]
      equipment(a, u[14], repo.series.groundKeys)
      equipment(a, u[15], repo.series.airKeys)
    }
  return a
}
export function inProvince(s: Snapshot, id: number, filter = '') {
  const a = { ...empty, ships: 0, sailors: 0 }
  for (const u of s.units.get(id) || []) {
    if (!include(filter, u[1], u[2])) continue
    a.divisions += u[4]
    a.soldiers += u[5]
    a.required += u[6]
    a.tanks += u[7]
    a.field_artillery += u[8]
    a.wings += u[9]
    a.planes += u[10]
    a.ships += u[11]
    a.sailors += u[12]
  }
  return a
}
export function atProvince(m: Moment, id: number, filter = '') {
  const a = inProvince(m.left, id, filter)
  if (!m.t) return a
  const b = inProvince(m.right, id, filter)
  return {
    ...mixTotals(a, b, m.t),
    ships: lerp(a.ships, b.ships, m.t),
    sailors: lerp(a.sailors, b.sailors, m.t),
  }
}
const shortSide = (s: string) =>
  s
    .replace(msg.greaterEastAsianCoProsperitySphere, msg.coProsperitySphere)
    .replace(msg.chineseUnitedFront, msg.chineseFront)
const label = (s: string) => (s.length > 24 ? s.slice(0, 22) + '…' : s)
function trim(n: number) {
  return Math.round(n) > 9999 ? abbreviated(Math.round(n)) : fmt(n)
}
export class Overlay {
  ctx: CanvasRenderingContext2D
  w = 0
  h = 0
  cam!: Camera
  marks: Mark[] = []
  #countryCache = new WeakMap<Snapshot, Map<string, number[]>>()
  #cities: Map<number, string> = new Map()
  #flags = new Map<string, HTMLImageElement>()
  flag(tag: string, s: Snapshot) {
    const src = this.repo.flag(tag, s)
    if (!src) return
    let image = this.#flags.get(src)
    if (!image) {
      image = new Image()
      this.#flags.set(src, image)
      image.onload = this.repaint
      image.src = src
    }
    if (image.complete && image.naturalWidth) return image
  }
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly repo: Replay,
    readonly repaint: () => void,
  ) {
    this.ctx = canvas.getContext('2d')!
    for (const [id, name] of Object.entries(repo.labels.cities)) this.#cities.set(+id, name)
  }
  toScreen(x: number, y: number) {
    const { cam, w, h } = this
    return { x: delta(x, cam.x, this.repo.raster.w) * cam.scale + w / 2, y: (y - cam.y) * cam.scale + h / 2 }
  }
  project(id: number) {
    const [, x, y] = this.repo.prov[id]
    return this.toScreen(x + 0.5, y + 0.5)
  }
  find(x: number, y: number) {
    return this.marks.find((box) => box.sel && overlaps({ x, y, w: 2, h: 2 }, box))
  }
  contains(x: number, y: number, margin = 0) {
    return x >= -margin && y >= -margin && x <= this.w + margin && y <= this.h + margin
  }
  fits(box: Mark, margin = 4) {
    return (
      box.x >= box.w / 2 + margin &&
      box.y >= box.h / 2 + margin &&
      box.x + box.w / 2 <= this.w - margin &&
      box.y + box.h / 2 <= this.h - margin &&
      !this.marks.some((m) => overlaps(m, box, margin))
    )
  }
  icon(name: Sign, x: number, y: number, size: number, ink: string, halo = 0, outline = '#251f18a8') {
    const c = this.ctx
    c.save()
    c.translate(x - size * 0.5, y - (size * 10) / 24)
    c.scale(size / 24, size / 24)
    c.fillStyle = ink
    if (halo) {
      c.lineWidth = (halo * 24) / size
      c.lineJoin = 'round'
      c.strokeStyle = outline
      c.stroke(icons[name])
    }
    c.fill(icons[name])
    c.restore()
  }
  panel(m: Mark, fill: string, border: string, r = 4) {
    const c = this.ctx
    c.beginPath()
    c.roundRect(m.x - m.w / 2, m.y - m.h / 2, m.w, m.h, r)
    c.fillStyle = fill
    c.fill()
    c.strokeStyle = border
    c.lineWidth = 1
    c.stroke()
  }
  text(
    s: string,
    x: number,
    y: number,
    type: string,
    ink: string,
    align: CanvasTextAlign = 'center',
    halo = 0,
    space = 0,
    outline = '#07111cad',
  ) {
    const c = this.ctx
    c.font = type
    c.textAlign = align
    c.textBaseline = 'middle'
    c.letterSpacing = `${space}px`
    c.lineJoin = 'round'
    if (halo) {
      c.lineWidth = halo
      c.strokeStyle = outline
      c.strokeText(s, x, y)
    }
    c.fillStyle = ink
    c.fillText(s, x, y)
    if (space) c.letterSpacing = '0px'
  }
  // Country names use the largest visible contiguous horizontal run of the
  // controller, weighted by distance to its centre. No fixed country anchors.
  countries(s: Snapshot, o: Options) {
    const { repo, cam } = this,
      scale = cam.scale
    if (!o.labels || scale > 6.8) return
    const paper = o.theme === 'paper',
      ownership = o.lens === 'ownership'
    let groups = ownership ? undefined : this.#countryCache.get(s)
    if (!groups) {
      groups = new Map()
      for (const [id, , , state, , land] of repo.atlas.provinces) {
        if (!land || !state) continue
        const n = (ownership ? s.owner : s.controller)[id],
          code = repo.codes[n]
        if (!code) continue
        if (!groups.has(code)) groups.set(code, [])
        groups.get(code)!.push(id)
      }
      if (!ownership) this.#countryCache.set(s, groups)
    }
    const ordered = [...groups].sort((a, b) => b[1].length - a[1].length)
    for (const [code, ids] of ordered) {
      if (ids.length < 2 || !include(o.filter, code, s.data.nations[code]?.[0])) continue
      const pts: Point[] = []
      let mx = 0,
        my = 0
      for (const i of ids) {
        const p = this.project(i)
        if (this.contains(p.x, p.y, 35)) {
          mx += p.x
          my += p.y
          pts.push(p)
        }
      }
      const count = pts.length
      if (count < Math.max(3, 11 / scale)) continue
      mx /= count
      my /= count
      const name = repo.name(code, s).toUpperCase()
      if (name.length > 28 || !name) continue
      const weight = Math.min(1, (Math.sqrt(count) * scale ** 0.55) / 16)
      const size = Math.round(10 + weight * 8.5),
        sp = clamp(0.9 + weight * 3.2, 1, 4.5),
        width = (size * 0.66 + sp) * name.length
      const a = ownership ? s.owner : s.controller,
        tag = repo.index[code],
        r = repo.raster
      let best: Mark | undefined,
        score = Infinity
      for (const p of pts) {
        const cost = (p.x - mx) ** 2 + (p.y - my) ** 2 * 0.85
        if (cost >= score) continue
        const box: Mark = {
          ...p,
          w: width,
          h: size + 8,
          type: 'country',
          tag: code,
          sel: { kind: 'country', code },
        }
        if (!this.fits(box, 8)) continue
        let n = 0
        for (const u of [-0.4, -0.22, 0, 0.22, 0.4]) {
          const i =
            Math.floor(cam.y + (p.y - this.h * 0.5) / scale) * r.w +
            Math.floor(worldX(cam.x + (p.x + u * width - this.w * 0.5) / scale, r.w))
          if (a[r.ids[i]] === tag) n++
        }
        if (n < 3) continue
        const v = cost + (5 - n) * width ** 2 * 0.25
        if (v < score) {
          best = box
          score = v
        }
      }
      if (best) {
        this.marks.push(best)
        this.text(
          name,
          best.x,
          best.y,
          `800 ${size}px ${font}`,
          paper ? '#201f1cdc' : '#e1f1ffbc',
          'center',
          paper ? 2.1 : 2.5,
          sp,
          paper ? '#fff7e596' : undefined,
        )
      }
    }
  }
  cities(s: Snapshot, o: Options, major: boolean) {
    const {
      repo,
      ctx: c,
      cam: { scale: z },
    } = this
    if (!o.cities || z < 0.39) return
    const paper = o.theme === 'paper',
      cut =
        o.lens === 'victory'
          ? Math.max(0, 10 / z - 4)
          : z < 0.6
            ? 40
            : z < 0.88
              ? 25
              : z < 1.18
                ? 20
                : z < 1.7
                  ? 10
                  : z < 2.75
                    ? 5
                    : z < 4
                      ? 2
                      : z < 7
                        ? 1
                        : 0
    for (const id of repo.cities) {
      const vp = repo.labels.vp[id] || 0,
        capital = s.capitals.has(id),
        big = vp >= 30 || (capital && vp >= 10)
      if (major !== big || (!capital && vp < cut) || (z < 0.8 && vp < cut)) continue
      const { x, y } = this.project(id)
      if (!this.contains(x, y, 3)) continue
      const name = this.#cities.get(id)! + (o.lens === 'victory' && vp ? ` · ${vp}` : '')
      const size = big ? 13 : z > 5 ? 12 : 11,
        fw = big ? 800 : 650,
        style = `${fw} ${size}px ${font}`
      c.font = style
      const len = c.measureText(name).width + 6
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const tx = x + dx * (len / 2 + 5),
          ty = y + dy * 14
        const box: Mark = {
          x: (tx * len + x * 12) / (len + 12),
          y: ty,
          w: len + 12,
          h: 14,
          sel: { kind: 'province', id },
          type: 'city',
        }
        if (!this.fits(box, big ? 2 : 5) || this.marks.some((b) => overlaps(b, { x, y, w: 10, h: 10 })))
          continue
        this.marks.push(box)
        if (capital) {
          c.beginPath()
          c.arc(x, y, 6.7, 0, Math.PI * 2)
          c.fillStyle = paper ? '#39291b' : '#101922'
          c.fill()
          c.strokeStyle = paper ? '#fff8df' : '#ffc781'
          c.lineWidth = 1
          c.stroke()
          this.icon('star', x, y - 0.25, 10, '#ffda92')
        } else {
          c.beginPath()
          c.arc(x, y, big ? 3 : 2, 0, 2 * Math.PI)
          c.fillStyle = paper ? '#36251e' : '#e8f6ff'
          c.fill()
          c.lineWidth = 1.7
          c.strokeStyle = paper ? '#fff8df' : '#0d192c'
          c.stroke()
        }
        this.text(
          name,
          tx,
          ty,
          style,
          paper ? '#251e19' : big ? '#fffef4' : '#ecf4f8',
          'center',
          paper ? 2.7 : 3,
          0,
          paper ? '#fffae9d9' : undefined,
        )
        break
      }
    }
  }
  plaque(
    s: Snapshot,
    m: Mark,
    caption: string,
    main: StatLine,
    detail: StatLine | undefined,
    selected: boolean,
  ) {
    const { x, y, w, h } = m,
      c = this.ctx,
      ink = color(this.repo, m.tag!, s),
      left = x - w / 2,
      top = y - h / 2
    if (!main.main) {
      this.panel(m, '#071624e8', ink + 'ab', 4)
      drawLine(this, main, x, y, ink)
      return
    }
    c.save()
    c.shadowBlur = 14
    c.shadowOffsetY = 4
    c.shadowColor = '#0307107a'
    this.panel(m, '#081420ea', ink + (selected ? 'c0' : '88'), 7)
    c.restore()
    c.fillStyle = ink
    c.beginPath()
    c.roundRect(left + 10.5, top + 11.5, 6, 6, 1)
    c.fill()
    const family = `800 10.5px ${font}`
    c.font = family
    c.letterSpacing = '1px'
    const header = label(caption).toUpperCase()
    let count = header.length
    while (
      count > 1 &&
      c.measureText(count === header.length ? header : header.slice(0, count) + '…').width > w - 30
    )
      count--
    c.letterSpacing = '0px'
    this.text(
      count === header.length ? header : header.slice(0, count) + '…',
      left + 22,
      top + 14.5,
      family,
      ink,
      'left',
      0,
      1,
    )
    drawLine(this, main, left + 10 + main.width / 2, top + 40, ink)
    if (detail) drawLine(this, detail, left + 10 + detail.width / 2, top + h - 15, ink)
  }
  // Fit the text to the entire contact once. Panning or zooming still
  // selects a local anchor but cannot reverse the direction of reading.
  #tilts = new Map<number, Map<number, number>>()
  labelTilts(track: number) {
    let path = this.#tilts.get(track)
    if (!path) {
      path = trackTilts(this.repo, track, (edges) => frontCenter(this.repo, { edges }).angle)
      this.#tilts.set(track, path)
    }
    return path
  }
  fronts(m: Moment, sel: Selection, o: Options) {
    if (!showStrength(o, this.cam.scale)) return
    const { repo, cam } = this,
      l = m.left,
      r = m.right,
      paper = o.theme === 'paper'
    const selected = (f: Front) => sel.kind === 'front' && sel.track === f.track
    const rows = [...l.data.fronts, ...r.data.fronts.filter((f) => !l.tracks.has(f.track))]
    const score = (f: Front) => f.length + Number(selected(f)) * 20000
    rows.sort((a, b) => score(b) - score(a))
    if (paper)
      return paperFronts(
        this,
        m,
        rows,
        selected,
        frontCenter,
        (f) => visibleSection(repo, f, cam, this.w, this.h),
        (s, f, side) => sumFiltered(repo, s, f, side, o.filter),
        o,
      )
    for (const f of rows) {
      const a = l.tracks.get(f.track),
        b = r.tracks.get(f.track),
        alpha = a ? (b ? 1 : 1 - m.t) : m.t
      const pick = selected(f),
        g = frontCenter(repo, a || f),
        h = frontCenter(repo, b || f)
      const span = lerp(g.span, h.span, m.t) * cam.scale,
        size = frontSize(o, span, pick, cam.scale),
        large = size === 'large' && this.w > 490
      if (!size) continue
      const p = this.toScreen(g.x + delta(h.x, g.x, repo.raster.w) * m.t, lerp(g.y, h.y, m.t))
      if (!this.contains(p.x, p.y, Math.min(span * 0.38, 130))) continue
      const dx = lerp(g.dx, h.dx, m.t),
        dy = lerp(g.dy, h.dy, m.t)
      const ang = Math.atan2(dy, dx)
      const sides = [f.a, f.b]
        .map((side) => {
          const prev = sumFiltered(repo, l, a, side, o.filter),
            next = b && side !== b.a && side !== b.b ? prev : sumFiltered(repo, r, b, side, o.filter)
          const cells = stats(o, prev, next, m.t)
          const main = statLine(this, [cells[0]], 28, { compact: o.compact, main: true, approx: !!m.t })
          const detail = cells.length > 1 ? statLine(this, cells.slice(1), 14) : undefined
          const small = statLine(this, [cells[0]], 14)
          const name = shortSide(repo.name(o.filter || side, a ? l : r))
          return {
            side,
            cells,
            name,
            main,
            detail,
            small,
            active: lerp(prev.divisions + prev.planes, next.divisions + next.planes, m.t) > 0.04,
          }
        })
        .filter(({ active }) => active)
      if (!sides.length) continue
      const compactWidth = Math.max(72, ...sides.map((s) => Math.ceil(s.small.width + 20)))
      const cardWidth = Math.max(
        141,
        ...sides.map((s) =>
          Math.ceil(
            Math.max(s.main.width + 22, (s.detail?.width || 0) + 22, Math.min(s.name.length * 8.6 + 35, 220)),
          ),
        ),
      )
      const boxes: Mark[] = []
      const reserve = (full: boolean) => {
        boxes.length = 0
        for (const [index, { side, detail }] of sides.entries()) {
          const wide = full ? cardWidth : compactWidth
          const high = full ? (detail ? 84 : 62) : 24,
            d = side === f.a ? ang : ang + Math.PI
          // Try both sides together. Never commit a single card when the
          // opposite one would be hidden behind a toolbar or the edge.
          for (const off of [0, 0.32, -0.32, 0.67, -0.67, 1.11, -1.11]) {
            const x0 = Math.cos(d + off),
              y0 = Math.sin(d + off)
            const rx = x0 * (wide / 2 + clamp(span * 0.155, 20, 76)),
              ry = y0 * (high / 2 + clamp(span * 0.155, 16, 85))
            const x = Math.round(clamp(p.x + rx, wide / 2 + 8, this.w - wide / 2 - 8)) + 0.5
            const y = Math.round(clamp(p.y + ry, high / 2 + 10, this.h - high / 2 - 10)) + 0.5
            const cand: Mark = {
              x,
              y,
              w: wide,
              h: high,
              sel: { kind: 'front', track: f.track },
              type: 'front',
              tag: side,
            }
            if (!this.fits(cand, 5) || boxes.some((prev) => overlaps(prev, cand, 5))) continue
            boxes.push(cand)
            break
          }
          if (boxes.length !== index + 1) return false
        }
        return true
      }
      const full = large && reserve(true)
      if (!full && !reserve(false)) {
        // A stacked two-row marker fits coastal fronts even when there is
        // no space to the left or right. Keep both rows on the same track.
        boxes.length = 0
        const count = sides.length
        for (const [dx, dy] of [
          [0, -48],
          [0, 48],
          [58, 0],
          [-58, 0],
          [0, 0],
        ]) {
          const x = Math.round(clamp(p.x + dx, compactWidth / 2 + 8, this.w - compactWidth / 2 - 8)) + 0.5,
            y = Math.round(clamp(p.y + dy, 12 + 14 * count, this.h - 12 - 14 * count)) + 0.5
          if (!this.fits({ x, y, w: compactWidth, h: 28 * count }, 5)) continue
          for (const [i, { side }] of sides.entries())
            boxes.push({
              x,
              y: y + 28 * (i - (count - 1) / 2),
              w: compactWidth,
              h: 24,
              sel: { kind: 'front', track: f.track },
              type: 'front',
              tag: side,
            })
          break
        }
      }
      this.marks.push(...boxes)
      for (const [i, mbox] of boxes.entries()) {
        const { side, cells, name, main, detail, small } = sides[i],
          high = mbox.h
        const c = this.ctx
        c.save()
        c.globalAlpha = alpha
        const near = this.closestEdge(a || b || f, mbox, true)
        if (near && full) {
          const x = clamp(near.x, mbox.x - mbox.w / 2, mbox.x + mbox.w / 2),
            y = clamp(near.y, mbox.y - high / 2 + 8, mbox.y + high / 2 - 8)
          c.strokeStyle = color(repo, side, m.left)
          c.lineWidth = 1
          c.beginPath()
          c.moveTo(near.x, near.y)
          c.lineTo(x + (near.x < x ? -6 : 6), y)
          c.lineTo(x, y)
          c.stroke()
          c.fillStyle = '#fff0c8'
          c.beginPath()
          c.arc(near.x, near.y, 2.6, 0, Math.PI * 2)
          c.fill()
        }
        mbox.stats = cells
        this.plaque(m.left, mbox, name, full ? main : small, detail, pick)
        c.restore()
      }
    }
  }
  closestEdge(f: Front, p: Point, main = false) {
    let best: Point | undefined,
      dist = Infinity
    for (const [e] of main ? frontCenter(this.repo, f).main : f.edges) {
      const segs = this.repo.atlas.borders[e] || []
      for (let i = 0; i < segs.length; i += 4) {
        const b = this.toScreen(segs[i], segs[i + 1])
        // Neon leaders terminate at observed vertices. Hit testing must also
        // cover the interior of long straight runs at high magnification.
        if (!main) {
          const dx = delta(segs[i + 2], segs[i], this.repo.raster.w) * this.cam.scale,
            dy = (segs[i + 3] - segs[i + 1]) * this.cam.scale
          const t = clamp(((p.x - b.x) * dx + (p.y - b.y) * dy) / (dx * dx + dy * dy || 1), 0, 1)
          b.x += dx * t
          b.y += dy * t
        }
        const d = (b.x - p.x) ** 2 + (b.y - p.y) ** 2
        if (d < dist) {
          dist = d
          best = b
        }
      }
    }
    return best
  }
  frontAt(m: Moment, x: number, y: number) {
    const p = { x, y }
    let nearest = 6,
      track: number | undefined
    for (const f of (m.t > 0.5 ? m.right : m.left).data.fronts) {
      const g = frontCenter(this.repo, f),
        q = this.toScreen(g.x, g.y)
      if (Math.hypot(q.x - x, q.y - y) > g.extent * this.cam.scale + 8) continue
      const a = this.closestEdge(f, p)
      if (a) {
        const d = Math.hypot(a.x - x, a.y - y)
        if (d < nearest) {
          nearest = d
          track = f.track
        }
      }
    }
    return track
  }
  garrisons(m: Moment, sel: Selection, o: Options) {
    if (!o.garrisons || this.cam.scale >= DIVISION_ZOOM || !frontLenses.includes(o.lens)) return
    const { repo } = this,
      paper = o.theme === 'paper',
      s = m.t < 0.5 ? m.left : m.right
    const rows = []
    for (const [key, g] of s.garrisons) {
      const { code, district, center } = g
      if (!district || !repo.prov[center]) continue
      const pick = sel.kind === 'garrison' && sel.code === code && sel.district === district
      if (
        !pick &&
        !o.filter &&
        o.lens === 'fronts' &&
        s.tracks.size > 0 &&
        !g.stacks.some((u) => s.data.nations[u[1]]?.[1])
      )
        continue
      const count = (r: Snapshot) => {
        let n = 0
        for (const u of r.garrisons.get(key)?.stacks || []) if (include(o.filter, u[1], u[2])) n += u[5]
        return n
      }
      const n = lerp(count(m.left), count(m.right), m.t)
      if (!n || (!pick && n < (o.filter ? 13000 : 88000) / this.cam.scale)) continue
      const l = m.left.garrisons.get(key),
        r = m.right.garrisons.get(key),
        p = arrow(repo, l?.center || center, r?.center || center, m.t)
      if (!p) continue
      rows.push({ ...this.toScreen(p.x, p.y), pick, n, code, district })
    }
    rows.sort((a, b) => Number(b.pick) - Number(a.pick) || b.n - a.n)
    const used: Mark[] = []
    for (const { x, y, pick, n, code, district } of rows) {
      const box: Mark = {
        x: Math.round(x) + 0.5,
        y: Math.round(y) + 0.5,
        w: 72,
        h: 21,
        sel: { kind: 'garrison', code, district },
        tag: code,
        type: 'garrison',
      }
      if (!this.fits(box, 5) || (!pick && used.some((b) => overlaps(b, box, 17)))) continue
      const ink = paper ? printedInk(repo, code, m.left) : color(repo, code, m.left)
      if (paper) this.panel(box, pick ? '#ffe7b3' : '#fcf7ebe3', ink + 'bf', 3)
      else this.panel(box, pick ? '#293445' : '#0a1626e0', pick ? '#ffdf8b' : ink + '80', 4)
      this.icon('shield', box.x - 24, box.y, 13, ink)
      this.text(trim(n), box.x + 7, box.y + 0.5, `610 13px ${digits}`, paper ? '#241e1b' : '#e9f5ff')
      used.push(box)
      this.marks.push(box)
    }
  }
  units(m: Moment, sel: Selection, o: Options) {
    const { cam, repo, ctx: c } = this,
      z = cam.scale,
      paper = o.theme === 'paper'
    const divisions = o.army && z >= DIVISION_ZOOM
    if (!divisions && !o.air && !o.fleet && o.lens !== 'armor') return
    const focus = sel.kind === 'province' ? sel.id : 0
    const airLens = o.lens === 'air',
      seaLens = o.lens === 'navy',
      groundLens = ['density', 'armor'].includes(o.lens)
    const sparse = z < (o.filter?.length ? 1.3 : 1.95) && !airLens && !seaLens && !groundLens
    const active = m.t < 0.5 ? m.left : m.right
    const adaptive = sparse && o.lens === 'fronts'
    const rows = []
    const ids = new Set(m.left.units.keys())
    if (m.t) for (const id of m.right.units.keys()) ids.add(id)
    for (const id of ids) {
      if (!id || !repo.prov[id]) continue
      const pt = this.project(id)
      if (!this.contains(pt.x, pt.y, 2)) continue
      const v = atProvince(m, id, o.filter),
        picks: [Sign, number][] = []
      const piles = (active.units.get(id) || m.left.units.get(id) || m.right.units.get(id) || []).filter(
        (u) => include(o.filter, u[1], u[2]),
      )
      const war = piles.some((u) => active.data.nations[u[1]]?.[1])
      const allow = !sparse || war || !adaptive || active.tracks.size === 0
      const floating = !repo.prov[id][5]
      if (o.lens === 'armor' && v.tanks > 0.04) picks.push(['tank', v.tanks])
      else if (divisions && v.divisions > 0.04 && !seaLens && !airLens && o.lens !== 'armor')
        picks.push(['division', v.divisions])
      if (o.air && v.planes > 0.04 && !seaLens && !groundLens && allow && (!sparse || v.planes >= 450))
        picks.push(['plane', v.planes])
      if (o.fleet && v.ships > 0.04 && !airLens && !groundLens && (!sparse || v.ships >= (floating ? 8 : 23)))
        picks.push(['ship', v.ships])
      if (!picks.length) continue
      picks.sort(([a, aa], [b, bb]) => {
        const priority = (k: Sign, n: number) =>
          k === 'ship' ? n * (floating ? 60 : 12) : k === 'division' ? n * 90 : n
        return priority(b, bb) - priority(a, aa)
      })
      const [symbol, num] = picks[0],
        score =
          (id === focus ? 1e9 : 0) +
          (symbol === 'division' ? v.soldiers / 130 : symbol === 'ship' ? num * (floating ? 55 : 23) : num)
      const kind = symbol === 'plane' ? 10 : symbol === 'ship' ? 11 : symbol === 'tank' ? 7 : 5
      const u = piles.sort((a, b) => b[kind] - a[kind])[0]
      const tag = u?.[1] || repo.codes[active.controller[id]],
        group = u?.[2] || tag
      const code = ['fronts', 'alliances'].includes(o.lens) ? group : tag
      const ink = paper ? printedInk(repo, code, m.left) : color(repo, code, m.left)
      rows.push({ ...pt, id, tag, v, picks, symbol, num, score, ink })
    }
    rows.sort((a, b) => b.score - a.score)
    const blocked: Mark[] = []
    for (const row of rows) {
      const { x, y, ink, id, tag, v, symbol, num } = row
      const big = z > 8.5,
        mid = z >= 4,
        full = z >= 14
      const stat: [Sign, number][] = full ? [...row.picks] : []
      if (divisions && v.divisions > 0.04 && big && !seaLens && !airLens) {
        if (!full || symbol === 'tank') stat.push(['division', v.divisions])
        stat.push(['soldier', v.soldiers])
        if ((!full || symbol !== 'tank') && (full || v.tanks)) stat.push(['tank', v.tanks])
        if (full) stat.push(['gun', v.field_artillery])
      }
      const lines = stat.length >= 2 ? stat : [[symbol, num] as [Sign, number]]
      const large = lines.length >= 2
      const width = large ? (full ? 88 : 77) : mid ? 47 : symbol === 'division' ? 35 : 43,
        height = large ? 6 + lines.length * 16 : mid ? 22 : 19
      const box: Mark = {
        x: Math.round(x) + 0.5,
        y: Math.round(y) + 0.5,
        w: width,
        h: height,
        sel: { kind: 'province', id },
        tag,
        type: 'stack',
      }
      if (sparse && blocked.some((a) => overlaps(a, box, symbol === 'ship' ? 18 : 34))) continue
      if (!this.fits(box, sparse ? 12 : 1)) {
        if (z < 2.6) continue
        const text = trim(num)
        const type = `700 12px ${digits}`
        c.font = type
        const compact = { ...box, w: Math.ceil(c.measureText(text).width) + 21, h: 17 }
        if (!this.fits(compact, 1)) {
          // Always mark occupied provinces in close-up. At extreme density a
          // short callout keeps the stack visually tied to its actual location.
          if (!big || !this.contains(x, y, -3)) continue
          let found = false
          for (const shift of [24, 46, 72, 100, 128, 165, 216]) {
            for (let i = 0; i < 8; i++) {
              const dir = (Math.PI * i) / 4 - Math.PI / 2
              box.x = Math.round(x + Math.cos(dir) * shift) + 0.5
              box.y = Math.round(y + Math.sin(dir) * shift) + 0.5
              if (this.fits(box, 1)) {
                found = true
                break
              }
            }
            if (found) break
          }
          c.strokeStyle = ink
          c.lineWidth = 1
          c.beginPath()
          c.arc(x, y, 3, 0, Math.PI * 2)
          if (found) {
            c.moveTo(x, y)
            c.lineTo(box.x, box.y)
          }
          c.stroke()
          if (!found) continue
        } else {
          this.marks.push(compact)
          this.panel(compact, paper ? '#fcf7ebf5' : '#091521f5', ink)
          this.icon(symbol, compact.x - compact.w / 2 + 8, compact.y, 11, ink)
          this.text(text, compact.x + 6, compact.y + 0.5, type, ink)
          continue
        }
      }
      blocked.push(box)
      this.marks.push(box)
      c.save()
      c.globalAlpha = clamp(num, 0, 1)
      if (paper) this.panel(box, focus === id ? '#ffe29a' : '#fcf7ebeb', ink + 'db', 3)
      else
        this.panel(
          box,
          focus === id ? '#283843' : '#081624e9',
          focus === id ? '#fff7c3' : ink + (sparse ? '99' : 'cf'),
          3,
        )
      let pos = box.y - (lines.length - 1) * 8
      for (const [symbol, n] of lines) {
        this.icon(symbol, box.x - box.w / 2 + (large ? 14 : 10), pos, large ? 16 : 13, ink)
        this.text(
          large ? fmt(n) : trim(n),
          large ? box.x + box.w / 2 - 8 : box.x + 7,
          pos + 0.5,
          `650 ${large ? 14 : 12}px ${digits}`,
          paper ? '#241e1b' : '#f4f8ff',
          large ? 'right' : 'center',
        )
        pos += 16
      }
      c.restore()
    }
  }
  route(m: Moment, path: Path) {
    const { ctx: c, repo } = this
    let prev: Point | undefined
    c.save()
    c.lineJoin = c.lineCap = 'round'
    for (const point of path.points) {
      if (!repo.prov[point.province]) {
        prev = undefined
        continue
      }
      const p = this.project(point.province)
      if (
        prev &&
        (p.x !== prev.x || p.y !== prev.y) &&
        Math.abs(p.x - prev.x) < (repo.raster.w * this.cam.scale) / 2
      ) {
        const future = point.frame > m.left.stamp.frame
        c.strokeStyle = '#0c1824'
        c.lineWidth = 4.6
        c.beginPath()
        c.moveTo(prev.x, prev.y)
        c.lineTo(p.x, p.y)
        c.stroke()
        c.setLineDash(future ? [3, 5] : [])
        c.strokeStyle = future ? '#edf4ffe0' : '#ffce75'
        c.lineWidth = 2.5
        c.stroke()
        c.setLineDash([])
      }
      prev = p
    }
    const v = pathPos(repo, m, path)
    if (v) {
      const { x, y } = this.toScreen(v.x, v.y)
      c.shadowColor = '#ffb74a'
      c.shadowBlur = 12
      c.beginPath()
      c.arc(x, y, 13, 0, Math.PI * 2)
      c.strokeStyle = '#fff7d9'
      c.lineWidth = 2.5
      c.stroke()
      c.beginPath()
      c.arc(x, y, 5, 0, Math.PI * 2)
      c.fillStyle = '#ffbb43'
      c.fill()
    }
    c.restore()
  }
  paint(
    m: Moment,
    cam: Camera,
    w: number,
    h: number,
    o: Options,
    sel: Selection,
    dpr: number,
    pad: Mark[] = [],
    path?: Path,
    episode?: Occurrence,
  ) {
    const { canvas, ctx: c } = this,
      wt = Math.round(w * dpr),
      ht = Math.round(h * dpr)
    if (canvas.width !== wt || canvas.height !== ht) {
      canvas.width = wt
      canvas.height = ht
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.clearRect(0, 0, w, h)
    this.w = w
    this.h = h
    this.cam = cam
    this.marks = [...pad]
    const s = m.t < 0.5 ? m.left : m.right
    if (o.relief) drawRivers(c, this.repo, cam, w, h, o.theme === 'paper')
    // Transient callouts must find room around the long-lived figures.
    const paper = o.theme === 'paper'
    if (paper) this.fronts(m, sel, o)
    const annotations = episodeLabels(this, m, o, episode)
    if (!paper) this.fronts(m, sel, o)
    const close = cam.scale >= 3.5 || ['density', 'armor', 'air', 'navy'].includes(o.lens)
    if (!close) this.cities(s, o, true)
    if (cam.scale < 1.9 && !close) this.countries(s, o)
    this.garrisons(m, sel, o)
    // On the wide paper map the front figures replace individual counters.
    const overview = o.theme === 'paper' && o.lens === 'fronts' && cam.scale < 2.8
    if (!overview) this.units(m, sel, o)
    if (close) this.cities(s, o, true)
    if (cam.scale >= 1.9 || close) this.countries(s, o)
    this.cities(s, o, false)
    if (path) this.route(m, path)
    if (sel.kind === 'province' && this.repo.prov[sel.id]) {
      const { x, y } = this.project(sel.id),
        r = clamp(cam.scale * 5.5, 13, 62)
      c.strokeStyle = o.theme === 'paper' ? '#532a13' : '#fff7b9'
      c.lineWidth = 2
      c.beginPath()
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + 0.4
        c.moveTo(x + r * Math.cos(a), y + r * Math.sin(a))
        c.arc(x, y, r, a, a + 0.78)
      }
      c.stroke()
    }
    for (const draw of annotations) draw()
  }
}
