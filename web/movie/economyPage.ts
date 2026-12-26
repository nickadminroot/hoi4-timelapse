import { industrySection } from './industryPage'
import { resourceCharts, economyHeading } from './resourcePage'
import { panels, type Sheet } from './sheets'
import { camps } from '../src/camps'
import { abbreviated, addHours, clamp, dateLabel, fmt, lerp, locate, type Dict } from '../src/data'
import { language, msg } from '../src/i18n'
import { signs, type Sign } from '../src/symbols'
import { chartLabels, face } from './sidebar'
import type { EconomyCurve, EconomyData, EconomySeries, EconomySide, ResourceSeries } from './economyData'
import type { Side } from './finaleData'
import { enter, ink, muted, mix, tr, type PageArt, type Section } from './pageArt'
import { H, W, type EconomyMetric } from './scene'

type Metric = Exclude<EconomyMetric, 'industry'>

const titles = {
  construction: tr('Строительный IC', 'Construction IC'),
  fuel: tr('Топливо', 'Fuel'),
  resources: tr('Снабжение производства', 'Industrial supplies'),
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
  resources: [
    [
      'shortMil',
      tr('Заводы на линиях с дефицитом', 'Military factories on short-supplied lines'),
      'armsFactory',
    ],
    ['shortDock', tr('Верфи на линиях с дефицитом', 'Dockyards on short-supplied lines'), 'dockyard'],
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
export function coverage(r?: ResourceSeries) {
  const demand = r?.totals.demand,
    supplied = r?.totals.supplied
  return demand && demand > 0 && supplied != null ? clamp(supplied / demand, 0, 1) : null
}
export function ratioText(n: number | null) {
  if (n == null) return '—'
  if (n > 0 && n < 0.0005) return '<' + fmt(0.1, 1) + '%'
  if (n < 1 && n > 0.9995) return '>' + fmt(99.9, 1) + '%'
  return fmt(n * 100, 1) + '%'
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
function table(
  a: PageArt,
  key: 'construction' | 'fuel',
  side: Side,
  s: EconomySide,
  y0: number,
  t: number,
  compact = false,
) {
  const tone = a.accent[side],
    labels = columns[key],
    totals = series[key](s),
    step = 510 / labels.length
  const ranked = s.leaders[key].filter((tag) => {
    const country = s.countries[tag]
    return country && series[key](country).some((v) => v != null && v > 0)
  })
  const value = (n: number | null) => (n == null ? fmt(n) : abbreviated(n))
  a.label(a.names[side], panel, y0, 33, 800, 'left', tone, 285, face, -0.55)
  for (const [i, label] of labels.entries()) {
    const x = panel + width - step * (labels.length - 1 - i)
    a.label(label, x, y0 - 22, 23, 610, 'right', muted, step - 14)
    a.label(value(totals[i]), x, y0 + 17, 31, 760, 'right', tone, step - 14)
  }
  const line = y0 + (compact ? 45 : 51)
  a.line(panel, line, panel + width, line, tone + '9d', 1.7)
  for (const [j, tag] of ranked.slice(0, 5).entries()) {
    const y = y0 + (compact ? 73 + j * 35 : 94 + j * 53),
      vals = series[key](s.countries[tag]),
      q = enter(t, 0.32 + 0.14 * j, 0.6)
    a.layer(q, 0, 12 * (1 - q), () => {
      a.country(tag, side, panel, y, 306, 27)
      for (const [i, v] of vals.entries()) {
        const x = panel + width - step * (labels.length - 1 - i)
        a.label(value(v), x, y, 29, 640, 'right', ink, step - 14)
      }
    })
  }
}
function resourceKeys(data: EconomyData, sides: readonly Side[]) {
  const keys = Object.keys(data.resources).filter((key) =>
    sides.some((side) => (data.sides[side].resources[key]?.totals.demand ?? 0) > 0),
  )
  const worst = (key: string) =>
    Math.min(...sides.map((side) => coverage(data.sides[side].resources[key]) ?? 1))
  return keys.sort((a, b) => worst(a) - worst(b))
}
const resourceStep = 297
function resources(
  a: PageArt,
  data: EconomyData,
  t: number,
  sides: readonly Side[],
  keys: string[],
  extraHeight: number,
  compact = false,
) {
  a.small(tr('Доля покрытого спроса за партию', 'Share of demand met over the game'), panel, 214)
  const step = Math.min(95, (664 + extraHeight) / keys.length)
  for (const [j, k] of sides.entries()) {
    const x = compact ? panel + 200 + j * 209 : panel + 250 + j * resourceStep
    a.label(a.names[k], x, 289, 30, 760, 'left', a.accent[k], compact ? 190 : 260, face)
    for (const [i, key] of keys.entries()) {
      const y = 331 + (i + 0.5) * step,
        value = coverage(data.sides[k].resources[key]),
        q = enter(t, 0.5 + 0.175 * i, 0.65)
      a.layer(q, 0, 12 * (1 - q), () => {
        if (!j)
          a.label(
            data.resources[key][language],
            panel,
            y,
            Math.min(32, step * 0.53),
            650,
            'left',
            ink,
            compact ? 175 : 225,
          )
        if (value != null) {
          const w = compact ? 180 : 141,
            top = compact ? y + 15 : y - 10,
            h = compact ? 9 : 20
          a.bar(x, top, w, h, '#b3533f')
          a.bar(x, top, w * value, h, a.accent[k])
        }
        a.label(
          ratioText(value),
          x + (compact ? 180 : 259),
          compact ? y - 9 : y,
          31,
          750,
          'right',
          value != null && value < 0.9 ? '#a14430' : ink,
          103,
        )
      })
    }
  }
  a.line(panel, 325, panel + width + (compact ? 0 : resourceStep * Math.max(0, sides.length - 2)), 325)
  if (!keys.length) a.label(msg.finale.noData, panel, 446, 30)
}
// For a shortage use the actual country, not a surplus held by another
// member of the camp. Average absolute deficits favour heavily used inputs.
export function affectedCountries(data: EconomyData, side: Side) {
  const hours = Math.max(1, data.hours.at(-1)! - data.hours[0]),
    s = data.sides[side]
  return s.leaders.shortages
    .flatMap((tag) => {
      const country = s.countries[tag]
      if (!country) return []
      const entries = Object.entries(country.resources).filter(
        ([, r]) =>
          (r.totals.missing ?? 0) > 0 &&
          coverage(r) != null &&
          (r.totals.mil ?? 0) + (r.totals.dock ?? 0) > 0,
      )
      const worst = entries.sort((a, b) => b[1].totals.missing! - a[1].totals.missing!)[0]
      if (!worst) return []
      const mil = country.totals.shortMil,
        dock = country.totals.shortDock
      if (mil == null || dock == null) return []
      return [
        {
          tag,
          ratio: coverage(worst[1]),
          name: data.resources[worst[0]][language],
          affected: ((mil + dock) * 24) / hours,
        },
      ]
    })
    .sort((a, b) => b.affected - a.affected)
    .slice(0, 7)
}
const shortageTitle = tr('Где не хватало ресурсов', 'Resource shortages')
type Shortfalls = { side: Side; rows: ReturnType<typeof affectedCountries> }
function shortfalls(a: PageArt, lists: Shortfalls[], high: number, t: number, paperWidth = W) {
  const compact = lists.length > 2
  const w = compact ? 536 : 810 + (paperWidth - W) / 2
  for (const [j, { side, rows }] of lists.entries()) {
    const color = a.accent[side],
      x = 108 + j * (w + (compact ? 48 : 83)),
      right = x + w
    a.label(a.names[side], x, 228, 38, 770, 'left', color, w - 30, face)
    if (!compact || !j)
      a.label(
        tr(
          'Заводы и верфи с нехваткой сырья в среднем за партию',
          'Average capacity on short-supplied lines',
        ),
        x,
        297,
        29,
        610,
        'left',
        muted,
        compact ? W - 216 : w - 15,
      )
    a.line(x, 337, right, 337, color + '80', 2)
    for (const [i, text] of [
      tr('Сырьё', 'Key input'),
      tr('Покрытие', 'Coverage'),
      tr('По всем видам', 'All inputs'),
    ].entries())
      if (!compact || i)
        a.label(
          text,
          right - [330, compact ? 145 : 190, 0][i],
          377,
          24,
          620,
          'right',
          muted,
          [150, 124, compact ? 130 : 174][i],
        )
    for (const [i, r] of rows.entries()) {
      const y = 456 + i * 83,
        q = enter(t, 0.24 + 0.16 * i, 0.54)
      a.layer(q, 0, 10 * (1 - q), () => {
        a.country(r.tag, side, x, compact ? y - 19 : y, compact ? 254 : w - 491, 27)
        if (compact) a.label(r.name, x + 51, y + 10, 22, 600, 'left', muted, 210)
        else a.label(r.name, right - 330, y, 27, 660, 'right', ink, 148)
        a.label(ratioText(r.ratio), right - (compact ? 145 : 190), y, 29, 660, 'right', ink, 128)
        a.label(
          r.affected > 0 && r.affected < 0.05 ? '<' + fmt(0.1, 1) : fmt(r.affected, 1),
          right,
          y,
          34,
          760,
          'right',
          color,
          161,
        )
        a.bar(x, y + 28, w, 4, '#16252c15')
        a.bar(x, y + 28, (w * enter(t, 0.28 + i * 0.12, 1.4) * r.affected) / high, 4, color)
      })
    }
    if (!rows.length) a.label(msg.finale.noData, x, 534, 32)
  }
}
// Keep the scales, material order and national shortage ranking independent
// of how the requested camps are split across sheets.
function comparison(data: EconomyData, metric: Metric, sides: readonly Side[]) {
  const lists =
    metric === 'resources' ? sides.map((side) => ({ side, rows: affectedCountries(data, side) })) : []
  return {
    peaks: chartPeaks(data, metric, sides),
    keys: metric === 'resources' ? resourceKeys(data, sides) : [],
    lists,
    high: Math.max(0.001, ...lists.map(({ rows }) => rows[0]?.affected ?? 0)),
  }
}
const tableStep = 391
function overview(
  a: PageArt,
  data: EconomyData,
  metric: Metric,
  sides: readonly Side[],
  report: ReturnType<typeof comparison>,
  extraHeight = 0,
  compact = false,
) {
  const lines = trend(a, data, metric, sides, report.peaks, extraHeight)
  return (t: number) => {
    a.line(962, 195, 962, 1008 + extraHeight, mix('#edece1', ink, 0.2))
    lines(t)
    if (metric === 'resources') resources(a, data, t, sides, report.keys, extraHeight, compact)
    else {
      if (!compact)
        a.small(
          metric === 'construction'
            ? tr('Выработка за партию · оценка', 'Gross output · estimate')
            : tr('За партию · оценка', 'Over the game · estimate'),
          panel,
          214,
        )
      for (const [j, k] of sides.entries())
        table(
          a,
          metric,
          k,
          data.sides[k],
          compact ? 211 + 277 * j : 301 + tableStep * j,
          t - j * 0.7,
          compact,
        )
    }
  }
}

export function campEconomySheets(a: PageArt, sides: Side[], metric: Metric, title: string): Sheet[] {
  const data = a.stats.economy!,
    report = comparison(data, metric, sides),
    perPage = 4,
    pages = Math.ceil(sides.length / perPage)
  return Array.from({ length: pages }, (_, i) => {
    const start = i * perPage,
      page = sides.slice(start, start + perPage),
      extra = Math.max(0, page.length - 2),
      paperWidth = W + (metric === 'resources' ? extra * resourceStep : 0),
      extraHeight = metric === 'resources' ? Math.max(0, report.keys.length * 56 - 664) : extra * tableStep,
      draw = overview(a, data, metric, page, report, extraHeight),
      lists = report.lists.slice(start, start + perPage),
      suffix = pages > 1 ? ` · ${i + 1}/${pages}` : ''
    // Each pair of country tables only needs room for its longer list.
    const details: { y: number; pair: Shortfalls[] }[] = []
    let height = H + extraHeight
    if (lists.some(({ rows }) => rows.length)) {
      for (let j = 0; j < lists.length; j += 2) {
        const pair = lists.slice(j, j + 2)
        details.push({ y: height, pair })
        height += 270 + 83 * Math.max(2, ...pair.map(({ rows }) => rows.length))
      }
      height += 210
    }
    return {
      key: i ? `${metric}-${i + 1}` : metric,
      title: title + suffix,
      camps: page.map((side) => a.names[side]),
      width: paperWidth,
      height,
      draw: () => {
        a.headingText(titles[metric] + suffix, 108, 79)
        const step = (paperWidth - 216) / page.length
        for (const [j, side] of page.entries()) {
          const x = 108 + step * j
          a.bar(x, 141, 38, 17, a.accent[side])
          a.label(a.names[side], x + 52, 150, 29, 770, 'left', a.accent[side], step - 66, face)
        }
        draw(Infinity)
        if (details.length) {
          a.line(108, H + extraHeight, paperWidth - 108, H + extraHeight)
          a.headingText(shortageTitle, 108, H + extraHeight + 118)
          for (const { y, pair } of details)
            a.layer(1, 0, y, () => shortfalls(a, pair, report.high, Infinity, paperWidth))
        }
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
  const report = comparison(data, metric, annualSides)
  const pages: ((t: number) => void)[] = []
  const sheets: Sheet[] = []
  const screens: typeof pages = []
  for (let i = 0; i < annualSides.length; i += 3) {
    const group = annualSides.slice(i, i + 3)
    const draw = overview(a, data, metric, group, report, 0, group.length > 2)
    const charts = metric === 'resources' ? resourceCharts(a, data, group) : undefined
    const lists = report.lists.slice(i, i + 3)
    const overviewPage = (t: number) => {
      economyHeading(a, titles[metric], group)
      draw(t)
    }
    const groupPages = [overviewPage]
    if (lists.some(({ rows }) => rows.length))
      groupPages.push((t) => {
        a.headingText(shortageTitle)
        shortfalls(a, lists, report.high, t)
      })
    pages.push(...groupPages)
    screens.push(...groupPages, ...(charts?.screens ?? []))
    sheets.push(...(charts?.sheets ?? []))
  }
  return {
    sheets: (title) => [
      panels(
        a,
        metric,
        title,
        pages.map((draw) => () => draw(Infinity)),
      ),
      ...sheets,
    ],
    seconds: 13 + (screens.length - 1) * 9,
    draw: (t) => {
      const i = t < 13 ? 0 : Math.min(screens.length - 1, 1 + Math.floor((t - 13) / 9))
      const time = i ? t - 13 - (i - 1) * 9 : t
      const q =
        (i ? enter(time, 0, 0.55) : 1) * (i === screens.length - 1 ? 1 : enter((i ? 9 : 13) - time, 0, 0.59))
      a.layer(q, 0, 12 * (1 - q), () => screens[i](time))
    },
  }
}
