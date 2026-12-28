import { industrySection } from './industryPage'
import { resourceCharts, economyHeading } from './resourcePage'
import { panels, type Sheet } from './sheets'
import { camps } from '../src/camps'
import { abbreviated, addHours, dateLabel, fmt, lerp, locate, type Dict } from '../src/data'
import { signs, type Sign } from '../src/symbols'
import { chartLabels, face } from './sidebar'
import type { EconomyCurve, EconomyData, EconomySeries, EconomySide } from './economyData'
import type { Side } from './finaleData'
import { enter, ink, muted, mix, tr, type PageArt, type Section } from './pageArt'
import { H, W, type EconomyMetric } from './scene'

type Metric = 'construction' | 'fuel'

const titles = {
  construction: tr('Строительный IC', 'Construction IC'),
  fuel: tr('Топливо', 'Fuel'),
}
const columns = {
  construction: [tr('Стройки', 'Construction'), tr('Ремонт', 'Repairs')],
  fuel: [tr('Запас в конце', 'Final stock'), tr('Приход', 'Total gain'), tr('Расход', 'Total use')],
}
const end = (a: EconomyCurve) => a.at(-1) ?? null
const series = {
  construction: (s: EconomySeries) => [s.totals.built, s.totals.repaired],
  fuel: (s: EconomySeries) => [end(s.fuel), s.totals.gain, s.totals.use],
}
const panel = 1004,
  width = 808
const charts = {
  construction: [
    ['built', tr('Новое строительство · IC', 'New construction · IC')],
    ['buildRate', tr('Стройки · IC в сутки', 'Construction · IC per day')],
    ['repairRate', tr('Ремонт · IC в сутки', 'Repairs · IC per day')],
  ],
  fuel: [
    ['fuel', tr('Запас топлива', 'Stockpile'), 'fuel'],
    ['gain', tr('Приход за сутки', 'Daily supply')],
    ['use', tr('Расход за сутки', 'Daily usage')],
  ],
} as const
const icons: Dict<Path2D> = {}
function pictogram(a: PageArt, key: Sign, x: number, y: number) {
  const c = a.c
  c.save()
  c.translate(x, y - 16)
  c.scale(1.65, 1.65)
  c.fillStyle = ink
  c.fill((icons[key] ??= new Path2D(signs[key])), 'evenodd')
  c.restore()
}
export function sample(curve: EconomyCurve, i: number, f: number) {
  const value = curve[i],
    next = curve[i + 1]
  if (value == null || next == null || f === 0) return value
  return lerp(value, next, f)
}
function chartPeaks(data: EconomyData, metric: Metric, sides: readonly Side[]) {
  return charts[metric].map(([key]) =>
    sides.reduce((m, side) => data.sides[side][key].reduce<number>((max, v) => Math.max(max, v ?? 0), m), 1),
  )
}
function trend(
  a: PageArt,
  data: EconomyData,
  metric: Metric,
  sides: readonly Side[],
  peaks: number[],
  extraHeight: number,
) {
  const { hours } = data,
    from = hours[0],
    until = hours.at(-1)!,
    span = Math.max(1, until - from)
  const x = (hour: number) => 108 + (655 * (hour - from)) / span
  const rows = charts[metric].map(([key, name, icon], j, list) => {
    const step = (795 + extraHeight) / list.length,
      y0 = 214 + j * step,
      bottom = y0 + step - 54,
      top = y0 + 49
    const values = sides.map((k) => data.sides[k][key])
    const y = (v: number) => lerp(bottom, top, v / peaks[j])
    // Build each polyline once. A clip follows the game hour, including
    // irregular save intervals and gaps in observations.
    const paths = values.map((curve) => {
      const path = new Path2D()
      let open = false
      curve.forEach((v, i) => {
        if (v != null) {
          if (open) path.lineTo(x(hours[i]), y(v))
          else path.moveTo(x(hours[i]), y(v))
        }
        open = v != null
      })
      return path
    })
    return { values, paths, name, icon, top, bottom, y0, y }
  })
  const ticks: { year: number; x: number }[] = []
  for (let year = Math.ceil(from / 8760); year <= Math.floor(until / 8760); year++) {
    const p = x(year * 8760)
    if (p - (ticks.at(-1)?.x ?? 0) > 68) ticks.push({ year: year - 5000, x: p })
  }
  return (t: number) => {
    const f = enter(t, 0.45, 7.2),
      hour = lerp(from, until, f),
      i = locate(hours, hour)
    const v = i + 1 < hours.length ? (hour - hours[i]) / Math.max(1, hours[i + 1] - hours[i]) : 0,
      edge = x(hour)
    const c = a.c
    for (const [j, { values, paths, name, icon, top, bottom, y0, y }] of rows.entries()) {
      const q = enter(t, 0.12 * j, 0.58)
      a.layer(q, 0, 12 * (1 - q), () => {
        if (icon) pictogram(a, icon, 108, y0)
        a.label(name, icon ? 163 : 108, y0, 31, 735, 'left', ink, 715, face, -0.55)
        for (const { year, x: pos } of ticks) {
          a.line(pos, top, pos, bottom, '#1a304519')
          if (j === rows.length - 1) a.label(String(year), pos, bottom + 32, 23, 590, 'center', muted)
        }
        a.line(108, bottom, 763, bottom, '#16252c46', 1.6)
        a.line(108, (top + bottom) / 2, 763, (top + bottom) / 2, '#1a304514')
        const current = values.map((curve) => sample(curve, i, v))
        const points = current.map((n) => (n == null ? null : y(n)))
        c.save()
        c.beginPath()
        c.rect(105, top - 8, edge - 105, bottom - top + 16)
        c.clip()
        c.lineCap = 'round'
        c.lineJoin = 'round'
        for (const [idx, path] of paths.entries()) {
          c.lineWidth = 4
          c.strokeStyle = a.accent[sides[idx]]
          c.stroke(path)
        }
        c.restore()
        for (const label of chartLabels(points, top - 2, bottom + 3, 37)) {
          const tone = a.accent[sides[label.index]],
            n = current[label.index]
          if (label.point != null) {
            a.line(edge, label.point, 780, label.point, tone + '59', 1.5)
            a.line(780, label.point, 799, label.y, tone + '80', 1.5)
            c.fillStyle = tone
            c.beginPath()
            c.arc(edge, label.point, 6.2, 0, Math.PI * 2)
            c.fill()
          }
          a.label(
            n == null ? '—' : n < 10000 ? fmt(n) : abbreviated(n),
            924,
            label.y,
            32,
            740,
            'right',
            tone,
            120,
          )
        }
      })
    }
    // Scrubbing gives repeated saves a one-hour slot. Economic time does not.
    const date = addHours(a.repo.meta.frames[data.first - 1 + i].date, hour - hours[i])
    a.bar(edge - 13, 1001 + extraHeight, 26, 4, muted)
    a.label(dateLabel(date, 'month'), edge, 1033 + extraHeight, 25, 700, 'center', ink, 174)
  }
}
function countries(s: EconomySide, key: Metric) {
  return s.leaders[key]
    .filter((tag) => {
      const country = s.countries[tag]
      return country && series[key](country).some((v) => v != null && v > 0)
    })
    .slice(0, 5)
}
function table(
  a: PageArt,
  key: Metric,
  side: Side,
  s: EconomySide,
  ranked: string[],
  y0: number,
  t: number,
  compact = false,
  rowHeight = 0,
) {
  const tone = a.accent[side],
    labels = columns[key],
    totals = series[key](s),
    step = 510 / labels.length
  const value = (n: number | null) => (n == null ? fmt(n) : abbreviated(n))
  a.label(a.names[side], panel, y0, 33, 800, 'left', tone, 285, face, -0.55)
  for (const [i, label] of labels.entries()) {
    const x = panel + width - step * (labels.length - 1 - i)
    if (!rowHeight) a.label(label, x, y0 - 22, 23, 610, 'right', muted, step - 14)
    a.label(value(totals[i]), x, rowHeight ? y0 : y0 + 17, 31, 760, 'right', tone, step - 14)
  }
  const line = y0 + (rowHeight ? 22 : compact ? 45 : 51)
  a.line(panel, line, panel + width, line, tone + '9d', 1.7)
  for (const [j, tag] of ranked.entries()) {
    const y = rowHeight ? line + (j + 0.65) * rowHeight : y0 + (compact ? 73 + j * 35 : 94 + j * 53),
      vals = series[key](s.countries[tag]),
      q = enter(t, 0.32 + 0.14 * j, 0.6)
    a.layer(q, 0, 12 * (1 - q), () => {
      a.country(tag, side, panel, y, 306, rowHeight ? Math.min(27, rowHeight - 4) : 27)
      for (const [i, v] of vals.entries()) {
        const x = panel + width - step * (labels.length - 1 - i)
        a.label(value(v), x, y, rowHeight ? Math.min(29, rowHeight - 2) : 29, 640, 'right', ink, step - 14)
      }
    })
  }
}
const tableStep = 391
function overview(
  a: PageArt,
  data: EconomyData,
  metric: Metric,
  sides: readonly Side[],
  peaks: number[],
  extraHeight = 0,
  compact = false,
) {
  const lines = trend(a, data, metric, sides, peaks, extraHeight)
  // Four camps share column headings. Allocate height to actual country rows
  // so a single-country camp never takes the space of a full five-row table.
  const ranked = sides.map((s) => countries(data.sides[s], metric))
  const total = ranked.reduce((n, tags) => n + tags.length, 0)
  const rowHeight = Math.min(44, 580 / Math.max(1, total))
  return (t: number) => {
    a.line(962, 195, 962, 1008 + extraHeight, mix('#edece1', ink, 0.2))
    lines(t)
    if (compact && sides.length === 4) {
      const labels = columns[metric],
        step = 510 / labels.length
      a.small(tr('За партию', 'Over the game'), panel, 177)
      for (const [j, label] of labels.entries()) {
        const x = panel + width - step * (labels.length - 1 - j)
        a.label(label, x, 177, 24, 610, 'right', muted, step - 14)
      }
      let y = 231
      for (const [j, side] of sides.entries()) {
        table(a, metric, side, data.sides[side], ranked[j], y, t - j * 0.45, true, rowHeight)
        y += 64 + rowHeight * ranked[j].length
      }
      return
    }
    if (!compact)
      a.small(
        (metric === 'construction'
          ? tr('Выработка за партию', 'Gross output')
          : tr('За партию', 'Over the game')) + (t === Infinity ? tr(' · оценка', ' · estimate') : ''),
        panel,
        214,
      )
    for (const [j, k] of sides.entries()) {
      const y = compact ? 211 + 277 * j : 301 + tableStep * j
      table(a, metric, k, data.sides[k], ranked[j], y, t - j * 0.7, compact)
    }
  }
}

export function campEconomySheets(a: PageArt, sides: Side[], metric: Metric, title: string): Sheet[] {
  const data = a.stats.economy!,
    peaks = chartPeaks(data, metric, sides),
    perPage = 4,
    pages = Math.ceil(sides.length / perPage)
  return Array.from({ length: pages }, (_, i) => {
    const start = i * perPage,
      page = sides.slice(start, start + perPage),
      extra = Math.max(0, page.length - 2),
      paperWidth = W,
      extraHeight = extra * tableStep,
      draw = overview(a, data, metric, page, peaks, extraHeight),
      suffix = pages > 1 ? ` · ${i + 1}/${pages}` : ''
    return {
      key: i ? `${metric}-${i + 1}` : metric,
      title: title + suffix,
      camps: page.map((side) => a.names[side]),
      width: paperWidth,
      height: H + extraHeight,
      draw: () => {
        a.headingText(titles[metric] + suffix, 108, 79)
        const step = (paperWidth - 216) / page.length
        for (const [j, side] of page.entries()) {
          const x = 108 + step * j
          a.bar(x, 141, 38, 17, a.accent[side])
          a.label(a.names[side], x + 52, 150, 29, 770, 'left', a.accent[side], step - 66, face)
        }
        draw(Infinity)
      },
    }
  })
}

export function economySection(
  a: PageArt,
  metric: EconomyMetric,
  annualSides: readonly Side[] = camps,
): Section {
  const data = a.stats.economy
  if (!data) throw Error('Missing economic data')
  if (metric === 'industry') return industrySection(a, data, annualSides)
  const screens: ((t: number) => void)[] = []
  const peaks = metric === 'resources' ? [] : chartPeaks(data, metric, annualSides)
  for (let i = 0; i < annualSides.length; i += 4) {
    const group = annualSides.slice(i, i + 4)
    if (metric === 'resources') {
      screens.push(...resourceCharts(a, data, group).screens)
      continue
    }
    const draw = overview(a, data, metric, group, peaks, 0, group.length > 2)
    screens.push((t) => {
      economyHeading(a, titles[metric], group)
      draw(t)
    })
  }
  const first = metric === 'resources' ? 10 : 13
  return {
    sheets: (title) =>
      metric === 'resources'
        ? resourceCharts(a, data, annualSides).sheets
        : [
            panels(
              a,
              metric,
              title,
              screens.map((draw) => () => draw(Infinity)),
            ),
          ],
    seconds: first + Math.max(0, screens.length - 1) * 9,
    draw: (t) => {
      if (!screens.length) {
        a.label(
          tr('Нет данных о производстве ресурсов', 'Resource production unavailable'),
          W / 2,
          H / 2,
          38,
          650,
          'center',
        )
        return
      }
      const i = t < first ? 0 : Math.min(screens.length - 1, 1 + Math.floor((t - first) / 9))
      const time = i ? t - first - (i - 1) * 9 : t
      const q =
        (i ? enter(time, 0, 0.55) : 1) *
        (i === screens.length - 1 ? 1 : enter((i ? 9 : first) - time, 0, 0.59))
      a.layer(q, 0, 12 * (1 - q), () => screens[i](time))
    },
  }
}
