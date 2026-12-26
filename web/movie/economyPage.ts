import { camps } from '../src/camps'
import { abbreviated, addHours, clamp, dateLabel, fmt, lerp, locate, type Dict } from '../src/data'
import { language, msg } from '../src/i18n'
import { signs, type Sign } from '../src/symbols'
import { chartLabels, face } from './sidebar'
import type { EconomyCurve, EconomyData, EconomySeries, EconomySide, ResourceSeries } from './economyData'
import type { Side } from './finaleData'
import { enter, ink, muted, mix, tr, type PageArt, type Section } from './pageArt'
import type { EconomyMetric } from './scene'

const titles = {
  industry: tr('Промышленность', 'Industry'),
  construction: tr('Строительный IC', 'Construction IC'),
  fuel: tr('Топливо', 'Fuel'),
  resources: tr('Снабжение производства', 'Industrial supplies'),
}
const columns = {
  industry: [tr('Фабрики', 'Civilian'), tr('Заводы', 'Military'), tr('Верфи', 'Dockyards')],
  construction: [tr('Стройки', 'Construction'), tr('Ремонт', 'Repairs')],
  fuel: [tr('Запас в конце', 'Final stock'), tr('Приход', 'Total gain'), tr('Расход', 'Total use')],
}
const end = (a: EconomyCurve) => a.at(-1) ?? null
const series = {
  industry: (s: EconomySeries) => [end(s.civ), end(s.mil), end(s.dock)],
  construction: (s: EconomySeries) => [s.totals.built, s.totals.repaired],
  fuel: (s: EconomySeries) => [end(s.fuel), s.totals.gain, s.totals.use],
}
const panel = 1004,
  width = 808
const charts = {
  industry: [
    ['civ', tr('Гражданские фабрики', 'Civilian factories'), 'civilianFactory'],
    ['mil', tr('Военные заводы', 'Military factories'), 'armsFactory'],
    ['dock', tr('Верфи', 'Dockyards'), 'dockyard'],
  ],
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
function trend(a: PageArt, data: EconomyData, metric: EconomyMetric) {
  const { hours } = data,
    from = hours[0],
    until = hours.at(-1)!,
    span = Math.max(1, until - from)
  const x = (hour: number) => 108 + (655 * (hour - from)) / span
  const rows = charts[metric].map(([key, name, icon], j, list) => {
    const y0 = 214 + (j * 795) / list.length,
      bottom = y0 + 795 / list.length - 54,
      top = y0 + 49
    const values = camps.map((k) => data.sides[k][key])
    const high = values.reduce((m, curve) => curve.reduce<number>((max, v) => Math.max(max, v ?? 0), m), 1)
    const y = (v: number) => lerp(bottom, top, v / high)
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
          c.strokeStyle = a.accent[camps[idx]]
          c.stroke(path)
        }
        c.restore()
        for (const label of chartLabels(points, top - 2, bottom + 3, 37)) {
          const tone = a.accent[camps[label.index]],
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
    a.bar(edge - 13, 1001, 26, 4, muted)
    a.label(dateLabel(date, 'month'), edge, 1033, 25, 700, 'center', ink, 174)
  }
}
function table(
  a: PageArt,
  key: Exclude<EconomyMetric, 'resources'>,
  side: Side,
  s: EconomySide,
  y0: number,
  t: number,
) {
  const tone = a.accent[side],
    labels = columns[key],
    totals = series[key](s),
    step = 510 / labels.length
  const ranked = s.leaders[key].filter((tag) => {
    const country = s.countries[tag]
    return country && series[key](country).some((v) => v != null && v > 0)
  })
  const value = (n: number | null) => (key === 'industry' || n == null ? fmt(n) : abbreviated(n))
  a.label(a.names[side], panel, y0, 33, 800, 'left', tone, 285, face, -0.55)
  for (const [i, label] of labels.entries()) {
    const x = panel + width - step * (labels.length - 1 - i)
    a.label(label, x, y0 - 22, 23, 610, 'right', muted, step - 14)
    a.label(value(totals[i]), x, y0 + 17, 31, 760, 'right', tone, step - 14)
  }
  a.line(panel, y0 + 51, panel + width, y0 + 51, tone + '9d', 1.7)
  for (const [j, tag] of ranked.slice(0, 5).entries()) {
    const y = y0 + 94 + j * 53,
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
function resources(a: PageArt, data: EconomyData, t: number) {
  const keys = Object.keys(data.resources).filter((key) =>
    camps.some((side) => (data.sides[side].resources[key]?.totals.demand ?? 0) > 0),
  )
  const rate = (side: Side, key: string) => coverage(data.sides[side].resources[key])
  const worst = (key: string) => Math.min(...camps.map((side) => rate(side, key) ?? 1))
  keys.sort((a, b) => worst(a) - worst(b))
  a.small(tr('Доля покрытого спроса за партию', 'Share of demand met over the game'), panel, 214)
  const step = Math.min(95, 664 / keys.length)
  for (const [j, k] of camps.entries()) {
    const x = panel + 250 + j * 297
    a.label(a.names[k], x, 289, 30, 760, 'left', a.accent[k], 260, face)
    for (const [i, key] of keys.entries()) {
      const y = 331 + (i + 0.5) * step,
        value = rate(k, key),
        q = enter(t, 0.5 + 0.175 * i, 0.65)
      a.layer(q, 0, 12 * (1 - q), () => {
        if (!j)
          a.label(data.resources[key][language], panel, y, Math.min(32, step * 0.53), 650, 'left', ink, 225)
        if (value != null) {
          a.bar(x, y - 10, 141, 20, '#b3533f')
          a.bar(x, y - 10, 141 * value, 20, a.accent[k])
        }
        a.label(
          ratioText(value),
          x + 259,
          y,
          31,
          750,
          'right',
          value != null && value < 0.9 ? '#a14430' : ink,
          103,
        )
      })
    }
  }
  a.line(panel, 325, panel + width, 325)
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
function shortfalls(a: PageArt, data: EconomyData, t: number) {
  a.headingText(tr('Где не хватало ресурсов', 'Resource shortages'))
  const lists = camps.map((side) => affectedCountries(data, side))
  const high = Math.max(0.001, ...lists.map((rows) => rows[0]?.affected ?? 0))
  for (const [j, side] of camps.entries()) {
    const rows = lists[j],
      color = a.accent[side],
      x = 108 + j * 893
    a.label(a.names[side], x, 228, 38, 770, 'left', color, 780, face)
    a.label(
      tr('Заводы и верфи с нехваткой сырья в среднем за партию', 'Average capacity on short-supplied lines'),
      x,
      297,
      29,
      610,
      'left',
      muted,
      795,
    )
    a.line(x, 337, x + 810, 337, color + '80', 2)
    for (const [i, text] of [
      tr('Не хватало', 'Key shortage'),
      tr('Покрытие', 'Coverage'),
      tr('По всем видам', 'All inputs'),
    ].entries())
      a.label(text, x + [453, 594, 810][i], 377, 24, 620, 'right', muted, [196, 124, 197][i])
    for (const [i, r] of rows.entries()) {
      const y = 456 + i * 83,
        q = enter(t, 0.24 + 0.16 * i, 0.54)
      a.layer(q, 0, 10 * (1 - q), () => {
        a.country(r.tag, side, x, y, 254, 27)
        a.label(r.name, x + 453, y, 27, 660, 'right', ink, 190)
        a.label(ratioText(r.ratio), x + 594, y, 29, 660, 'right', ink, 128)
        a.label(
          r.affected > 0 && r.affected < 0.05 ? '<' + fmt(0.1, 1) : fmt(r.affected, 1),
          x + 810,
          y,
          34,
          760,
          'right',
          color,
          161,
        )
        a.bar(x, y + 28, 810, 4, '#16252c15')
        a.bar(x, y + 28, (810 * enter(t, 0.28 + i * 0.12, 1.4) * r.affected) / high, 4, color)
      })
    }
    if (!rows.length) a.label(msg.finale.noData, x, 534, 32)
  }
}
export function economySection(a: PageArt, metric: EconomyMetric): Section {
  const data = a.stats.economy
  if (!data) throw Error('Missing economic data')
  const lines = trend(a, data, metric)
  const details = metric === 'resources' && camps.some((k) => affectedCountries(data, k).length)
  const overview = (t: number) => {
    a.headingText(titles[metric], 108, 102, 932)
    for (const [i, side] of camps.entries())
      a.comparisonTitle(side, [1090, 1812][i], 109, i ? 'right' : 'left')
    a.line(962, 195, 962, 1008, mix('#edece1', ink, 0.2))
    lines(t)
    if (metric === 'resources') resources(a, data, t)
    else {
      a.small(
        metric === 'construction'
          ? tr('Выработка за партию · оценка', 'Gross output · estimate')
          : metric === 'fuel'
            ? tr('За партию · оценка', 'Over the game · estimate')
            : tr('К концу партии · оценка', 'At the end · estimate'),
        panel,
        214,
      )
      for (const [j, k] of camps.entries()) table(a, metric, k, data.sides[k], 301 + 391 * j, t - j * 0.7)
    }
  }
  const panels = [() => overview(Infinity)]
  if (details) panels.push(() => shortfalls(a, data, Infinity))
  return {
    panels,
    seconds: details ? 22 : 13,
    draw: (t) => {
      if (details && t >= 13) {
        const q = enter(t, 13, 0.55)
        a.layer(q, 0, 12 * (1 - q), () => shortfalls(a, data, t - 13))
        return
      }
      a.layer(details ? enter(13 - t, 0, 0.59) : 1, 0, 0, () => overview(t))
    },
  }
}
