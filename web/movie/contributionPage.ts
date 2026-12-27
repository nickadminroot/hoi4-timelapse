import { barLabel } from './barNumber'
import { abbreviated, addHours, dateLabel, fmt } from '../src/data'
import { msg } from '../src/i18n'
import type { Current, Spread, Trends } from './contributions'
import { producerBands, type Side } from './finaleData'
import { hair, ink, mix, muted, type PageArt, tr } from './pageArt'
import { quantityText } from './quantities'
import { face, sans } from './sidebar'
import { rowOpacity } from './ranking'
import { sectorLabel, percent as share } from './sectorLabel'
import { yearHours } from './absoluteAxis'

const left = 108,
  right = 1812,
  centerY = 642,
  table = 696,
  edge = 1203,
  top = 279
const tau = Math.PI * 2
const unitTitle = tr('Выпуск, шт.', 'Units built')
const icTitle = tr('Выработка, IC', 'Output, IC')
const yearColor = (i: number, count: number) => mix('#c4d2ce', '#203a4b', (i + 0.12) / count)
const family = (p: Spread) => p.kind === 'groups' || p.kind === 'detail'

function wheel(a: PageArt, side: Side | undefined, page: Spread, now: Current) {
  const yearly = page.kind === 'years',
    cx = yearly ? 467 : 383,
    cy = yearly ? 603 : centerY
  if (!yearly)
    a.small(
      page.kind === 'camps'
        ? tr('Доля общего выпуска', 'Share of total output')
        : page.unit === msg.metricsTroops
          ? tr('Доля потерь', 'Share of losses')
          : tr('Доля стоимости', 'Share by cost'),
      cx,
      top,
      'center',
    )
  const c = a.c,
    detail = page.kind === 'detail',
    inner = yearly ? 163 : 149,
    outer = yearly ? 277 : detail ? 232 : 268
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
    // Each sector has its own chronological rim, keyed to the year bars.
    if (yearly) {
      let at = start
      for (const [i, year] of a.stats.years.entries()) {
        const amount = row.parts[year]
        if (!amount) continue
        const next = at + (amount / now.value) * tau
        band(at, next, 282, 322, yearColor(i, a.stats.years.length))
        at = next
      }
    }
    // Producer arcs follow the very same deliveries as the subtype rows.
    if (detail && side) {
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
      family(page) ? quantityText(row.units) : fmt(row.value),
      row.image
        ? (x, y, w) => a.flagMark(row.image!, x - w / 2, y, w)
        : family(page)
          ? (x, y, w, fill) => a.glyph(row.key, x, y, w, fill)
          : undefined,
    )
    start = end
  }
  a.label(
    family(page) ? quantityText(now.amount) : fmt(now.value),
    cx,
    cy - 13,
    yearly ? 58 : 53,
    820,
    'center',
    ink,
    yearly ? 299 : 264,
    face,
    -1.1,
  )
  a.label(page.unit, cx, cy + 36, 26, 670, 'center', muted, 267, face, 1)
}

function ranking(a: PageArt, side: Side | undefined, page: Spread, now: Current, combat: boolean) {
  const amount = edge - 112,
    typed = family(page),
    h = Math.min(94, 624 / Math.max(1, now.rows.length))
  const size = now.rows.length > 10 ? 25 : 28
  a.small(
    page.kind === 'camps' ? tr('Альянс', 'Alliance') : typed ? tr('Тип', 'Type') : tr('Страна', 'Country'),
    table + 15,
    top,
    'left',
    muted,
    155,
  )
  a.small(combat ? msg.metricsTroops : typed ? unitTitle : icTitle, amount, top, 'right', muted, 140)
  a.small(tr('Доля', 'Share'), edge, top, 'right')
  const values = now.rows.map((r) => r.value),
    max = Math.max(1, ...values)
  for (const [i, row] of now.rows.entries()) {
    const y = centerY + (now.ranks[i] - (now.rows.length - 1) * 0.5) * h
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
    const flag = opponent && side ? a.flag(opponent, side) : undefined
    a.label(row.name, x, y, size, 650, 'left', ink, amount - x - (flag ? 187 : 153))
    if (flag) a.flagMark(flag, amount - 171, y, 31)
    a.label(typed ? quantityText(row.units) : fmt(row.value), amount, y, size, 680, 'right', ink, 133)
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

export function yearTick(a: PageArt, ticks: string[], i: number, x: number, y: number, space: number) {
  const partial = a.stats.partial.includes(a.stats.years[i])
  a.label(
    ticks[i],
    x,
    y,
    partial ? 26 : 29,
    500,
    'center',
    muted,
    space - 8,
    partial ? sans : '"IBM Plex Mono",monospace',
  )
}

// Leave the right half to the year columns. Their final peak fixes the
// scale throughout playback. Only the accumulated part of each year is shown.
function annual(a: PageArt, page: Spread, now: Current, ticks: string[]) {
  const { years } = a.stats,
    start = 891,
    base = 858,
    space = (right - start) / years.length,
    width = Math.min(174, space * 0.68),
    peak = Math.max(1, ...years.map((y) => page.rows.reduce((s, r) => s + (r.parts[y] ?? 0), 0)))
  for (let j = 0; j <= 4; j++) a.line(start, base - 128 * j, right, base - 128 * j, hair, j ? 1 : 1.7)
  for (const [i, year] of years.entries()) {
    const x = start + (i + 0.5) * space
    let amount = 0
    for (const row of now.rows) {
      const value = row.parts[year] ?? 0
      if (!value) continue
      amount += value
      const top = base - (amount / peak) * 512,
        height = (value / peak) * 512,
        flag = Math.min(42, width - 6, (height - 5) / 0.634)
      a.bar(x - width / 2, top, width, Math.max(0.3, height - 1), row.color)
      if (row.image && flag >= 22) a.flagMark(row.image, x - flag / 2, top + height / 2, flag)
    }
    if (amount > 0 || now.hour >= (year + 5001) * yearHours)
      barLabel(a, fmt(amount), x, base - (amount / peak) * 512 - 27, 32, 720, 'center', ink, space - 8)
    a.bar(x - width / 2, base + 16, width, 9, yearColor(i, years.length))
    yearTick(a, ticks, i, x, base + 56, space)
  }
}

function graph(a: PageArt, page: Spread, trend: Trends, now: Current) {
  const { lines, combat, plots } = trend
  a.small(
    page.kind === 'camps'
      ? tr('Накопленный выпуск, IC', 'Cumulative output, IC')
      : family(page)
        ? tr('Выработка по типам, IC', 'Output by type, IC')
        : combat
          ? page.kind === 'inflicted'
            ? tr('Нанесённые потери, чел.', 'Casualties inflicted')
            : tr('Свои потери, чел.', 'Own casualties')
          : tr('Выработка по странам, IC', 'Output by country, IC'),
    1530,
    top,
    'center',
    muted,
    510,
  )
  if (!lines.length) {
    a.label(msg.finale.noData, 1530, centerY, 28, 610, 'center', muted, 450)
    return
  }
  if (plots.length === 1) plot(a, page, trend, now, plots[0], 368, 916)
  else {
    const split = 598 + 9 * (plots[0].lines.length - plots[1].lines.length)
    plot(a, page, trend, now, plots[0], 352, split)
    plot(a, page, trend, now, plots[1], split + 78, 916)
  }
}

function plot(
  a: PageArt,
  page: Spread,
  trend: Trends,
  now: Current,
  { axis, lines }: Trends['plots'][number],
  topY: number,
  base: number,
) {
  const left = 1304,
    right = 1757,
    { clock } = trend,
    typed = family(page),
    last = clock.length - 1
  const x = (t: number) => left + ((right - left) * (t - clock[0])) / (clock[last] - clock[0] || 1)
  const y = (v: number) => base - ((base - topY) * v) / axis.max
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
  const active = lines
    .map(({ row, path }) => ({ row, path, v: now.read(path) }))
    .filter(({ v }) => v > 0)
    .sort((a, b) => a.v - b.v)
  c.save()
  c.lineJoin = 'round'
  c.lineCap = 'round'
  for (const { row, path, v } of active) {
    c.strokeStyle = row.color
    c.lineWidth = 4.5
    c.beginPath()
    c.moveTo(left, y(path[0]))
    for (let i = 1; i <= now.i; i++) c.lineTo(x(clock[i]), y(path[i]))
    c.lineTo(end, y(v))
    c.stroke()
    c.fillStyle = row.color
    c.beginPath()
    c.arc(end, y(v), 4.8, 0, tau)
    c.fill()
  }
  c.restore()
  // Keep all type icons readable even when the largest series dwarfs the
  // others. Preserve endpoint order so the leader lines never cross.
  const labels: number[] = []
  for (const { v } of active) labels.push(Math.min(y(v), (labels.at(-1) ?? base + 32) - 32))
  for (let i = active.length - 1; i >= 0; i--)
    labels[i] = Math.max(labels[i], (labels[i + 1] ?? topY - 32) + 32)
  for (const [i, { row, v }] of active.entries()) {
    const ty = labels[i]
    a.line(end + 5, y(v), end + 18, ty, row.color, 1.6)
    if (typed) a.glyph(row.key, end + 36, ty, 36, row.color)
    else if (row.image) a.flagMark(row.image, end + 18, ty, 34)
    else a.label(row.key === 'rest' ? '…' : row.key, end + 18, ty, 21, 720, 'left', muted, 36)
  }
}

export function drawContribution(
  a: PageArt,
  side: Side | undefined,
  page: Spread,
  trend: Trends,
  progress: number,
  ticks: string[],
  print = false,
) {
  const now = trend.at(progress)
  const day = dateLabel(
    addHours(`${Math.floor(now.hour / yearHours) - 5000}-01-01 00:00`, now.hour % yearHours),
    'numbers',
  )
  a.label(day, right, 171, 35, 670, 'right', side ? a.accent[side] : ink, 325, face, -0.35)
  a.line(left, 215, right, 215, hair, 1.6)
  a.bar(left, 213, (right - left) * progress, 4, side ? a.accent[side] : ink)
  if (!page.rows.length) {
    a.label(msg.finale.noData, 960, centerY, 40, 650, 'center')
    return
  }
  wheel(a, side, page, now)
  if (page.kind === 'years') return annual(a, page, now, ticks)
  ranking(a, side, page, now, trend.combat)
  graph(a, page, trend, now)
  if (print && family(page) && (now.amount.lower || now.amount.estimated)) {
    const note = now.amount.lower
      ? tr('Часть выпуска не попала в отчёты.', 'Some deliveries are missing from the records.')
      : tr('Часть выпуска восстановлена по сейвам.', 'Some deliveries estimated from saves.')
    a.label(note, 960, 1036, 21, 540, 'center', muted, right - left)
  }
}
