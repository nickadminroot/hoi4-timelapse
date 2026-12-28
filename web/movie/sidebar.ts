import { msg } from '../src/i18n'
import { abbreviated, clamp, type Moment, type Replay, type Snapshot } from '../src/data'
import { chartAxis, chartLines, chartScale, chartWindow, type ChartScale } from '../src/chartWindow'
import { mainCurves, curveTitles } from '../src/losses'
import { hex, rgb } from '../src/style'
import { advantage, chartLabel, frontNumber, rowLabel } from '../src/frontDisplay'
import { filmDisplay, type FilmSide, type frontSummary } from './fronts'
import { column, smooth, wrap, type Scene, type Schedule } from './scene'
import { troopCurve } from './reconstruction'
import { sidebarLabels, sidebarUnits, type Column, type SidebarUnits } from './sidebarUnits'

export type Plot = {
  timeline?: Parameters<typeof chartLines>[0]
  scale: ChartScale
  rows: Column[]
  overview?: SidebarUnits
}
export type Trend = Plot & { key: string }
export type Summary = NonNullable<ReturnType<typeof frontSummary>>
export const sans = '"Roboto Condensed Variable",sans-serif'
export const face = '"Manrope Variable",sans-serif'
const ink = '#101820'
const { x: left, top, width, step } = column,
  right = left + width
export const movieTitles: Record<(typeof mainCurves)[number], string> = {
  est_mil_ic: msg.movieProduction,
  soldiers: msg.manpower,
  owned_ground_ic: `${msg.groundEquipment} · ${msg.lossesUnits}`,
  owned_aircraft: msg.aircraft,
  owned_naval_ic: msg.warships,
  observed_casualties: msg.dashboardCasualties,
  loss_ground_ic: msg.movieGroundLoss,
  loss_aircraft: msg.aircraftLost,
  loss_naval_ic: msg.shipsLost,
}

// Keep the in-game hue while giving the thin lines and numbers enough contrast on water.
export function printColor(color: number) {
  const [r, g, b] = rgb(color)
  const luma = 0.24 * r + 0.66 * g + 0.1 * b
  const channel = (n: number) => Math.min(255, Math.max(0, Math.round((n - luma) * 1.5 + Math.min(luma, 78))))
  return hex(channel(r) * 65536 + channel(g) * 256 + channel(b))
}

// The labels follow their dots. Subtracting one line height per rank turns
// the minimum-spacing constraint into a simple ordering constraint. Pool only
// overlapping neighbours so each cluster stays centred on its actual points.
export function chartLabels(points: (number | null)[], top: number, bottom: number, gap = 22) {
  const labels = points.map((point, index) => ({ point, index, y: point ?? bottom }))
  labels.sort((a, b) => a.y - b.y)
  const groups: { center: number; count: number }[] = []
  for (const [i, label] of labels.entries()) {
    let center = label.y - i * gap,
      count = 1
    while (groups.length && groups.at(-1)!.center > center) {
      const prev = groups.pop()!
      center = (prev.center * prev.count + center * count) / (prev.count + count)
      count += prev.count
    }
    groups.push({ center, count })
  }
  const limit = bottom - (labels.length - 1) * gap
  let i = 0
  for (const { center, count } of groups) {
    const start = clamp(center, top, limit)
    for (let j = 0; j < count; j++, i++) labels[i].y = start + i * gap
  }
  return labels
}

export function alliancePlots(repo: Replay, codes: string[], scale: ChartScale): Trend[] {
  return mainCurves.map((key) => {
    const rows = codes.map((code) => ({ values: repo.clock.map((_, i) => repo.atIndex(code, key, i)) }))
    return { key, scale, rows, overview: sidebarUnits(repo, codes, key, rows) }
  })
}

export class Sidebar {
  readonly codes: string[]
  readonly plots: Trend[]
  readonly captions: (Schedule['captions'][number] & { lines: string[] })[]
  constructor(
    readonly ctx: CanvasRenderingContext2D,
    readonly repo: Replay,
    readonly scene: Scene,
    timeline: Schedule,
    readonly pigment: (code: string, snap: Snapshot) => number,
  ) {
    this.codes = Object.keys(scene.legend)
    this.plots = alliancePlots(repo, this.codes, chartScale(scene.plotScale))
    if (scene.reconstruction?.length) {
      const plot = this.plots.find((p) => p.key === 'soldiers')!
      Object.assign(plot, troopCurve(repo, this.codes, plot.rows, scene.reconstruction))
    }
    ctx.font = `760 28px ${face}`
    this.captions = timeline.captions.map((c) => ({
      ...c,
      lines: wrap(c.text, width, (s) => ctx.measureText(s).width),
    }))
    ctx.font = `800 30px ${face}`
    for (const { heading } of this.captions)
      if (heading && ctx.measureText(heading).width > width * 1.08)
        throw Error(`Shorten the comment heading: ${heading}`)
  }
  private label(
    text: string,
    x: number,
    y: number,
    size: number,
    weight = 640,
    align: CanvasTextAlign = 'left',
    max = width,
    color = ink,
    family = sans,
  ) {
    const c = this.ctx
    c.font = `${weight} ${size}px ${family}`
    c.fillStyle = color
    c.textAlign = align
    c.textBaseline = 'middle'
    c.fillText(text, x, y, max)
  }
  private line(x: number, y: number, w: number, color: string, h = 3) {
    this.ctx.fillStyle = color
    this.ctx.fillRect(x, y - h / 2, w, h)
  }
  private clock(m: Moment) {
    const [date, time] = this.repo.date(m.clock).split(' ')
    const [year, month, day] = date.split('-')
    for (const [i, text] of [day, msg.movieMonths[Number(month) - 1], year].entries())
      this.label(text, left + [0, 54, 141][i], 24, 29, 800, 'left', [44, 78, 102][i], ink, face)
    this.label(time, left, 56, 20, 760, 'left', 82, ink, face)
  }
  private date(m: Moment, sec: number) {
    const note = this.captions.find((c) => c.start <= sec && sec < c.end)
    if (!note?.heading) this.clock(m)
    if (!note) return
    const c = this.ctx
    c.save()
    const fadeIn = note.heading && note.start === 0 ? 1 : sec - note.start
    const fadeOut = note.heading && note.end === this.scene.seconds ? 1 : note.end - sec
    c.globalAlpha = smooth(Math.min(fadeIn, fadeOut) / 0.26)
    if (note.heading) {
      this.label(note.heading, left, 32, 30, 800, 'left', width, ink, face)
      this.line(left, 63, 72, '#236656', 4)
    }
    for (const [i, line] of note.lines.entries())
      this.label(line, left, 94 + 32 * i, 28, 760, 'left', width, ink, face)
    c.restore()
  }
  private legend(names: string[], colors: string[], y: number) {
    const slot = width / names.length
    const c = this.ctx
    if (names.length === 4) {
      c.font = `720 18px ${sans}`
      const widths = names.map((name) => c.measureText(name).width)
      const scale = (width - 4 * 17) / widths.reduce((a, b) => a + b)
      let x = left
      for (const [i, name] of names.entries()) {
        const w = widths[i] * scale
        this.line(x, y + 3, 5, colors[i], 16)
        this.label(name, x + 9, y + 3, 18, 720, 'left', w, colors[i])
        x += w + 17
      }
      return
    }
    c.font = `680 20px ${sans}`
    const stacked = names.some((s) => c.measureText(s).width > slot - 36)
    for (const [i, name] of names.entries()) {
      const x = left + slot * i
      if (!stacked) {
        this.line(x, y, 23, colors[i], 4)
        this.label(name, x + 31, y, 20, 680, 'left', slot - 36, colors[i])
        continue
      }
      // Long faction names share two lines, with a small stroke beside each.
      c.font = `680 18px ${sans}`
      const measure = (s: string) => c.measureText(s).width
      const limit = slot - 15
      const words = name.trim().split(/\s+/)
      let lines = [name]
      let widest = measure(name)
      for (let n = 1; widest > limit && n < words.length; n++) {
        const pair = [words.slice(0, n).join(' '), words.slice(n).join(' ')]
        const w = Math.max(...pair.map(measure))
        if (w < widest) {
          widest = w
          lines = pair
        }
      }
      this.line(x, y + 4, 3, colors[i], lines.length === 1 ? 16 : 30)
      for (const [j, line] of lines.entries())
        this.label(line, x + 9, y + 4 + (j - (lines.length - 1) / 2) * 18, 18, 680, 'left', limit, colors[i])
    }
  }
  private spark(
    plot: Plot,
    m: Moment,
    colors: string[],
    x: number,
    y: number,
    space: number,
    h: number,
    current?: (number | null)[],
  ) {
    const c = this.ctx,
      { overview, scale } = plot,
      rows = overview?.costs ?? plot.rows
    const axisTime = plot.timeline ?? this.repo
    const range = chartWindow(axisTime.clock, rows, scale, m.clock)
    const { lines, lo, hi } = chartLines(axisTime, rows, scale, range, current)
    const compact = space < 130
    const w = compact ? space : space - 85
    // Keep the newest sample on the right even in the first hour of a series.
    const axis = chartAxis({ ...range, a: Math.min(range.a, range.b - 1) }, x - 3, x + w + 3)
    const endX = axis.x(range.b)
    const at = (v: number) => y + h - ((v - lo) / (hi - lo)) * h
    c.lineJoin = c.lineCap = 'round'
    const points = lines.map(({ end }) => (end == null ? null : at(end)))
    for (const [i, { segments }] of lines.entries()) {
      c.beginPath()
      for (const segment of segments) {
        for (const [j, [t, n]] of segment.entries()) {
          if (j) c.lineTo(axis.x(t), at(n))
          else c.moveTo(axis.x(t), at(n))
        }
      }
      c.lineWidth = compact ? 2 : 2.7
      c.strokeStyle = colors[i]
      c.stroke()
      const point = points[i]
      if (point != null) {
        c.beginPath()
        c.arc(endX, point, compact ? 2.5 : 3.6, 0, 2 * Math.PI)
        c.fillStyle = colors[i]
        c.fill()
      }
    }
    const captions =
      overview &&
      sidebarLabels(
        overview,
        m,
        lines.map((line) => line.end),
      )
    const four = points.length === 4
    const labels = four ? chartLabels(points, y - 6, y + h + 10, 18) : chartLabels(points, y - 6, y + h + 5)
    for (const [rank, label] of labels.entries()) {
      const { point, index } = label
      const value = lines[index].end
      const text = captions?.[index] ?? (value == null ? '—' : abbreviated(value))
      const color = colors[index]
      if (compact) {
        // Four small loss plots only have room below. Keep the same vertical order.
        this.label(text, x, y + h + 22 + rank * 22, 19, 700, 'left', space, color)
        continue
      }
      const tx = x + w + 16
      // A short connector only appears when a label has moved away from its dot.
      if (point != null && point !== label.y) {
        c.save()
        c.globalAlpha *= 0.75 * smooth(Math.abs(point - label.y) / 5)
        c.strokeStyle = color
        c.lineWidth = 1.5
        c.beginPath()
        c.moveTo(endX + 3, point)
        c.bezierCurveTo(endX + 9, point, tx - 10, label.y, tx - 4, label.y)
        c.stroke()
        c.restore()
      }
      this.label(text, tx, label.y + 1.5, four ? 18 : 21, 690, 'left', right - tx, color)
    }
  }
  private row(title: string, plot: Plot, m: Moment, colors: string[], y: number) {
    this.label(title, left, y + 12, 20, 590)
    this.spark(plot, m, colors, left + 1, y + 31, width - 1, step - 50)
  }
  private comparison({ title, sides }: Summary, m: Moment, trends: Trend[]) {
    const { primary, rows } = filmDisplay(this.repo, this.scene.front!)
    const colors = sides.map((side) => printColor(this.pigment(side.camp ?? side.tag, m.left)))
    this.label(title, left, 229, 23, 730)
    this.legend(
      sides.map((s) => s.label),
      colors,
      267,
    )
    const amount = (s: FilmSide, k: string) => frontNumber(k, s.values[k]).replace(/^[≈≥≤]\s*/, '')
    const [a, b] = sides
    let y = 313
    for (const [i, key] of [primary, ...rows].entries()) {
      this.label(amount(a, key), left, y, i ? 20 : 24, 720, 'left', 87, colors[0])
      this.label(rowLabel(key), left + width / 2, y, 18, 580, 'center', 125)
      this.label(amount(b, key), right, y, i ? 20 : 24, 720, 'right', 87, colors[1])
      const share = advantage(key, a.values[key], b.values[key])
      if (key === 'supply_ratio') {
        if (a.values[key]) this.line(left, y + 18, ((width / 2 - 1) * a.values[key]) / 100, colors[0])
        if (b.values[key]) this.line(right, y + 18, ((1 - width / 2) * b.values[key]) / 100, colors[1])
      } else if (share != null) {
        this.line(left, y + 18, Math.max(0, width * share - 1), colors[0])
        this.line(right, y + 18, -Math.max(0, width * (1 - share) - 1), colors[1])
      }
      // Ten custom rows still leave room for both the loss curves and the area chart.
      y += Math.min(46, (this.scene.plot?.length ? 400 : 500) / (1 + rows.length))
    }
    if (!trends.length) return
    if (trends.length === 3) this.label(msg.losses, left, y + 7, 21, 650)
    const w = (width + 12) / trends.length - 12
    for (const [i, trend] of trends.entries()) {
      const x = left + i * (w + 12)
      this.label(trends.length === 3 ? curveTitles[i] : chartLabel(trend.key), x, y + 36, 18, 600, 'left', w)
      this.spark(
        trend,
        m,
        colors,
        x,
        y + 58,
        w,
        69,
        sides.map((s) => s.values[trend.key]),
      )
    }
  }
  draw(
    m: Moment,
    sec: number,
    opacity: number,
    summary: Summary | null | undefined,
    trends: Trend[],
    regional?: Plot,
    lowerOpacity = 0,
  ) {
    const c = this.ctx,
      scene = this.scene
    c.save()
    this.date(m, sec)
    const color = (k: string) => printColor(this.pigment(k, m.left))
    const area = (y: number) => {
      const codes = scene.plot!
      if (summary)
        this.legend(
          codes.map((k) => scene.legend[k]),
          codes.map(color),
          y - 31,
        )
      this.row(msg.movieArea(scene.plotArea || msg.movieEurope), regional!, m, codes.map(color), y)
    }
    // Front and alliance labels share coordinates. Fade one out before the other enters.
    const covered = Math.max(opacity, lowerOpacity)
    const graphOpacity = summary ? smooth(2 * covered - 1) : 1
    if (summary && covered < 0.5) {
      c.globalAlpha = smooth(1 - 2 * covered)
      this.comparison(summary, m, trends)
      if (regional) area(954)
    }
    if (graphOpacity > 0) {
      const colors = this.codes.map(color)
      c.globalAlpha = graphOpacity
      this.legend(
        this.codes.map((k) => scene.legend[k]),
        colors,
        220,
      )
      for (const [i, plot] of this.plots.entries()) {
        const y = top + i * step
        c.globalAlpha = graphOpacity * (1 - (i < 5 ? opacity : lowerOpacity))
        if (!c.globalAlpha) continue
        if (i === 0 && regional) area(y)
        else this.row(movieTitles[plot.key], plot, m, colors, y)
      }
    }
    c.restore()
  }
}
