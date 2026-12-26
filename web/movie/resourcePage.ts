import { camps } from '../src/camps'
import { dateLabel, fmt, lerp } from '../src/data'
import { language } from '../src/i18n'
import type { Deficit, EconomyCurve, EconomyData } from './economyData'
import { enter, hair, ink, muted, tr, type PageArt } from './pageArt'
import { face } from './sidebar'
import { W } from './scene'
import type { Sheet } from './sheets'

export const deficitTitle = tr('Дефицит ресурсов', 'Resource shortfalls')

// A reported allocation lasts until the next save. A one-day stoppage must
// keep its full height, and missing observations must break the step path.
function resourcePath(values: EconomyCurve, x: number[], y: (n: number) => number) {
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

export function deficitRows(data: EconomyData) {
  const entries = (balance: boolean) =>
    Object.entries(balance ? (data.balances ?? {}) : data.resources).map(([key, names]) => {
      const sides = camps.map((k) => (balance ? data.sides[k].balances! : data.sides[k].resources)[key])
      const max = sides.reduce((m, s) => s.missing.reduce<number>((n, v) => Math.max(n, v ?? 0), m), 0)
      return { key, name: names[language], sides, max, balance }
    })
  return [...entries(false).sort((a, b) => b.max - a.max), ...entries(true)]
}

const amount = (v: number) => (v > 0 && v < 0.05 ? '<' + fmt(0.1, 1) : fmt(v, 1))
const left = 176,
  right = 1006,
  table = 1056
export function economyHeading(a: PageArt, title: string) {
  a.headingText(title, 108, 91, 785)
  for (const [j, k] of camps.entries()) {
    const x = j ? 1812 : 940,
      sign = j ? -1 : 1
    a.bar(x, 85, sign * 41, 18, a.accent[k])
    a.label(a.names[k], x + sign * 55, 94, 29, 770, j ? 'right' : 'left', a.accent[k], 361, face)
  }
}

function peakLabel(a: PageArt, data: EconomyData, s: Deficit, k: number, y: number, visible: boolean) {
  const side = camps[k],
    tone = a.accent[side],
    { peak } = s
  if (!visible) return
  a.bar(table, y - 10, 15, 20, tone)
  if (!peak) {
    a.label(s.missing.some((v) => v != null) ? '0' : '—', 1178, y, 31, 740, 'right', tone)
    return
  }
  const date = a.repo.meta.frames[data.first - 1 + peak.index].date
  a.label(amount(s.missing[peak.index]!), 1178, y, 32, 780, 'right', tone, 99)
  a.label(dateLabel(date, 'short'), 1288, y, 25, 580, 'center', ink, 183)
  a.country(peak.tag, side, 1405, y, 302, 25)
  a.label(amount(peak.amount), 1812, y, 29, 730, 'right', ink, 94)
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
    const color = a.accent[camps[j]]
    c.fillStyle = color + '2a'
    c.fill(fill)
    c.strokeStyle = color + 'ee'
    c.lineWidth = 2.65
    c.lineJoin = 'round'
    c.stroke(path)
  }
  c.restore()
}

function dot(a: PageArt, j: number, x: number, y: number) {
  const c = a.c
  c.beginPath()
  c.arc(x, y, 6.7, 0, Math.PI * 2)
  c.strokeStyle = '#f7f6ee'
  c.lineWidth = 3
  c.stroke()
  c.fillStyle = a.accent[camps[j]]
  c.fill()
}

type Row = ReturnType<typeof deficitRows>[number]
function plots(a: PageArt, data: EconomyData, rows: Row[], step: number) {
  const { dates, ticks } = timeAxis(data, left, right)
  const curves = rows.map((row, i) => {
    const title = 242 + i * step,
      top = title + 35,
      base = title + step - 74
    const y = (v: number) => lerp(base, top, v / (row.max || 1))
    const paths = row.sides.map((s) => resourcePath(s.missing, dates, y))
    return { ...row, title, top, base, paths, y }
  })
  return (t: number) => {
    economyHeading(a, deficitTitle)
    a.label(
      tr('Непокрытый спрос производства и энергетики, ед.', 'Unmet demand from production and energy, units'),
      108,
      166,
      26,
      580,
      'left',
      muted,
      896,
    )
    a.label(tr('Пик лагеря', 'Camp peak'), 1178, 166, 23, 630, 'right', muted, 138)
    a.label(tr('Дата', 'Date'), 1288, 166, 23, 630, 'center', muted)
    a.label(
      tr('Больше всего в этот день', 'Largest share on that day'),
      1405,
      166,
      23,
      630,
      'left',
      muted,
      407,
    )
    a.line(108, 197, 1812, 197, hair, 1.6)
    const progress = enter(t, 0.2, 6.2),
      edge = lerp(left, right, progress)
    for (const [i, row] of curves.entries()) {
      const { title, top, base, name } = row
      if (i) a.line(108, title - 27, 1812, title - 27, hair)
      const note = row.balance
        ? tr(' · суммарный дефицит по балансу стран', ' · sum of national deficits')
        : ''
      a.label(name + note, 108, title, 30, 760, 'left', ink, 890, face, -0.5)
      for (const tick of ticks) {
        a.line(tick.x, top, tick.x, base, '#2030401b')
        a.label(String(tick.year), tick.x, base + 21, 20, 550, tick.x === left ? 'left' : 'center', muted)
      }
      if (row.max) {
        for (const v of [0, 0.5, 1])
          a.label(amount(v * row.max), left - 13, row.y(v * row.max), 19, 570, 'right', muted, 62)
        a.line(left, top, right, top, '#20304016')
      }
      a.line(left, base, right, base, '#20304042')
      a.line(left, (top + base) / 2, right, (top + base) / 2, '#20304016')
      drawCurves(a, row.paths, left, edge, top, base)
      for (const [j, s] of row.sides.entries()) {
        const peak = s.peak
        const visible = peak ? dates[peak.index] <= edge : progress === 1
        if (peak && visible) dot(a, j, dates[peak.index], row.y(s.missing[peak.index]!))
        peakLabel(a, data, s, j, (top + base) / 2 + (j - 0.5) * 50, visible)
      }
    }
  }
}

const flowTitle = tr('Количество ресурсов', 'Resource quantities')
const metrics = ['produced', 'available'] as const
const columns = [
  tr('Собственное производство, ед.', 'Domestic production, units'),
  tr('Доступно после торговли и передач, ед.', 'Available after trade and transfers, units'),
]

// Both panels of one resource share a scale. The recorded allocation can
// exceed domestic output or become negative if export commitments remain.
export function flowRows(data: EconomyData) {
  return Object.entries(data.flows ?? {})
    .map(([key, names]) => {
      let low = 0,
        high = 0
      const panels = metrics.map((field) =>
        camps.map((side) => {
          const values = data.sides[side].flows![key][field]
          let peak = -1
          for (const [i, v] of values.entries())
            if (v != null) {
              if (peak < 0 || v > values[peak]!) peak = i
              high = Math.max(high, v)
              low = Math.min(low, v)
            }
          return { values, peak }
        }),
      )
      return { key, name: names[language], panels, high, low }
    })
    .sort((a, b) => b.high - a.high)
}

type FlowRow = ReturnType<typeof flowRows>[number]
function flowPlots(a: PageArt, data: EconomyData, rows: FlowRow[], step: number) {
  const axes = columns.map((caption, j) => {
    const x = 108 + j * 881,
      left = x + 76,
      right = x + 823
    return { caption, x, left, right, ...timeAxis(data, left, right) }
  })
  const plots = rows.map(({ name, panels, high, low }, i) => {
    const title = 242 + i * step,
      top = title + 36,
      base = title + step - 74
    const y = (v: number) => lerp(base, top, (v - low) / (high - low || 1))
    const values = low < 0 ? [high, 0, low] : [high, high / 2, 0]
    const ticks = values.filter((n, j) => !j || y(n) - y(values[j - 1]) >= 22)
    return {
      name,
      title,
      top,
      base,
      ticks,
      y,
      panels: panels.map((sides, k) => ({
        sides,
        paths: sides.map((r) => resourcePath(r.values, axes[k].dates, y)),
      })),
    }
  })
  return (t: number) => {
    economyHeading(a, flowTitle)
    for (const { caption, x } of axes) a.label(caption, x, 165, 29, 690, 'left', muted, 823, face)
    a.line(108, 197, 1812, 197, hair, 1.6)
    const progress = enter(t, 0.2, 6.2)
    for (const [i, { name, title, top, base, ticks, y, panels }] of plots.entries()) {
      if (i) a.line(108, title - 27, 1812, title - 27, hair)
      for (const [k, { sides, paths }] of panels.entries()) {
        const { x, left, right, dates, ticks: years } = axes[k],
          edge = lerp(left, right, progress)
        a.label(name, x, title, 30, 760, 'left', ink, 224, face, -0.5)
        for (const tick of years) {
          a.line(tick.x, top, tick.x, base, '#2030401b')
          a.label(String(tick.year), tick.x, base + 21, 20, 550, tick.x === left ? 'left' : 'center', muted)
        }
        for (const v of ticks) {
          a.label(amount(v), left - 12, y(v), 19, 570, 'right', muted, 67)
          a.line(left, y(v), right, y(v), v === 0 ? '#20304058' : '#20304021')
        }
        drawCurves(a, paths, left, edge, top, base)
        if (!sides.some((s) => s.peak >= 0))
          a.label('—', (left + right) / 2, (top + base) / 2, 26, 570, 'center', muted)
        if (sides.some((s) => s.peak >= 0 && dates[s.peak] <= edge))
          a.label(tr('Пики', 'Peaks'), right - 528, title, 21, 550, 'right', muted, 64)
        for (const [j, { values, peak }] of sides.entries()) {
          if (peak < 0 || dates[peak] > edge) continue
          const tone = a.accent[camps[j]],
            px = right - (1 - j) * 269,
            value = values[peak]!
          if (value !== 0) dot(a, j, dates[peak], y(value))
          const date = a.repo.meta.frames[data.first - 1 + peak].date
          a.label(amount(value), px - 138, title, 28, 770, 'right', tone, 108)
          if (value !== 0) a.label(dateLabel(date, 'short'), px, title, 20, 530, 'right', muted, 126)
        }
      }
    }
  }
}

export function resourceCharts(a: PageArt, data: EconomyData) {
  const screens: ((t: number) => void)[] = [],
    sheets: Sheet[] = []
  function add<T>(
    key: string,
    title: string,
    rows: T[],
    drawRows: (a: PageArt, data: EconomyData, rows: T[], step: number) => (t: number) => void,
    step: number,
  ) {
    for (let i = 0; i < rows.length; i += 4) {
      const section = rows.slice(i, i + 4)
      screens.push(drawRows(a, data, section, Math.min(280, 825 / section.length)))
    }
    for (let i = 0; i < rows.length; i += 10) {
      const section = rows.slice(i, i + 10),
        draw = drawRows(a, data, section, step)
      sheets.push({
        key: key + (i === 0 ? '' : '-' + (i / 10 + 1)),
        title,
        width: W,
        height: 254 + step * section.length,
        draw: () => draw(Infinity),
      })
    }
  }
  add('resource-deficits', deficitTitle, deficitRows(data), plots, 245)
  add('resource-amounts', flowTitle, flowRows(data), flowPlots, 284)
  return { screens, sheets }
}
