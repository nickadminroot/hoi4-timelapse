import { wrap } from './contours'
import { fmt, lerp, type Moment, type Options, type Point, type Snapshot } from './data'
import {
  conversionEvents,
  conversionSite,
  drawConversion,
  separated,
  type FilmTime,
} from './factoryConversions'
import type { Overlay } from './overlay'
import type { Ground } from './renderer'
import { include, maxima, rgb, tint } from './style'

const keys = ['capacity_civ', 'capacity_mil', 'capacity_dock'] as const
const signs = ['civilianFactory', 'armsFactory', 'dockyard'] as const
const font = '670 19px "Roboto Condensed Variable", sans-serif'
const icon = 24,
  gap = 4,
  spacing = 11,
  line = 24
const width = (n: number) => icon + gap + Math.max(2, String(n).length) * 10

type Mode = 'row' | 'column' | 'total'
type Label = Point & { capital: number; mode: Mode; w: number; h: number }

type Site = { origin: Point; preferred?: Label; alternatives: () => Label[] }

// Search a small neighbourhood in screen pixels. Prefer a row just under
// the capital name, or a column on a narrow strip of land. Never search
// farther afield for a colony with more room.
const positions: (Point & { mode: Mode; cost: number })[] = []
for (let x = -60; x <= 60; x += 6) {
  for (let y = -60; y <= 60; y += 6) {
    if (x * x + y * y > 60 ** 2) continue
    const cost = x * x + Math.min((y - 36) ** 2, (y + 36) ** 2 + 120)
    positions.push(
      { x, y, mode: 'row', cost },
      { x, y, mode: 'column', cost: cost + 1100 },
      { x, y, mode: 'total', cost: cost + 10000 },
    )
  }
}
positions.sort((a, b) => a.cost - b.cost)

function layout(view: Overlay, s: Snapshot, ownership: boolean) {
  const { repo, cam, w, h } = view,
    r = repo.raster
  const who = ownership ? s.owner : s.controller
  const result = new Map<string, Site>()
  function province(x: number, y: number) {
    const u = Math.floor(wrap(cam.x + (x - w / 2) / cam.scale, r.w))
    const v = Math.floor(cam.y + (y - h / 2) / cam.scale)
    return r.ids[v * r.w + u]
  }
  for (const [capital, code] of s.capitals) {
    const origin = view.project(capital)
    if (!view.contains(origin.x, origin.y)) continue
    const values = keys.map((key) => repo.atIndex(code, key, s.i))
    if (!values.every((n) => n != null)) continue
    // Reserve at least two digits per item so single steps do not move it.
    const sizes = values.map(width)
    const total = width(values.reduce((a, b) => a + b))
    const row = sizes[0] + sizes[1] + sizes[2] + 2 * spacing,
      column = Math.max(...sizes)
    const tag = repo.index[code]
    // Only visit the remaining candidates when something actually covers
    // the preferred position. Rank full breakdowns before compact totals.
    function* candidates(): Generator<Label, undefined> {
      const spill: (Label & { penalty: number })[] = []
      const ranked = () => spill.sort((a, b) => a.penalty - b.penalty)
      let totals = false
      candidate: for (const offset of positions) {
        const { mode } = offset
        if (!totals && mode === 'total') {
          yield* ranked()
          spill.length = 0
          totals = true
        }
        const x = origin.x + offset.x,
          y = origin.y + offset.y
        if (who[province(x, y)] !== tag || who[province(x - offset.x / 2, y - offset.y / 2)] !== tag) continue
        const width = mode === 'total' ? total : mode === 'row' ? row : column
        const height = mode === 'column' ? 3 * line : line
        const nx = Math.ceil(width / 12),
          ny = height / 12,
          samples = (2 * nx + 1) * (2 * ny + 1)
        // Keep at least three quarters of the grid on home soil. Only the
        // outermost samples (one step of about 6 px) may cross a land border.
        let outside = 0,
          foreign = 0
        for (let j = -ny; j <= ny; j++) {
          for (let i = -nx; i <= nx; i++) {
            const id = province(x + (i * (width / 2 + 1)) / nx, y + (j * (height / 2 + 1)) / ny)
            if (who[id] === tag) continue
            outside++
            if (id == null || outside > samples / 4) continue candidate
            if (repo.prov[id]?.[5]) {
              if (Math.abs(i) < nx && Math.abs(j) < ny) continue candidate
              foreign++
              if (foreign > samples / 10) continue candidate
            }
          }
        }
        const label = { x, y, capital, mode, w: width, h: height }
        if (!outside) yield label
        else spill.push({ ...label, penalty: (outside + foreign) / samples })
      }
      yield* ranked()
    }
    const choices = candidates()
    const preferred = choices.next().value
    let rest: Label[] | undefined
    result.set(code, { origin, preferred, alternatives: () => (rest ??= [...choices]) })
  }
  return result
}

const cache = new WeakMap<Overlay, WeakMap<Snapshot, { key: string; labels: Map<string, Site> }>>()

// Read the same palette as atlas.frag, including the studio's overrides and
// selection tint. No GPU readback or second mapping from factions to colours.
function background(shade: number, o: Options) {
  const selected = shade & (4 << 24),
    base = shade & 0xffffff
  if (o.theme === 'paper') return selected ? tint(base, 0xffd46e, 0.27) : base
  const heat = maxima[o.lens] || o.lens === 'ownership' || o.lens === 'terrain'
  return tint(0x0d1625, base, 0.457 + (selected ? 0.18 : 0) + (heat ? 0.21 : 0))
}
function contrast(color: number) {
  const [r, g, b] = rgb(color).map((c) => (c <= 10 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4))
  // Match the white front figures on midtones, including blue. The dark
  // outline and shadow provide contrast until the fill approaches paper.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.43 ? '#000' : '#fff'
}

// Resolve collisions from this frame only. Seeking or playing backwards
// restores the same anchor as soon as the obstruction clears.
export function drawIndustry(view: Overlay, ground: Ground, m: Moment, o: Options, film?: FilmTime) {
  if (!o.industry) return
  const { repo, cam, ctx: c, w, h } = view,
    r = repo.raster,
    ownership = o.lens === 'ownership'
  const key = [w, h, cam.x, cam.y, cam.scale, ownership].join('/')
  if (!cache.has(view)) cache.set(view, new WeakMap())
  const previous = cache.get(view)!
  const labels = (s: Snapshot) => {
    const hit = previous.get(s)
    if (hit?.key === key) return hit.labels
    const labels = layout(view, s, ownership)
    previous.set(s, { key, labels })
    return labels
  }
  const a = labels(m.left),
    b = m.t ? labels(m.right) : a
  const current = m.t < 0.5 ? m.left : m.right
  const who = ownership ? current.owner : current.controller
  const pa = ground.frames.get(m.left)!.shades,
    pb = m.t ? ground.frames.get(m.right)!.shades : pa
  c.save()
  c.font = font
  const density = c.getTransform().a
  c.shadowBlur = 2.8 * density
  c.shadowOffsetY = 1.2 * density
  const events = conversionEvents(repo, m, film)
  const sites = m.t < 0.5 ? a : b
  // Reserve the active conversion and its three figures before other industry.
  const order = events.size
    ? [...sites.keys()].sort((l, r) => Number(events.has(r)) - Number(events.has(l)))
    : sites.keys()
  for (const code of order) {
    if (!include(o.filter, code, current.data.nations[code]?.[0])) continue
    const site = sites.get(code)!,
      label = site.preferred
    const event = events.get(code)
    if (!label && !event) continue
    const p = a.get(code)?.preferred,
      q = b.get(code)?.preferred
    // A transfer of the seat of government is discrete. Never travel
    // between capitals across a third country.
    const moving = p && q && p.capital === q.capital && p.mode === q.mode
    const preferred = moving ? { ...label!, x: lerp(p.x, q.x, m.t), y: lerp(p.y, q.y, m.t) } : label
    const blended = keys.map((key) => repo.value(m, code, key))
    if (!blended.every((n) => n != null)) continue
    const values = blended.map(Math.round)
    const parts = values.map(String)
    const measure = (s: string) => icon + gap + c.measureText(s).width
    const sizes = parts.map(measure)
    const spans = { row: sizes.reduce((a, b) => a + spacing + b), column: Math.max(...sizes) }
    // Keep the sum consistent with the three individually rounded values.
    const sum = String(values.reduce((a, b) => a + b))
    const dot = event && conversionSite(view, site.origin)
    const fit = (candidate: Label, reserve = false) => {
      const { x, y, mode } = candidate
      const span = mode === 'total' ? measure(sum) : spans[mode]
      // A blended value can gain a digit before the snapshot changes.
      const box = { ...candidate, w: Math.max(candidate.w, span), type: 'industry', tag: code }
      if ((reserve && dot && !separated(dot, box, 3)) || !view.fits(box, 9)) return
      const u = Math.floor(wrap(cam.x + (x - w / 2) / cam.scale, r.w))
      const v = Math.floor(cam.y + (y - h / 2) / cam.scale)
      const id = r.ids[v * r.w + u]
      if (repo.codes[who[id]] === code) return { box, id, span }
    }
    function choose(reserve: boolean) {
      if (!preferred) return
      const first = fit(preferred, reserve)
      if (first) return first
      for (const candidate of site.alternatives()) {
        const next = fit(candidate, reserve)
        if (next) return next
      }
    }
    let placed = choose(!!dot)
    if (event && dot) {
      const drawn = drawConversion(view, m, code, dot, event, placed?.box, film)
      if (!drawn || (placed && !separated(placed.box, drawn, 9))) placed = choose(false)
    }
    if (!placed) continue
    const { box, id, span } = placed
    const { x, y, mode } = box
    const total = mode === 'total',
      column = mode === 'column'
    const text = total ? [sum] : parts
    const ink = contrast(tint(background(pa[id], o), background(pb[id], o), m.t))
    const outline = ink === '#000' ? '#fffbe698' : '#3825198c'
    c.shadowColor = ink === '#000' ? '#fffbe670' : '#211c16c2'
    c.globalAlpha = moving || event ? 1 : Math.abs(2 * m.t - 1)
    let dx = x - span / 2
    for (const [i, value] of text.entries()) {
      const dy = column ? y + (i - 1) * line : y
      view.icon(total ? 'industry' : signs[i], dx + icon / 2, dy, icon, ink, 1.9, outline)
      view.text(
        value,
        dx + (column || total ? span : sizes[i]),
        dy + 0.5,
        font,
        ink,
        'right',
        1.9,
        0,
        outline,
      )
      if (!column) dx += sizes[i] + spacing
    }
    c.globalAlpha = 1
    view.marks.push({
      ...box,
      sel: { kind: 'country', code },
      stats: keys.map((key, i) => {
        const exact = fmt(values[i])
        return { key, sign: signs[i], exact, short: exact }
      }),
    })
  }
  c.restore()
}
