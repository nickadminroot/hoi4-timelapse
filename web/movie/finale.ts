// All motion is a function of chapter time. Seeking a proof frame and encoding
// the same frame in sequence must produce the same page, including the grain.
import { camps } from '../src/camps'
import { clamp, dateLabel, fmt, lerp, type Dict, type Replay } from '../src/data'
import { msg } from '../src/i18n'
import { H, smooth, W, type Plan } from './scene'
import { face, sans } from './sidebar'
import {
  equipmentName,
  forces,
  fronts,
  groups,
  rank,
  register,
  subtypes,
  total,
  type Pair,
  type Side,
  type Slice,
  type Totals,
} from './finaleData'
export type { Totals } from './finaleData'

const text = msg.finale,
  ink = '#162630',
  muted = '#4d6068',
  hair = '#2d435539',
  mono = '"IBM Plex Mono",monospace'
const tau = 2 * Math.PI,
  cx = 467,
  cy = 582,
  margin = 108,
  right = W - margin,
  list = 891
const ease = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 4
const enter = (time: number, at: number, length: number) => smooth((time - at) / length)
const share = (value: number) => (value > 0 && value < 0.001 ? `<${fmt(0.1, 1)}%` : fmt(value * 100, 1) + '%')
const fixed = (value: number) => fmt(value, value > 0 && value < 100 ? 2 : 0)
const mix = (a: string, b: string, t: number) =>
  '#' +
  [1, 3, 5]
    .map((i) =>
      Math.round(lerp(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), t))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
const contrast = (color: string) =>
  [1, 3, 5].reduce((v, i, j) => v + parseInt(color.slice(i, i + 2), 16) * [0.26, 0.64, 0.1][j], 0) > 158
    ? ink
    : '#fffef9'
const pigments = [
  '#397671',
  '#b77547',
  '#566a90',
  '#9c5454',
  '#ae964c',
  '#576364',
  '#829e99',
  '#674e6b',
  '#748448',
  '#508ca3',
  '#a46c7e',
  '#735940',
  '#8790ae',
  '#506a74',
  '#65754e',
  '#b69876',
]
type Item = Slice & { color: string; name: string; image?: HTMLImageElement }
type Spread = {
  title: string
  caption: string
  rows: Item[]
  kind: 'countries' | 'years' | 'groups' | 'detail' | 'inflicted' | 'lost'
  unit: string
  group?: Item
}
const subtypeColor = (base: string, i: number) =>
  i ? pigments[(i - 1 + (base === '#327e80' ? 1 : 0)) % pigments.length] : base
type Page = { time: number; spread: Spread }
const repoName = (repo: Replay, code: string, original?: string) =>
  repo.labels.countries[code] || (original ? repo.name(original) : code)
const symbol: Dict<Path2D> = {}
// Small silhouettes for the three equipment groups, on a 100 x 60 grid.
function icon(key: string) {
  const shapes: Dict<string> = {
    general:
      'M4 38 L20 29 L51 24 L55 26 L63 22 L85 19 L85 15 L88 15 L89 18 L99 17 L99 21 L58 29 L55 32 L59 40 L49 42 L44 34 L30 36 L22 38 L9 49 L5 49 Z M27 34 Q34 50 40 33 L37 34 Q33 42 30 34 Z',
    air: 'M49 1 Q52 -2 55 8 L56 19 L93 32 L93 36 L55 32 L53 49 L64 54 L64 57 L50 55 L36 57 L36 54 L47 49 L45 32 L7 36 L7 32 L44 19 L45 8 Q46 3 49 1Z',
    tanks:
      'M6 33 L11 26 L25 26 L30 16 L39 16 L39 12 L50 12 L51 16 L57 16 L62 21 L94 21 L94 24 L62 25 L62 28 L70 28 L81 35 L81 38 L5 38Z M10 40 H78 L72 50 L65 52 H20 L13 49Z',
  }
  return (symbol[key] ??= new Path2D(shapes[key]))
}
function background() {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')!,
    data = c.createImageData(W, H)
  let seed = 302
  for (let y = 0, i = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0
      const edge = ((x - W * 0.5) / W) ** 2 + ((y - H * 0.5) / H) ** 2
      const n = (seed / 0x80000000) * 5.5 - edge * 24 + 1.3 * Math.sin(x * 0.013 + y * 0.006)
      data.data[i++] = 246 + n
      data.data[i++] = 246 + n
      data.data[i++] = 239 + n
      data.data[i++] = 255
    }
  c.putImageData(data, 0, 0)
  return canvas
}
export class Finale {
  private readonly paper = background()
  private pages: Page[] = []
  private members: ReturnType<typeof register> = []
  private get duration() {
    return this.focus ? 56 + Math.ceil(this.members.length / 22) * 7 : 28
  }
  private readonly countries = new Map<string, string>()
  private index = 0
  private focus?: Side
  private readonly accent: Record<Side, string>
  private readonly names: Record<Side, string>
  private readonly dates: string
  private readonly columns: number[][]
  private frontRows: Pair[] = []
  private readonly lastRows: Pair[]
  constructor(
    private c: CanvasRenderingContext2D,
    private repo: Replay,
    private plan: Plan,
    private stats: Totals,
    private images: Map<string, HTMLImageElement>,
    private map: ImageBitmap,
    paint: (code: string) => string,
  ) {
    const { scene } = plan
    this.accent = { 'F:A': mix(paint('F:A'), ink, 0.22), 'F:B': mix(paint('F:B'), ink, 0.35) }
    this.names = {
      'F:A': scene.legend['F:A'] || repo.name('F:A'),
      'F:B': scene.legend['F:B'] || repo.name('F:B'),
    }
    this.dates = [scene.from, scene.to]
      .map((i) => dateLabel(repo.meta.frames[i - 1].date, 'short'))
      .join('   —   ')
    this.columns = stats.years.map((y) =>
      camps.map((k) => Object.values(stats.sides[k].output).reduce((n, a) => n + (a[y] ?? 0), 0)),
    )
    this.lastRows = forces(repo, scene)
  }
  private flag(code: string, k: Side) {
    const info = this.stats.sides[k].flags[code] ??
      this.stats.sides[k === 'F:A' ? 'F:B' : 'F:A'].flags[code] ?? ['', '', '']
    return this.images.get(this.repo.nationalFlag(code, ...info) ?? '')
  }
  chapter(index: number) {
    const part = this.plan.finale![index],
      side = part.side
    this.index = index
    this.focus = side
    this.pages = []
    this.frontRows = []
    if (!side) {
      this.frontRows = fronts(this.repo, this.plan.scene, part.fronts ?? [])
      return
    }
    const data = this.stats.sides[side],
      colors = new Map<string, string>()
    this.members = register(data)
    const labels = this.members.map(({ id }) => repoName(this.repo, id, data.flags[id]?.[1]))
    this.members.forEach(({ id }, i) => {
      const name = labels[i]
      this.countries.set(id, labels.indexOf(name) === labels.lastIndexOf(name) ? name : `${name} · ${id}`)
    })
    const country = (row: Slice): Item => {
      const k = row.key
      if (k === 'rest') return { ...row, name: text.otherCountries, color: '#acb5b6' }
      if (!colors.has(k))
        colors.set(k, colors.size === 0 ? this.accent[side] : pigments[(colors.size - 1) % pigments.length])
      return { ...row, name: this.countries.get(k)!, color: colors.get(k)!, image: this.flag(k, side) }
    }
    const add = (time: number, spread: Spread) => this.pages.push({ time, spread })
    const output = rank(data.output).map(country),
      unit = 'IC'
    add(0, { rows: output, unit, kind: 'countries', title: text.byCountry, caption: text.productionNote })
    add(7.6, { rows: output, unit, kind: 'years', title: text.byYear, caption: text.yearNote })
    const groupColor: Dict<string> = { general: this.accent[side], air: '#327e80', tanks: '#b26c43' }
    const equipment = rank(data.equipment).map((row) => ({
      ...row,
      name: groups[row.key],
      color: groupColor[row.key],
    }))
    add(15, { rows: equipment, unit, kind: 'groups', title: text.byType, caption: text.nested })
    let at = 20
    const weight = (item: Item) => 3.25 + 0.42 * subtypes(item).length
    const duration = equipment.reduce((s, item) => s + weight(item), 0)
    for (const group of equipment) {
      const rows = subtypes(group).map((row, i) => ({
        ...row,
        color: subtypeColor(group.color, i),
        name: equipmentName[row.key] ?? msg.other,
      }))
      add(at, { group, rows, unit, kind: 'detail', title: group.name, caption: text.shareNote })
      at += (17 * weight(group)) / duration
    }
    add(37, {
      rows: rank(data.inflicted).map(country),
      unit: text.people,
      kind: 'inflicted',
      title: text.inflicted,
      caption: text.sourceLoss,
    })
    add(46.5, {
      rows: rank(data.lost).map(country),
      unit: text.people,
      kind: 'lost',
      title: text.lost,
      caption: text.sourceLoss,
    })
  }
  private layer(alpha: number, dx: number, dy: number, draw: () => void) {
    if (alpha <= 0) return
    const c = this.c
    c.save()
    c.globalAlpha *= alpha
    c.translate(dx, dy)
    draw()
    c.restore()
  }
  private label(
    label: string,
    x: number,
    y: number,
    size: number,
    weight = 620,
    align: CanvasTextAlign = 'left',
    color = ink,
    max = W,
    family = sans,
    space = 0,
  ) {
    const c = this.c
    c.font = `${weight} ${size}px ${family}`
    c.fillStyle = color
    c.textAlign = align
    c.textBaseline = 'middle'
    c.letterSpacing = `${space}px`
    c.fillText(label, x, y, max)
  }
  private small(
    label: string,
    x: number,
    y: number,
    align: CanvasTextAlign = 'left',
    color = muted,
    max = W,
  ) {
    this.label(label.toUpperCase(), x, y, 22, 700, align, color, max, sans, 2)
  }
  private line(x: number, y: number, x2: number, y2: number, color = hair, width = 1) {
    const c = this.c
    c.strokeStyle = color
    c.lineWidth = width
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x2, y2)
    c.stroke()
  }
  private bar(x: number, y: number, w: number, h: number, color: string) {
    const c = this.c
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  private page(time: number, tone: string) {
    const c = this.c
    c.drawImage(this.paper, 0, 0)
    const wash = c.createLinearGradient(-120, 160, 1740, 1060)
    wash.addColorStop(0, tone + '29')
    wash.addColorStop(0.45, tone + '04')
    wash.addColorStop(1, tone + '11')
    c.fillStyle = wash
    c.fillRect(0, 0, W, H)
    // Fine engraving in the margins. Keep the data area quiet.
    const phase = Math.sin(time * 0.21) * 23
    for (let j = 0; j < 2; j++) {
      c.save()
      if (j) {
        c.translate(W, H)
        c.rotate(Math.PI)
      }
      c.lineWidth = 1
      c.strokeStyle = tone + '17'
      for (let i = 0; i < 19; i++) {
        c.beginPath()
        c.moveTo(-30, 625 + phase - i * 16)
        c.bezierCurveTo(139 - i * 7, 434 - i * 13, -129 + i * 4, 117 + i * 3, 342 + phase - i * 13, -25)
        c.stroke()
      }
      c.restore()
    }
  }
  private heading(t: number) {
    const k = this.focus,
      main = k ? this.accent[k] : ink,
      w = ease(t / 1.35)
    this.layer(enter(t, 0, 0.55), 0, 14 * (1 - w), () => {
      this.bar(margin, 71, 65 * w, 9, main)
      this.label(
        (k ? this.names[k] : text.campaign).toUpperCase(),
        margin + 86,
        76,
        30,
        800,
        'left',
        main,
        900,
        face,
        3.2,
      )
      this.label(this.dates.toUpperCase(), right, 77, 25, 620, 'right', muted, 630, sans, 2)
    })
  }
  private title(title: string, p: number) {
    this.layer(p, 0, 29 * (1 - p), () =>
      this.label(title, margin, 168, 60, 800, 'left', ink, W - 2 * margin, face, -1.55),
    )
  }
  private caption(caption: string, p: number, partial = false) {
    this.layer(p, 0, 9 * (1 - p), () => {
      this.line(margin, 966, right, 966, hair, 1.4)
      this.label(caption, margin, 1009, 26, 510, 'left', muted, partial ? 1290 : W - 2 * margin)
      if (partial && this.stats.partial.length)
        this.label('*  ' + text.partial, right, 1009, 26, 570, 'right', muted)
    })
  }
  private segment(from: number, to: number, inner: number, outer: number, color: string, gap = 2.5) {
    if (to - from < 0.00001 || outer <= inner) return
    const c = this.c,
      pad = Math.min(gap / (2 * inner), 0.17 * (to - from)),
      a = from + pad,
      b = to - pad
    c.fillStyle = color
    c.beginPath()
    c.arc(cx, cy, outer, a, b)
    c.arc(cx, cy, inner, b, a, true)
    c.closePath()
    c.fill()
  }
  private dial(t: number, alpha: number) {
    const p = ease(t / 1.62)
    this.layer(alpha, 0, 0, () => {
      for (let i = 0; i < 120; i++) {
        const a = (tau * i) / 120 - Math.PI / 2,
          c = Math.cos(a),
          s = Math.sin(a)
        const r = 336 + 16 * (1 - p),
          r2 = r + (i % 10 === 0 ? 15 : i % 5 === 0 ? 10 : 5)
        this.line(
          cx + r * c,
          cy + r * s,
          cx + r2 * c,
          cy + r2 * s,
          i % 5 === 0 ? '#44545388' : '#44545344',
          i % 10 === 0 ? 2 : 1,
        )
      }
      this.segment(0, tau, 170, 171.3, hair, 0)
    })
  }
  private flagMark(image: HTMLImageElement, x: number, y: number, width: number) {
    const c = this.c,
      h = width * 0.634
    this.bar(x - 1, y - h / 2 - 1, width + 2, h + 2, '#16253233')
    c.drawImage(image, x, y - h / 2, width, h)
  }
  private glyph(key: string, x: number, y: number, size: number, color: string) {
    const c = this.c
    c.save()
    c.translate(x - size / 2, y - 0.3 * size)
    c.scale(size / 100, size / 100)
    c.fillStyle = color
    c.fill(icon(key), 'evenodd')
    c.restore()
  }
  private yearColor(i: number) {
    return mix('#c4d2ce', '#203a4b', (i + 0.12) / this.stats.years.length)
  }
  private outer(page: Spread, row: Item, a: number, b: number, p: number, year: number, zoom = 0) {
    const annual = page.kind === 'years',
      parts = annual
        ? this.stats.years.map((y, i) => ({ value: row.parts[y] ?? 0, color: this.yearColor(i) }))
        : subtypes(row).map((r, i) => ({ value: r.value, color: subtypeColor(row.color, i) }))
    let from = a
    for (const [i, part] of parts.entries()) {
      const to = from + ((b - a) * part.value) / row.value,
        boost = annual ? Math.max(0, 1 - Math.abs(year - i)) : 0
      this.segment(from, to, 282 + 35 * zoom, 282 + (40 + boost * 9) * p - 6 * zoom, part.color, 1.7)
      from = to
    }
  }
  private wheel(page: Spread, t: number, detail: number, year: number, zoom: number, exit: number) {
    const { rows, group, kind } = page,
      sum = total(rows),
      annual = kind === 'years',
      expand = annual || kind === 'groups',
      p = annual ? 1 : enter(t, 0, 1.52),
      settle = annual ? 1 : ease(t / 1.48)
    const outer = 316 - 39 * (group ? 1 - zoom : detail),
      inner = 182
    this.segment(-Math.PI / 2, Math.PI * 1.5, inner, outer, '#344c5d0b', 0)
    let start = -Math.PI / 2
    const parent = this.pages.find((x) => x.spread.kind === 'groups')!.spread.rows
    const grand = total(parent)
    // As the lens opens, the siblings must give up exactly as much angle
    // as the selected group gains. Closing it restores the same overview.
    const extent = group ? lerp(group.value / grand, 1, zoom) : p
    if (group && zoom < 1) {
      let a = start
      for (const item of parent) {
        const b = a + tau * (group === item ? extent : ((1 - zoom) * item.value) / grand)
        if (group !== item) {
          this.segment(a, b, inner, 277, item.color)
          this.outer(page, item, a, b, 1, -1)
        } else start = a
        a = b
      }
      this.outer(page, group, start, start + tau * extent, 1, -1, zoom)
    }
    for (const row of rows) {
      const ratio = row.value / sum,
        end = start + tau * ratio * extent,
        angle = (start + end) / 2
      const color = group ? mix(group.color, row.color, zoom) : row.color
      this.segment(start, end, inner, outer, color, group ? zoom * 2.5 : 2.5)
      if (expand && detail > 0) this.outer(page, row, start, end, detail, year)
      if ((kind === 'inflicted' || kind === 'lost') && detail > 0 && row.key !== 'rest') {
        const angle = ((end - start) * Math.max(...Object.values(row.parts))) / row.value
        this.segment(start, end, outer + 5, outer + 5 + 37 * detail, color + '28')
        this.segment(start, start + angle * detail, outer + 5, outer + 5 + 37 * detail, color)
      }
      const r = (inner + outer) / 2,
        x = cx + r * Math.cos(angle),
        y = cy + r * Math.sin(angle)
      const visible =
        enter(ratio * extent, row.image ? 0.028 : 0.055, 0.004) *
        settle *
        exit *
        (group ? enter(zoom, 0.48, 0.38) : 1)
      this.layer(visible, 0, 0, () => {
        if (row.image && ratio < 0.09) this.flagMark(row.image, x - 18, y, 36)
        else {
          if (row.image) this.flagMark(row.image, x - 22, y - 18, 44)
          if (kind === 'groups') this.glyph(row.key, x, y - 19, 51, contrast(color))
          this.label(
            share(ratio),
            x,
            y + (row.image || kind === 'groups' ? 18 : 0),
            ratio < 0.1 ? 23 : 27,
            760,
            'center',
            contrast(color),
            88,
          )
        }
      })
      start = end
    }
    const final = group ? ease(t / 1.35) : settle,
      center = group?.name ?? (kind === 'inflicted' || kind === 'lost' ? text.people : text.volume)
    this.layer(enter(t, 0, 0.65) * exit, 0, 7 * (1 - final), () => {
      this.small(group ? `${center} · IC` : center, cx, cy - 57, 'center', muted, 254)
      this.label(sum ? fixed(sum * final) : '—', cx, cy - 1, 54, 800, 'center', ink, 301, face, -1.1)
      if (group)
        this.label(
          share(sum / grand) + '  ·  ' + text.weight.toLowerCase(),
          cx,
          cy + 57,
          24,
          630,
          'center',
          muted,
          273,
        )
      else if (page.unit === 'IC')
        this.label(page.unit, cx, cy + 55, 25, 700, 'center', muted, 210, face, 1.8)
      else this.line(cx - 26, cy + 51, cx + 26, cy + 51, this.accent[this.focus!], 4)
    })
  }
  private annual(page: Spread, t: number) {
    const { years, partial } = this.stats,
      side = camps.indexOf(this.focus!),
      series = this.columns.map((y) => y[side])
    const n = years.length,
      space = (right - list) / n,
      max = Math.max(...series, 1),
      base = 844,
      width = 0.68 * space
    this.small(text.output + '   ·   IC', list, 282)
    for (let j = 0; j <= 4; j++)
      this.line(list, base - 113 * j, right, base - 113 * j, hair, j === 0 ? 1.7 : 1)
    for (const [i, y] of years.entries()) {
      const x = list + (i + 0.5) * space,
        amount = series[i],
        q = enter(t, 0.12 + (i / n) * 3.3, 0.98)
      let top = base
      for (const row of page.rows) {
        const v = row.parts[y] ?? 0,
          h = (v / max) * 452 * q
        top -= h
        this.bar(x - width / 2, top, width, Math.max(h - 1, 0), row.color)
        if (row.image && width > 39)
          this.layer(enter(h, 35, 13), 0, 0, () => this.flagMark(row.image!, x - 19, top + h / 2, 38))
      }
      this.layer(enter(q, 0.2, 0.7), 0, 0, () =>
        this.label(fmt(amount * q), x, top - 26, 28, 720, 'center', ink, space - 9),
      )
      this.bar(x - width / 2, base + 16, width, 9, this.yearColor(i))
      this.label(
        y + (partial.includes(y) ? '*' : ''),
        x,
        base + 56,
        28,
        500,
        'center',
        muted,
        space - 6,
        mono,
      )
    }
  }
  private ranking(page: Spread, t: number, opponents: number) {
    const { rows, kind, unit } = page,
      n = rows.length,
      sum = total(rows),
      countries = kind === 'countries' || kind === 'inflicted' || kind === 'lost'
    const max = Math.max(...rows.map((r) => r.value), 1),
      xVal = 1643,
      head = 278,
      rowH = Math.min(161, 608 / n),
      y0 = 603 - (n - 1) * 0.5 * rowH
    const barStart = countries ? 1227 : 1240,
      width = 1459 - barStart
    this.small(countries ? msg.country : text.item, list, head)
    this.small(unit, xVal, head, 'right')
    this.small(msg.share, right, head, 'right')
    this.layer(opponents, 0, 0, () => this.small(text.mainOpponent, barStart, head, 'left', muted, width + 8))
    this.line(list, 309, right, 309)
    if (!n) {
      this.label(text.noData, list, 589, 33)
      return
    }
    for (const [i, row] of rows.entries()) {
      const elapsed = t - 0.072 * i,
        y = y0 + i * rowH,
        p = enter(elapsed, 0, 0.55),
        growth = ease(elapsed / 1.56),
        isMain = kind === 'groups',
        size = n > 6 ? 31 : n > 3 ? 35 : 40
      this.layer(p, (1 - p) * 26, 0, () => {
        this.bar(list, y - 17, 7, 34, row.color)
        if (row.image) this.flagMark(row.image, list + 25, y, 52)
        if (isMain) this.glyph(row.key, list + 58, y, 71, row.color)
        const nameStart = list + (isMain ? 110 : row.image ? 94 : 22)
        this.label(row.name, nameStart, y, isMain ? 35 : size, 640, 'left', ink, barStart - nameStart - 24)
        const chosen =
          opponents > 0 && row.key !== 'rest'
            ? Object.entries(row.parts).sort((a, b) => b[1] - a[1])[0]
            : undefined
        const q = opponents
        this.layer(1 - q, 0, -13 * q, () => {
          const h = isMain ? 28 : 17
          this.bar(barStart, y - h / 2, width, h, '#1a314313')
          this.bar(barStart, y - h / 2, ((width * row.value) / max) * growth, h, row.color)
        })
        if (q && !chosen)
          this.layer(q, 0, 0, () => this.label('—', barStart + width / 2, y, 25, 580, 'center', muted))
        if (chosen) {
          const [key, value] = chosen,
            flag = this.flag(key, this.focus === 'F:A' ? 'F:B' : 'F:A')
          this.layer(q, 0, 11 * (1 - q), () => {
            if (flag) this.flagMark(flag, barStart, y - 5, 42)
            else this.label(key, barStart, y - 5, 21)
            this.label(fmt(value), barStart + width, y - 5, 28, 640, 'right', muted, 155)
            this.bar(barStart, y + 18, width, 4, '#1a31431f')
            this.bar(barStart, y + 18, ((width * value) / row.value) * q, 4, row.color)
          })
        }
        this.label(fixed(row.value * growth), xVal, y, size, 720, 'right', ink, 165)
        this.label(share(row.value / sum), right, y, size - 2, 570, 'right', muted, 130)
      })
    }
  }
  private report(t: number) {
    if (t >= 56) {
      this.roll(t - 56)
      return
    }
    this.dial(t, enter(t, 0, 1.1) * enter(56 - t, 0, 0.55))
    for (const [i, { time, spread }] of this.pages.entries()) {
      const next = this.pages[i + 1],
        elapsed = t - time,
        remaining = (next?.time ?? 56) - t
      if (elapsed < 0 || remaining <= 0) continue
      const years = spread.kind === 'years',
        exit = enter(remaining, 0.01, 0.55),
        entry = enter(elapsed, 0, 0.52),
        show = entry * exit
      const pairs = spread.kind === 'inflicted' || spread.kind === 'lost',
        phase = pairs ? enter(elapsed, 4.45, 0.86) : 0
      this.title(spread.title, show)
      const note = spread.kind === 'inflicted' ? text.pairInflicted : text.pairLost
      if (pairs) this.caption(note, show * enter(phase, 0.53, 0.47))
      this.caption(spread.caption, show * (pairs ? 1 - enter(phase, 0, 0.45) : 1), years)
      // Keep the chart on screen across connected pages. Country sectors
      // stay locked when their outer band opens to reveal the annual mix.
      const split = years
        ? enter(elapsed, 0, 0.93)
        : spread.kind === 'groups'
          ? enter(elapsed, 1.1, 0.9)
          : phase
      const selected = ((elapsed - 0.45) / 3.3) * this.stats.years.length
      const drill = next?.spread.kind === 'detail'
      const zoom = enter(elapsed, 0, 1.13) * (drill ? enter(remaining, 0, 0.87) : 1)
      const keep = spread.kind === 'countries' || drill
      const opening = years || spread.group ? 1 : entry
      this.layer((keep ? 1 : exit) * opening, 0, 0, () => {
        this.wheel(
          spread,
          years ? elapsed + time : elapsed,
          split,
          selected,
          zoom,
          drill ? enter(remaining, 0.08, 0.55) : 1,
        )
      })
      this.layer(show, -19 * (1 - exit), 0, () => {
        if (years) this.annual(spread, elapsed)
        else this.ranking(spread, elapsed, phase)
      })
    }
  }
  // The register retains every country behind the grouped tail of each chart.
  // Split at a fixed row count so small nations are as legible as large ones.
  private roll(t: number) {
    const from = Math.floor(t / 7) * 22,
      elapsed = t % 7,
      last = from + 22 >= this.members.length,
      alpha = enter(elapsed, 0, 0.53) * (last ? 1 : enter(7 - elapsed, 0, 0.46)),
      rows = this.members.slice(from, from + 22),
      height = 611 / 11,
      color = this.accent[this.focus!]
    this.title(text.allCountries, alpha)
    this.caption(text.registerNote, alpha)
    this.layer(alpha, 0, 0, () => {
      this.label(
        `${from + 1} – ${from + rows.length}    /    ${this.members.length}`,
        right,
        171,
        32,
        500,
        'right',
        muted,
        420,
        mono,
      )
      this.line(W / 2, 254, W / 2, 927)
      for (let j = 0; j < 2; j++) {
        const x = margin + j * 886
        this.small(msg.country, x, 269)
        this.small('IC', x + 466, 269, 'right')
        this.small(text.columns, x + 649, 269, 'right')
        this.small(text.own, x + 818, 269, 'right')
        this.line(x, 302, x + 818, 302)
      }
      for (const [i, row] of rows.entries()) {
        const x = margin + (i < 11 ? 0 : 886),
          y = 341 + (i % 11) * height,
          show = enter(elapsed, 0.057 * (i % 11) + (i < 11 ? 0 : 0.23), 0.52)
        this.layer(show, 0, 12 * (1 - show), () => {
          const image = this.flag(row.id, this.focus!)
          if (image) this.flagMark(image, x, y, 44)
          this.label(this.countries.get(row.id)!, x + 61, y, 28, 640, 'left', ink, 181)
          const max = Math.max(...Object.values(row.years), 1),
            w = 68 / this.stats.years.length
          for (const [h, year] of this.stats.years.entries()) {
            const v = (row.years[year] ?? 0) / max
            this.bar(x + 256 + h * w, y + 15, w * 0.76, -32 * v * show, color)
          }
          for (const [j, n] of [row.output, row.inflicted, row.lost].entries())
            this.label(
              n ? fmt(n) : '—',
              x + [466, 649, 818][j],
              y,
              29,
              j === 0 ? 720 : 550,
              'right',
              j === 0 ? ink : muted,
              j === 0 ? 132 : 153,
            )
        })
      }
    })
  }
  private comparisonTitle(k: Side, x: number, y: number, align: 'left' | 'right', value?: number) {
    const swatch = this.accent[k],
      d = align === 'left' ? 1 : -1
    this.bar(x, y - 11, d * 53, 21, swatch)
    const nameWidth = value == null ? 690 : 390
    this.label(this.names[k], x + 70 * d, y, 35, 800, align, swatch, nameWidth, face)
    if (value != null) {
      const width = Math.min(nameWidth, this.c.measureText(this.names[k]).width)
      this.label(`${fmt(value)}  IC`, x + Math.max(299, 94 + width) * d, y, 34, 680, align, ink, 345)
    }
  }
  private compareYears(t: number) {
    const { years, partial } = this.stats,
      n = years.length,
      space = (right - margin) / n,
      barW = 0.42 * space,
      max = Math.max(1, ...this.columns.flat()),
      base = 821
    for (const [i, k] of camps.entries()) {
      const sum = this.columns.reduce((s, row) => s + row[i], 0)
      this.comparisonTitle(k, i === 0 ? margin : right, 284, i === 0 ? 'left' : 'right', sum * ease(t / 1.25))
    }
    for (let j = 0; j <= 4; j++)
      this.line(margin, base - 109 * j, right, base - 109 * j, hair, j === 0 ? 1.7 : 1)
    for (const [i, year] of years.entries()) {
      const x = margin + space * (i + 0.5)
      for (const [j, k] of camps.entries()) {
        const value = this.columns[i][j],
          q = enter(t, 0.2 + (4.1 * i) / n + 0.052 * j, 1.1),
          h = ((436 * value) / max) * q
        const center = x + (j - 0.5) * (barW + 4)
        this.bar(center - barW / 2, base - h, barW, h, this.accent[k])
        this.layer(enter(q, 0.16, 0.77), 0, 0, () =>
          this.label(fmt(value * q), center, base - h - 24, 27, 680, 'center', ink, barW - 2),
        )
      }
      this.label(
        year + (partial.includes(year) ? '*' : ''),
        x,
        861,
        30,
        500,
        'center',
        muted,
        space - 4,
        mono,
      )
      // Once the paired bars have settled, show the lead in the winner's ink.
      const diff = Math.round(this.columns[i][0]) - Math.round(this.columns[i][1])
      const lead = this.accent[diff > 0 ? 'F:A' : 'F:B']
      const reveal = enter(t, 4.55 + (1.6 * i) / n, 0.55)
      if (diff)
        this.layer(reveal, 0, 9 * (1 - reveal), () => {
          this.bar(x - 26 * reveal, 891, 52 * reveal, 4, lead)
          this.label(`+${fmt(Math.abs(diff))} IC`, x, 923, 26, 750, 'center', lead, space - 5)
        })
    }
  }
  private compareRows(t: number, rows: Pair[], sameScale: boolean) {
    this.comparisonTitle('F:A', margin, 284, 'left')
    this.comparisonTitle('F:B', right, 284, 'right')
    this.line(margin, 326, right, 326)
    const max = Math.max(1, ...rows.flatMap((r) => r.values.map((v) => v ?? 0))),
      step = Math.min(129, 594 / rows.length)
    for (const [i, row] of rows.entries()) {
      const highest = sameScale ? max : Math.max(1, ...row.values.map((v) => v ?? 0)),
        y = 632 + step * (i - (rows.length - 1) * 0.5)
      const show = enter(t, i * 0.17, 0.58),
        grow = ease((t - i * 0.17) / 1.88)
      this.layer(show, 0, 15 * (1 - show), () => {
        this.label(row.name, W / 2, y, 34, 650, 'center', ink, 330)
        for (const [j, k] of camps.entries()) {
          const v = row.values[j],
            sign = j === 0 ? -1 : 1,
            x = W / 2 + sign * 194
          this.bar(x, y - 13, sign * 463, 26, '#20314111')
          this.bar(x, y - 13, (sign * 463 * grow * (v ?? 0)) / highest, 26, this.accent[k])
          this.label(
            (row.estimated?.[j] ? '≈ ' : '') + fmt(v == null ? null : v * grow),
            j === 0 ? margin : right,
            y,
            37,
            720,
            j === 0 ? 'left' : 'right',
            ink,
            178,
          )
        }
      })
    }
  }
  private compare(t: number) {
    const cuts = [
      { at: 0, title: text.byYear, note: text.cost, rows: null },
      ...(this.frontRows.length
        ? [{ at: 9.5, title: text.byFront, note: text.frontNote, rows: this.frontRows }]
        : []),
      { at: this.frontRows.length ? 18.7 : 14, title: text.end, note: text.endNote, rows: this.lastRows },
    ]
    for (const [i, cut] of cuts.entries()) {
      const elapsed = t - cut.at,
        remaining = (cuts[i + 1]?.at ?? 30) - t
      if (elapsed < 0 || remaining <= 0) continue
      const q = enter(elapsed, 0, 0.72) * enter(remaining, 0, 0.57)
      this.title(cut.title, q)
      this.caption(cut.note, q, !cut.rows)
      this.layer(q, 0, 17 * (1 - q), () => {
        if (cut.rows) this.compareRows(elapsed, cut.rows, cut.rows === this.frontRows)
        else this.compareYears(elapsed)
      })
    }
  }
  draw(fraction: number) {
    const t = Math.min(this.duration - 1e-6, fraction * this.duration),
      first = !this.index,
      last = this.index === this.plan.finale!.length - 1
    const fade = enter(t, first ? 0.56 : 0, 0.68) * (1 - enter(t, this.duration - 0.85, 0.75))
    const paper = '#4e7084'
    const hue = this.focus ? this.accent[this.focus] : paper
    this.page(t, mix(paper, hue, enter(t, 0, 1.2) * enter(this.duration - t, 0, 1.2)))
    this.layer(fade, 0, 0, () => {
      this.heading(t)
      if (this.focus) this.report(first ? Math.max(0, t - 0.78 * (1 - enter(t, 4, 3.5))) : t)
      else this.compare(t)
    })
    if (first && t < 1.1) this.layer(1 - enter(t, 0, 1.1), 0, 0, () => this.c.drawImage(this.map, 0, 0))
    if (last) this.layer(enter(t, this.duration - 1.05, 1), 0, 0, () => this.bar(0, 0, W, H, ink))
  }
}
