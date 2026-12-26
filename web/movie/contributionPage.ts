import { abbreviated, addHours, dateLabel, type Dict } from '../src/data'
import { msg } from '../src/i18n'
import type { Current, Spread, Trends } from './contributions'
import { producerBands, type Side } from './finaleData'
import { hair, ink, mix, muted, type PageArt, tr } from './pageArt'
import { annualCount, quantityText } from './quantities'
import { face } from './sidebar'
import { rowOpacity } from './ranking'
import { sectorLabel, percent as share } from './sectorLabel'
import { yearHours } from './absoluteAxis'

const left = 108,
  right = 1812,
  cx = 383,
  cy = 642,
  table = 696,
  edge = 1203,
  top = 279
const tau = Math.PI * 2
const unitTitle = tr('Выпуск, шт.', 'Units built')
const family = (p: Spread) => p.kind === 'groups' || p.kind === 'detail'

function wheel(a: PageArt, side: Side, page: Spread, now: Current) {
  a.small(
    page.unit === msg.metricsTroops
      ? tr('Доля потерь', 'Share of losses')
      : tr('Доля стоимости', 'Share by cost'),
    cx,
    top,
    'center',
  )
  const c = a.c,
    detail = page.kind === 'detail',
    inner = 149,
    outer = detail ? 232 : 268
  function band(from: number, to: number, r: number, R: number, color: string) {
    const gap = Math.min(1.3 / r, (to - from) * 0.14)
    c.beginPath()
    c.arc(cx, cy, R, from + gap, to - gap)
    c.arc(cx, cy, r, to - gap, from + gap, true)
    c.closePath()
    c.fillStyle = color
    c.fill()
  }
  if (!now.value) band(0, tau, inner, outer, hair)
  let start = -Math.PI / 2
  for (const row of now.rows) {
    if (row.value <= 0) continue
    const part = row.value / now.value,
      end = start + part * tau
    band(start, end, inner, outer, row.color)
    // Producer arcs follow the very same deliveries as the subtype rows.
    if (detail) {
      let at = start
      const bands = producerBands(row.parts, now.value, a.stats.sides[side].visible)
      for (const [i, b] of bands.entries()) {
        const next = at + (b.amount / row.value) * (end - start)
        band(
          at,
          next,
          outer + 5,
          274,
          b.key === 'rest' ? '#b8bfbf' : mix(row.color, ink, 0.1 + 0.22 * (i % 2)),
        )
        const m = 0.5 * (at + next),
          flag = a.flag(b.key, side)
        if (flag && (next - at) * 255 > 36)
          a.flagMark(flag, cx + 255 * Math.cos(m) - 15, cy + 255 * Math.sin(m), 30)
        at = next
      }
    }
    sectorLabel(
      c,
      cx,
      cy,
      inner,
      outer,
      start,
      end,
      row.color,
      quantityText(row.units),
      row.image
        ? (x, y, w) => a.flagMark(row.image!, x - w / 2, y, w)
        : family(page)
          ? (x, y, w, fill) => a.glyph(row.key, x, y, w, fill)
          : undefined,
    )
    start = end
  }
  a.label(quantityText(now.amount), cx, cy - 13, 53, 820, 'center', ink, 264, face, -1.1)
  a.label(page.unit, cx, cy + 36, 26, 670, 'center', muted, 267, face, 1)
}

function ranking(a: PageArt, side: Side, page: Spread, now: Current, combat: boolean) {
  const amount = edge - 112,
    typed = family(page),
    h = Math.min(94, 624 / Math.max(1, now.rows.length))
  const size = now.rows.length > 10 ? 25 : 28
  a.small(typed ? tr('Тип', 'Type') : tr('Страна', 'Country'), table + 15, top, 'left', muted, 155)
  a.small(combat ? msg.metricsTroops : unitTitle, amount, top, 'right', muted, 140)
  a.small(tr('Доля', 'Share'), edge, top, 'right')
  const values = now.rows.map((r) => r.value),
    max = Math.max(1, ...values)
  for (const [i, row] of now.rows.entries()) {
    const y = cy + (now.ranks[i] - (now.rows.length - 1) * 0.5) * h
    const color = row.color,
      compact = h < 60
    a.c.save()
    a.c.globalAlpha *= rowOpacity(i, now.ranks, values)
    a.bar(table, y - 16, 7, 32, color)
    if (row.image) a.flagMark(row.image, table + 21, y, 40)
    if (typed) a.glyph(row.key, table + 41, y, 45, color)
    const x = table + (row.image || typed ? 72 : 21)
    const opponent =
      combat && row.key !== 'rest'
        ? Object.keys(row.parts).sort((a, b) => row.parts[b] - row.parts[a])[0]
        : undefined
    const flag = opponent ? a.flag(opponent, side) : undefined
    a.label(row.name, x, y, size, 650, 'left', ink, amount - x - (flag ? 187 : 153))
    if (flag) a.flagMark(flag, amount - 171, y, 31)
    a.label(quantityText(row.units), amount, y, size, 680, 'right', ink, 133)
    a.label(
      now.value ? share(row.value / now.value) : '—',
      edge,
      y,
      size - 1,
      690,
      'right',
      mix(color, ink, 0.25),
      97,
    )
    if (!compact) {
      a.bar(table + 21, y + 23, edge - table - 21, 3, hair)
      a.bar(table + 21, y + 23, ((edge - table - 21) * row.value) / max, 4, color)
    }
    a.c.restore()
  }
  if (combat && now.rows.some((r) => r.value > 0 && r.key !== 'rest'))
    a.small(msg.finale.mainOpponent, amount - 153, top, 'right', muted, 115)
}

// Annual bars use the recorded year split (including partial years). The
// current bar is the cumulative observation less all completed years.
function annual(a: PageArt, side: Side, page: Spread, now: Current) {
  const data = a.stats.sides[side],
    years = a.stats.years
  a.small(tr('Год', 'Year'), table, top)
  a.small(tr('Доли стран по стоимости', 'Country shares by cost'), table + 212, top, 'center', muted, 290)
  a.small(unitTitle, edge, top, 'right', muted, 121)
  const heights = years.map((y) => page.rows.reduce((s, r) => s + (r.parts[y] ?? 0), 0))
  const h = Math.min(100, 635 / years.length),
    max = Math.max(1, ...heights)
  let completed = 0
  const spent: Dict<number> = {}
  for (const [i, year] of years.entries()) {
    const y = cy + (i - (years.length - 1) * 0.5) * h
    a.label(String(year), table, y, 27, 600, 'left', muted, 60)
    let x = table + 75,
      sum = 0
    for (const [j, row] of page.rows.entries()) {
      const weight = row.parts[year] ?? 0,
        v = Math.max(0, Math.min(weight, now.rows[j].value - (spent[row.key] ?? 0)))
      spent[row.key] = (spent[row.key] ?? 0) + weight
      const w = (v * 277) / max
      if (w > 0) a.bar(x, y - h * 0.23, Math.max(0.3, w - 1), h * 0.46, row.color)
      if (row.image && w > 41 && h > 54) a.flagMark(row.image, x + w / 2 - 17, y, 34)
      sum += v
      x += w
    }
    const count = annualCount(data.production, data.units, year)
    const v =
      now.amount.value == null || count.value == null
        ? null
        : Math.max(0, Math.min(count.value, now.amount.value - completed))
    if (sum > 0) a.label(quantityText({ ...count, value: v }), edge, y, 27, 710, 'right', ink, 143)
    completed += count.value ?? 0
  }
}

function graph(a: PageArt, side: Side, trend: Trends, now: Current, colors: Map<string, string>) {
  const left = 1304,
    right = 1757,
    base = 916,
    topY = 368,
    { clock, lines, combat, axis } = trend,
    last = clock.length - 1
  const x = (t: number) => left + ((right - left) * (t - clock[0])) / (clock[last] - clock[0] || 1)
  const y = (v: number) => base - ((base - topY) * v) / axis.max
  a.small(
    combat
      ? tr('Потери по странам, чел.', 'Casualties by country')
      : tr('Выработка по странам, IC', 'Output by country, IC'),
    1530,
    top,
    'center',
    muted,
    510,
  )
  if (!lines.length) {
    a.label(msg.finale.noData, 1530, cy, 28, 610, 'center', muted, 450)
    return
  }
  for (const value of axis.ticks) {
    const ty = y(value)
    a.label(abbreviated(value), left - 12, ty, 21, 620, 'right', muted, 80)
    a.line(left, ty, right, ty, hair, value === 0 ? 2 : 1)
  }
  for (const tick of trend.years) {
    const xx = left + tick.x * (right - left)
    a.line(xx, topY, xx, base, '#243c471a')
    a.label(tick.label, xx, base + 30, 22, 600, 'center', muted, 57)
  }
  const c = a.c,
    end = x(now.hour)
  if (now.i < last) a.line(end, topY, end, base, '#4f626f5c', 1.3)
  // Minor countries remain distinct, even when pooled in the left legend.
  let previous = base + 20
  const leaders = lines
    .map(([tag, path]) => ({ tag, v: now.read(path) }))
    .filter((o) => o.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 5)
  const flags = new Map(leaders.map(({ tag }) => [tag, a.flag(tag, side)]))
  c.save()
  c.lineJoin = 'round'
  c.lineCap = 'round'
  for (let k = lines.length - 1; k >= 0; k--) {
    const [tag, values] = lines[k],
      v = now.read(values)
    if (v <= 0) continue
    const color = colors.get(tag) ?? '#879296',
      highlight = flags.has(tag)
    c.strokeStyle = color
    c.lineWidth = highlight ? 4.7 : 2.2
    c.globalAlpha *= highlight ? 1 : 0.71
    c.beginPath()
    c.moveTo(left, base)
    for (let i = 1; i <= now.i; i++) c.lineTo(x(clock[i]), y(values[i]))
    c.lineTo(end, y(v))
    c.stroke()
    if (!highlight) c.globalAlpha /= 0.71
    if (highlight) {
      c.fillStyle = color
      c.beginPath()
      c.arc(end, y(v), 4.8, 0, tau)
      c.fill()
    }
  }
  c.restore()
  // Keep the identifiers readable when two powers pass one another.
  for (const { tag, v } of leaders.reverse()) {
    const image = flags.get(tag),
      ty = Math.min(previous - 27, y(v)),
      color = colors.get(tag) ?? muted
    a.line(end + 5, y(v), end + 18, ty, color, 1.5)
    if (image) a.flagMark(image, end + 18, ty, 34)
    else a.label(tag, end + 18, ty, 17, 670, 'left', color, 36)
    previous = ty
  }
}

export function drawContribution(
  a: PageArt,
  side: Side,
  page: Spread,
  trend: Trends,
  progress: number,
  colors: Map<string, string>,
) {
  const now = trend.at(progress)
  const day = dateLabel(
    addHours(`${Math.floor(now.hour / yearHours) - 5000}-01-01 00:00`, now.hour % yearHours),
    'numbers',
  )
  a.label(day, right, 171, 35, 670, 'right', a.accent[side], 325, face, -0.35)
  a.line(left, 215, right, 215, hair, 1.6)
  a.bar(left, 213, (right - left) * progress, 4, a.accent[side])
  if (!page.rows.length) {
    a.label(msg.finale.noData, 960, cy, 40, 650, 'center')
    return
  }
  wheel(a, side, page, now)
  if (page.kind === 'years') annual(a, side, page, now)
  else ranking(a, side, page, now, trend.combat)
  graph(a, side, trend, now, colors)
  if (!trend.combat && (now.amount.lower || now.amount.estimated)) {
    const note = now.amount.lower
      ? tr('Часть выпуска не попала в отчёты.', 'Some deliveries are missing from the records.')
      : tr('Часть выпуска восстановлена по сейвам.', 'Some deliveries estimated from saves.')
    a.label(note, 960, 1036, 21, 540, 'center', muted, right - left)
  }
}
