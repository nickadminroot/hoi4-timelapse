import { wrap } from './contours'
import { fmt, lerp, type Moment, type Options, type Point, type Snapshot } from './data'
import { conversionTotals, type FilmTime } from './factoryConversions'
import type { Overlay } from './overlay'
import type { Ground } from './renderer'
import { include, maxima, rgb, tint } from './style'

const keys = ['capacity_civ', 'capacity_mil', 'capacity_dock'] as const
const damageKeys = ['damaged_civ', 'damaged_mil', 'damaged_dock'] as const
const signs = ['civilianFactory', 'armsFactory', 'dockyard'] as const
const font = '670 19px "Roboto Condensed Variable", sans-serif'
const countFont = '700 17px "Roboto Condensed Variable", sans-serif'
const icon = 24,
  gap = 4,
  spacing = 11,
  arrowGap = 9,
  arrowWidth = 30,
  arrowLine = 18,
  line = 24
const width = (n: number, min = 2) => icon + gap + Math.max(min, String(n).length) * 10

// Both the land search and the final collision check must reserve the
// same space for the arrow, even if the actual digits are narrower.
function widths(sizes: number[], total: number, count: number) {
  const between = count ? Math.max(count, arrowWidth) + arrowGap * 2 : spacing
  return {
    row: sizes[0] + between + sizes[1] + spacing + sizes[2],
    column: Math.max(...sizes, icon + gap + count),
    total,
  }
}

type Mode = 'row' | 'column' | 'total'
type Label = Point & { capital: number; mode: Mode; w: number; h: number; arrow: boolean }

type Site = { preferred?: Label; alternatives: () => Label[] }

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

type Damage = { counts: number[]; sizes: number[]; total: number; width: number }

function layout(
  view: Overlay,
  s: Snapshot,
  ownership: boolean,
  slots: Map<string, number>,
  damage: Map<string, Damage>,
) {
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
    // During a conversion a small country may need all the room in a column.
    // Reserve only the digits actually present when all four counts fit in one.
    const slot = slots.get(code) ?? 0
    const digits = slot === 10 && values.every((v) => v < 10) ? 1 : 2
    const lost = damage.get(code)
    const sizes = values.map((n, i) => width(n, digits) + (lost?.sizes[i] ?? 0))
    const total = width(values.reduce((a, b) => a + b)) + (lost?.width ?? 0)
    const tag = repo.index[code]
    // Only visit the remaining candidates when something actually covers
    // the preferred position. Rank full breakdowns before compact totals.
    function* candidates(arrow: boolean): Generator<Label, undefined> {
      const spans = widths(sizes, total, arrow ? slot : 0)
      const spill: (Label & { penalty: number })[] = []
      const ranked = () => spill.sort((a, b) => a.penalty - b.penalty)
      let totals = false
      candidate: for (const offset of positions) {
        const { mode } = offset
        if (!totals && mode === 'total') {
          yield* ranked()
          if (arrow) return
          spill.length = 0
          totals = true
        }
        const x = origin.x + offset.x,
          y = origin.y + offset.y
        if (who[province(x, y)] !== tag || who[province(x - offset.x / 2, y - offset.y / 2)] !== tag) continue
        const width = spans[mode]
        const height = mode === 'column' ? 3 * line + (arrow ? arrowLine : 0) : arrow ? 30 : line
        const nx = Math.ceil(width / 12),
          ny = Math.ceil(height / 12),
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
        const label = { x, y, capital, mode, w: width, h: height, arrow }
        if (!outside) yield label
        else spill.push({ ...label, penalty: (outside + foreign) / samples })
      }
      yield* ranked()
    }
    // Prefer a single label with the arrow. Preserve the three capacities
    // if only their original footprint fits, then fall back to a total.
    function* placements() {
      if (slot) yield* candidates(true)
      yield* candidates(false)
      return undefined
    }
    const choices = placements()
    const preferred = choices.next().value
    let rest: Label[] | undefined
    result.set(code, { preferred, alternatives: () => (rest ??= [...choices]) })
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
  const totals = conversionTotals(repo, m, film)
  // Cache by reserved width so growing counts use the same placement.
  const slots = new Map([...totals].map(([tag, n]) => [tag, String(n).length * 10]))
  // Use the displayed subset for both land searches. A small interpolated
  // change can make an extra count appear before the next snapshot.
  c.save()
  c.font = countFont
  const damage = new Map<string, Damage>()
  const suffix = (n: number) => (n ? gap + 18 + c.measureText(String(n)).width : 0)
  for (const code of (m.t < 0.5 ? m.left : m.right).capitals.values()) {
    const archived = (s: Snapshot, i: number) => {
      if (!s.legacyDamage) return null
      const values = s.legacyDamage[code]
      if (!values) return 0
      return values[i] === repo.atIndex(code, keys[i], s.i) ? values[i + 3] : null
    }
    const readings = damageKeys.map((key, i) => {
      if (!m.left.legacyDamage) return repo.value(m, code, key)
      const a = archived(m.left, i)
      if (!m.t || a == null) return a
      const b = archived(m.right, i)
      return b == null ? null : lerp(a, b, m.t)
    })
    if (!readings.every((n) => n != null)) continue
    const counts = readings.map(Math.round)
    const total = counts.reduce((a, b) => a + b)
    if (total) damage.set(code, { counts, sizes: counts.map(suffix), total, width: suffix(total) })
  }
  const spans = [...damage].map(([code, d]) => [code, ...d.sizes, d.width])
  const key = [w, h, cam.x, cam.y, cam.scale, ownership, ...slots, ...spans].join('/')
  if (!cache.has(view)) cache.set(view, new WeakMap())
  const previous = cache.get(view)!
  const labels = (s: Snapshot) => {
    const hit = previous.get(s)
    if (hit?.key === key) return hit.labels
    const labels = layout(view, s, ownership, slots, damage)
    previous.set(s, { key, labels })
    return labels
  }
  const a = labels(m.left),
    b = m.t ? labels(m.right) : a
  // Numbers follow the original series. Label contrast and territory checks
  // must follow the actual painted surface, including movie keyframes.
  const surface = ground.painted ?? m
  const current = surface.t < 0.5 ? surface.left : surface.right
  const who = ownership ? current.owner : current.controller
  const pa = ground.frames.get(surface.left)!.shades,
    pb = surface.t ? ground.frames.get(surface.right)!.shades : pa
  const density = c.getTransform().a
  c.shadowBlur = 2.8 * density
  c.shadowOffsetY = 1.2 * density
  const sites = m.t < 0.5 ? a : b
  // Reserve the active conversion and its three figures before other industry.
  const order = totals.size
    ? [...sites.keys()].sort((l, r) => Number(totals.has(r)) - Number(totals.has(l)))
    : sites.keys()
  for (const code of order) {
    if (!include(o.filter, code, current.data.nations[code]?.[0])) continue
    const site = sites.get(code)!,
      label = site.preferred
    if (!label) continue
    const count = totals.get(code)
    const slot = slots.get(code) ?? 0
    const p = a.get(code)?.preferred,
      q = b.get(code)?.preferred
    // A transfer of the seat of government is discrete. Never travel
    // between capitals across a third country.
    const moving = p && q && p.capital === q.capital && p.mode === q.mode && p.arrow === q.arrow
    const preferred = moving ? { ...label, x: lerp(p.x, q.x, m.t), y: lerp(p.y, q.y, m.t) } : label
    const blended = keys.map((key) => repo.value(m, code, key))
    if (!blended.every((n) => n != null)) continue
    const values = blended.map(Math.round)
    const parts = values.map(String)
    const lost = damage.get(code)
    c.font = font
    const measure = (s: string) => icon + gap + c.measureText(s).width
    const sizes = parts.map((s, i) => measure(s) + (lost?.sizes[i] ?? 0))
    // Keep the sum consistent with the three individually rounded values.
    const sum = String(values.reduce((a, b) => a + b))
    const normal = widths(sizes, measure(sum) + (lost?.width ?? 0), 0)
    const expanded = slot ? widths(sizes, normal.total, slot) : normal
    const fit = (candidate: Label) => {
      const { x, y, mode, arrow } = candidate
      const span = (arrow ? expanded : normal)[mode]
      // A blended value can gain a digit before the snapshot changes.
      const box = { ...candidate, w: Math.max(candidate.w, span), type: 'industry', tag: code }
      if (!view.fits(box, 9)) return
      const u = Math.floor(wrap(cam.x + (x - w / 2) / cam.scale, r.w))
      const v = Math.floor(cam.y + (y - h / 2) / cam.scale)
      const id = r.ids[v * r.w + u]
      if (repo.codes[who[id]] === code) return { box, id, span }
    }
    let placed = fit(preferred)
    if (!placed) {
      for (const candidate of site.alternatives()) {
        placed = fit(candidate)
        if (placed) break
      }
    }
    if (!placed) continue
    const { box, id, span } = placed
    const { x, y, mode, arrow } = box
    const total = mode === 'total',
      column = mode === 'column'
    const text = total ? [sum] : parts
    const ink = contrast(tint(background(pa[id], o), background(pb[id], o), surface.t))
    const outline = ink === '#000' ? '#fffbe698' : '#3825198c'
    c.shadowColor = ink === '#000' ? '#fffbe670' : '#211c16c2'
    c.globalAlpha = moving || count ? 1 : Math.abs(2 * m.t - 1)
    let dx = x - span / 2
    for (const [i, value] of text.entries()) {
      const offset = arrow ? (i === 0 ? -arrowLine : arrowLine) / 2 : 0
      const dy = column ? y + (i - 1) * line + offset : y
      view.icon(total ? 'industry' : signs[i], dx + icon / 2, dy, icon, ink, 1.9, outline)
      const edge = dx + (column || total ? span : sizes[i])
      const n = total ? lost?.total : lost?.counts[i]
      const extra = total ? lost?.width : lost?.sizes[i]
      view.text(value, edge - (extra ?? 0), dy + 0.5, font, ink, 'right', 1.9, 0, outline)
      if (n) {
        const light = ink === '#000'
        view.icon(
          'damaged',
          edge - extra! + gap + 8,
          dy,
          16,
          light ? '#a1260b' : '#ffcb66',
          2,
          light ? '#fffbe6ce' : '#331b12e6',
        )
        view.text(
          String(n),
          edge,
          dy + 0.5,
          countFont,
          light ? '#8f1d0d' : '#ffdc8b',
          'right',
          2.7,
          0,
          light ? '#fffbe6ce' : '#331b12e6',
        )
      }
      if (arrow && i === 0) {
        if (column) {
          const cy = y - line / 2
          view.icon('conversionDown', dx + icon / 2, cy, arrowLine, ink, 1.9, outline)
          view.text(String(count), x + (icon + gap) / 2, cy + 0.5, countFont, ink, 'center', 1.9, 0, outline)
        } else {
          const half = Math.max(slot, arrowWidth) / 2
          const cx = dx + sizes[i] + arrowGap + half
          view.icon('conversionRight', cx, y + 8, arrowWidth, ink, 1.9, outline)
          view.text(String(count), cx, y - 6.5, countFont, ink, 'center', 1.9, 0, outline)
          dx = cx + half + arrowGap
        }
      } else if (!column) dx += sizes[i] + spacing
    }
    c.globalAlpha = 1
    view.marks.push({
      ...box,
      sel: { kind: 'country', code },
      stats: keys.flatMap((key, i) => {
        const stat = (key: string, n: number) => ({ key, sign: signs[i], exact: fmt(n), short: fmt(n) })
        const main = stat(key, values[i])
        return lost?.counts[i] ? [main, stat(damageKeys[i], lost.counts[i])] : [main]
      }),
    })
  }
  c.restore()
}
