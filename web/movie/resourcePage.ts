import { camps } from '../src/camps'
import { dateLabel, fmt, lerp } from '../src/data'
import { language } from '../src/i18n'
import type { EconomyCurve, EconomyData } from './economyData'
import type { Side } from './finaleData'
import { enter, hair, ink, muted, tr, type PageArt } from './pageArt'
import { face } from './sidebar'
import { W } from './scene'
import type { Sheet } from './sheets'

// A reported allocation lasts until the next save. A one-day stoppage must
// keep its full height, and missing observations must break the step path.
export function resourcePath(values: EconomyCurve, x: number[], y: (n: number) => number) {
  const path = new Path2D()
  const fill = new Path2D()
  let open = false
  for (const [i, v] of values.entries()) {
    if (v == null) {
      open = false
      continue
    }
    const left = x[i],
      right = x[i + 1] ?? left,
      top = y(v)
    if (open) path.lineTo(left, top)
    else path.moveTo(left, top)
    path.lineTo(right, top)
    if (v) fill.rect(left, top, right - left, y(0) - top)
    open = true
  }
  return { path, fill }
}

const amount = (v: number) => (v > 0 && v < 0.05 ? '<' + fmt(0.1, 1) : fmt(v, 1))
type ResourcePage = {
  codes: readonly Side[]
  start: number
  width: number
  title: string
}
const peakWidth = 269
export function economyHeading(a: PageArt, title: string, codes: readonly Side[] = camps, width = W) {
  a.headingText(title, 108, 91, 785)
  const legend = codes.length === 4 ? 858 : 940
  const col = (width - 108 - legend) / codes.length
  for (const [j, k] of codes.entries()) {
    const sign = codes.length === 2 && j === 1 ? -1 : 1
    const x = sign < 0 ? width - 108 : legend + j * col
    a.bar(x, 85, sign * 41, 18, a.accent[k])
    a.label(a.names[k], x + sign * 55, 94, 29, 770, sign < 0 ? 'right' : 'left', a.accent[k], col - 75, face)
  }
}

function timeAxis(data: EconomyData, left: number, right: number) {
  const { hours } = data,
    start = hours[0],
    last = hours.at(-1)!
  const x = (h: number) => lerp(left, right, (h - start) / (last - start))
  const dates = hours.map(x)
  const ticks: { year: number; x: number }[] = []
  // Use calendar boundaries, including a partial first year, on every plot.
  for (let y = Math.floor(start / 8760); y * 8760 < last; y++) {
    const pos = x(Math.max(start, y * 8760))
    if (pos - (ticks.at(-1)?.x ?? 0) > 70 && right - pos >= 24) ticks.push({ year: y - 5000, x: pos })
  }
  return { dates, ticks }
}

function drawCurves(
  a: PageArt,
  codes: readonly Side[],
  paths: ReturnType<typeof resourcePath>[],
  left: number,
  edge: number,
  top: number,
  base: number,
) {
  const c = a.c
  c.save()
  c.beginPath()
  c.rect(left - 2, top - 9, edge - left + 4, base - top + 15)
  c.clip()
  for (const [j, { path, fill }] of paths.entries()) {
    const color = a.accent[codes[j]]
    c.fillStyle = color + '2a'
    c.fill(fill)
    c.strokeStyle = color + 'ee'
    c.lineWidth = 2.65
    c.lineJoin = 'round'
    c.stroke(path)
  }
  c.restore()
}

function dot(a: PageArt, side: Side, x: number, y: number) {
  const c = a.c
  c.beginPath()
  c.arc(x, y, 6.7, 0, Math.PI * 2)
  c.strokeStyle = '#f7f6ee'
  c.lineWidth = 3
  c.stroke()
  c.fillStyle = a.accent[side]
  c.fill()
}

const flowTitle = tr('Производство ресурсов', 'Resource production')
const flowCaption = tr('Собственное производство, ед.', 'Domestic production, units')

export function flowRows(data: EconomyData, codes: readonly Side[] = camps) {
  return Object.entries(data.flows ?? {})
    .map(([key, names]) => {
      let low = 0,
        high = 0
      const sides = codes.map((side) => {
        const values = data.sides[side].flows![key].produced
        let peak = -1
        for (const [i, v] of values.entries()) {
          if (v == null) continue
          if (peak < 0 || v > values[peak]!) peak = i
          high = Math.max(high, v)
          low = Math.min(low, v)
        }
        return { values, peak }
      })
      return { key, name: names[language], sides, high, low }
    })
    .sort((a, b) => b.high - a.high)
}

type FlowRow = ReturnType<typeof flowRows>[number]
function flowPlots(a: PageArt, data: EconomyData, rows: FlowRow[], step: number, page: ResourcePage) {
  const { codes, start, width } = page
  const pitch = Math.min(peakWidth, (width / 2 - 393) / codes.length)
  const axis = (x: number, right: number) => {
    const left = x + 76
    return {
      x,
      left,
      right,
      peaks: right - codes.length * pitch,
      ...timeAxis(data, left, right),
    }
  }
  const columns = [axis(108, width / 2 - 29), axis(width / 2 + 29, width - 108)]
  const plots = rows.map(({ name, sides: all, high, low }, i) => {
    const column = i % columns.length
    const span = column === 0 && i === rows.length - 1
    const panel = span ? axis(108, width - 108) : columns[column]
    const title = 242 + Math.floor(i / columns.length) * step,
      top = title + 36,
      base = title + step - 74
    const y = (v: number) => lerp(base, top, (v - low) / (high - low || 1))
    const values = low < 0 ? [high, 0, low] : [high, high / 2, 0]
    const ticks = values.filter((n, j) => !j || y(n) - y(values[j - 1]) >= 22)
    const sides = all.slice(start, start + codes.length)
    const paths = sides.map((s) => resourcePath(s.values, panel.dates, y))
    return { name, title, top, base, ticks, y, sides, paths, panel }
  })
  return (t: number) => {
    economyHeading(a, page.title, codes, width)
    a.label(flowCaption, 108, 165, 29, 690, 'left', muted, width - 216, face)
    a.line(108, 197, width - 108, 197, hair, 1.6)
    const progress = enter(t, 0.2, 6.2)
    for (const [i, { name, title, top, base, ticks, y, sides, paths, panel }] of plots.entries()) {
      const { x, left, right, peaks, dates, ticks: years } = panel
      const edge = lerp(left, right, progress)
      if (i >= columns.length) a.line(x, title - 27, right, title - 27, hair)
      a.label(name, x, title, 30, 760, 'left', ink, peaks - x - 80, face, -0.5)
      for (const tick of years) {
        a.line(tick.x, top, tick.x, base, '#2030401b')
        a.label(String(tick.year), tick.x, base + 21, 20, 550, tick.x === left ? 'left' : 'center', muted)
      }
      for (const v of ticks) {
        a.label(amount(v), left - 12, y(v), 19, 570, 'right', muted, 67)
        a.line(left, y(v), right, y(v), v === 0 ? '#20304058' : '#20304021')
      }
      drawCurves(a, codes, paths, left, edge, top, base)
      if (!sides.some((s) => s.peak >= 0))
        a.label('—', (left + right) / 2, (top + base) / 2, 26, 570, 'center', muted)
      if (sides.some((s) => s.peak >= 0 && dates[s.peak] <= edge))
        a.label(tr('Пики', 'Peaks'), peaks, title, 21, 550, 'right', muted, 64)
      for (const [j, { values, peak }] of sides.entries()) {
        if (peak < 0 || dates[peak] > edge) continue
        const tone = a.accent[codes[j]],
          px = peaks + (j + 1) * pitch,
          value = values[peak]!
        if (value !== 0) dot(a, codes[j], dates[peak], y(value))
        const date = a.repo.meta.frames[data.first - 1 + peak].date
        const gap = Math.min(138, pitch * 0.56)
        a.label(amount(value), px - gap, title, 28, 770, 'right', tone, Math.min(108, pitch - gap - 10))
        if (value !== 0) a.label(dateLabel(date, 'short'), px, title, 20, 530, 'right', muted, gap - 12)
      }
    }
  }
}

function resourceSheets(
  a: PageArt,
  data: EconomyData,
  codes: readonly Side[],
  screens?: ((t: number) => void)[],
) {
  const sheets: Sheet[] = []
  const extra = Math.max(0, Math.min(4, codes.length) - 2)
  const width = W + 2 * extra * peakWidth
  const rows = flowRows(data, codes)
  const rowCount = (section: FlowRow[]) => Math.ceil(section.length / 2)
  const step = 284,
    key = 'resource-amounts',
    title = flowTitle
  if (screens) {
    const page = { codes, start: 0, width: W, title }
    const perScreen = 8
    for (let i = 0; i < rows.length; i += perScreen) {
      const section = rows.slice(i, i + perScreen)
      screens.push(flowPlots(a, data, section, Math.min(280, 825 / rowCount(section)), page))
    }
  }
  // Slice only after ranking and scaling all camps, including later pages.
  const pages = Math.ceil(rows.length / 10) * Math.ceil(codes.length / 4)
  let n = 0
  for (let i = 0; i < rows.length; i += 10) {
    const section = rows.slice(i, i + 10)
    for (let start = 0; start < codes.length; start += 4) {
      n++
      const label = !screens && pages > 1 ? `${title} · ${n}/${pages}` : title
      const page = {
        codes: codes.slice(start, start + 4),
        start,
        width,
        title: label,
      }
      const draw = flowPlots(a, data, section, step, page)
      sheets.push({
        key: n === 1 ? key : `${key}-${n}`,
        title: label,
        camps: page.codes.map((side) => a.names[side]),
        width,
        height: 254 + step * rowCount(section),
        draw: () => draw(Infinity),
      })
    }
  }
  return sheets
}

export function resourceCharts(a: PageArt, data: EconomyData, codes: readonly Side[] = camps) {
  const screens: ((t: number) => void)[] = []
  const sheets = resourceSheets(a, data, codes, screens)
  return { screens, sheets }
}

export function campResourceSheets(a: PageArt, sides: Side[]): Sheet[] {
  return sides.length ? resourceSheets(a, a.stats.economy!, sides) : []
}
