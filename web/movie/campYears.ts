import { barLabel } from './barNumber'
import { fmt } from '../src/data'
import { msg } from '../src/i18n'
import { absoluteAxis } from './absoluteAxis'
import { annualBalance, annualGeometry, balanceText, reading, signed } from './annualBalance'
import { yearTick } from './contributionPage'
import { equipmentName, families, groups, outputYears, type Band, type Column, type Side } from './finaleData'
import { hair, ink, mix, muted, tr, type PageArt } from './pageArt'
import { quantityText } from './quantities'
import { comparisons, type Scene } from './scene'
import { contrast } from './sectorLabel'
import type { Sheet } from './sheets'
import { face } from './sidebar'

type Metric = (typeof comparisons)[number]
const titles = {
  production: msg.movieProduction,
  aircraftProduction: tr('Выпуск самолётов', 'Aircraft built'),
  tankProduction: tr('Выпуск танков', 'Tanks built'),
  equipmentProduction: tr('Прочее снаряжение', 'Other equipment built'),
  navalProduction: tr('Корабли и конвои', 'Ships and convoys'),
  casualties: msg.dashboardCasualties,
}
const names: Record<string, string> = {
  ...equipmentName,
  ...groups,
  capitalShip: tr('Крупные корабли', 'Capital ships'),
  cruiser: tr('Крейсеры', 'Cruisers'),
  escort: tr('Эсминцы', 'Destroyers'),
  submarine: tr('Подлодки', 'Submarines'),
  convoy: tr('Конвои', 'Convoys'),
  bomber: msg.bombers,
  misc_air: tr('Другие роли', 'Other roles'),
  rest: msg.finale.otherCountries,
}
const pieces = tr('шт.', 'units')
const perPage = 4,
  lineHeight = 30

// Small segments have their own compact key beyond the total, in the same
// order as the stack. Reserve only the part that extends past the tallest bar.
function extent(rows: Column[], scale: number, span: number) {
  return Math.max(
    span,
    ...rows.map((row) => {
      const height = (row.value ?? 0) * scale
      if (!height) return 0
      const sum = row.bands.reduce((n, b) => n + b.amount, 0)
      const small = row.bands.filter((b) => (height * b.amount) / sum < lineHeight).length
      return height + small * lineHeight
    }),
  )
}

function sheets(
  a: PageArt,
  sides: Side[],
  title: string,
  ticks: string[],
  metric: Metric,
  scene: Scene,
): Sheet[] {
  const chart = annualBalance(a.repo, scene, a.stats, metric, sides)
  const { columns, totals, losses } = chart
  const people = metric === 'casualties'
  const unit = people ? tr('чел.', 'people') : metric === 'production' ? 'IC' : pieces
  const axis = people ? unit : metric === 'navalProduction' ? tr('морской IC', 'naval IC') : 'IC'
  const value = (s: string, suffix = unit) => (s === '—' ? s : `${s} ${suffix}`)
  type Measure = Omit<Column, 'bands'>
  const amount = (r: Measure) => value(quantityText(reading(r, metric)))
  const balance = (made: Measure, lost: Measure) =>
    value(balanceText(reading(made, metric), reading(lost, metric)))
  const rows = columns.flat(),
    debts = losses?.columns.flat() ?? []
  const records = [...rows, ...debts]
  const present = new Set(records.flatMap((r) => r.bands.map((b) => b.key)))
  const keys = families(metric).filter((k) => present.has(k))
  const tone = (side: Side, key: string, rank = 0) => {
    const t = people
      ? key === 'rest'
        ? 0.79
        : rank * 0.155
      : (0.78 * keys.indexOf(key)) / Math.max(1, keys.length - 1)
    return mix(a.accent[side], '#f3f5ef', t)
  }
  // Set extrema, tints and scale once across all continuations. Both signs
  // of a mixed balance need room, including when its net is exactly zero.
  const height = records.some((r) => r.value) ? (losses ? 1380 : 930) : 200
  const layout = annualGeometry(chart, 0, height, 0)
  const { scale, changes } = layout
  const left = 162,
    right = 88
  const width = Math.max(2440, left + right + columns.length * (Math.min(perPage, sides.length) * 158 + 30))
  const span = width - left - right,
    space = span / columns.length
  const perLine = Math.floor(span / 300),
    legendRows = Math.ceil(keys.length / perLine)
  const top = 346 + legendRows * 50
  const below = layout.divider - layout.base
  const up = layout.balanceBase - layout.divider,
    down = layout.bottom - layout.balanceBase
  const base = top + extent(rows, scale, layout.base)
  const divider = base + extent(debts, scale, below) + 84
  const balances = changes.flat()
  const zero =
    divider +
    172 +
    extent(
      balances.map((r) => r.gain),
      scale,
      up,
    )
  const end = losses
    ? zero +
      extent(
        balances.map((r) => r.deficit),
        scale,
        down,
      ) +
      66
    : divider
  const peak = Math.max(layout.base, below, up, down) / scale
  const step = absoluteAxis(peak).ticks[1]
  const pages = Math.ceil(sides.length / perPage)
  const key = metric.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
  const partial = (r: Measure) => r.lower || r.units?.lower
  const estimate =
    metric === 'production'
      ? tr('Стоимость рассчитана по сейвам.', 'Cost estimated from saves.')
      : totals.some((r) => r.estimated || r.units?.estimated)
        ? tr('Часть выпуска восстановлена по сейвам.', 'Some deliveries estimated from saves.')
        : ''
  const note = totals.some(partial)
    ? people
      ? tr('Данные о потерях людей неполны.', 'Some casualty records are missing.')
      : tr(
          'Данные о выпуске или ценах неполны. Баланс оценочный.',
          'Some output or price records are missing. The balance is an estimate.',
        )
    : losses?.totals.some(partial)
      ? tr(
          'Потери учтены не полностью. Баланс может быть завышен.',
          'Incomplete loss records may overstate the balance.',
        )
      : ''

  function grid(origin: number, above: number, below: number, net = false) {
    for (const dir of [-1, 1]) {
      const h = dir < 0 ? above : below
      for (let n = step; n * scale <= h + 0.01; n += step) {
        const y = origin + dir * n * scale
        a.line(left, y, left + span, y, hair)
        barLabel(a, net ? signed(-dir * n) : fmt(n), left - 14, y, 21, 560, 'right', muted, left - 32)
      }
    }
    a.line(left, origin, left + span, origin, '#263d47c9', 2.3)
    a.label('0', left - 14, origin, 23, 710, 'right', muted)
  }

  function stack(
    row: Column,
    side: Side,
    origin: number,
    x: number,
    w: number,
    dir: number,
    label?: string,
    net = false,
  ) {
    const height = (row.value ?? 0) * scale
    const sum = row.bands.reduce((n, band) => n + band.amount, 0)
    const color = mix(a.accent[side], ink, 0.25)
    const tip = origin + dir * height
    if (label) barLabel(a, label, x, tip + dir * 23, 26, 780, 'center', color, w + 4)
    if (!height) return
    if (!sum) {
      a.bar(x - w / 2, origin, w, dir * height, a.accent[side])
      return
    }
    let y = origin,
      outside = 0
    const marker = (band: Band, cx: number, cy: number, size: number, fg: string) => {
      if (people && band.key !== 'rest') {
        const image = a.flag(band.key, side)
        if (image) a.flagMark(image, cx - size / 2, cy, size)
        else a.label(band.key, cx, cy, 18, 750, 'center', fg, size)
      } else a.glyph(band.key, cx, cy, size, fg)
    }
    for (const [i, b] of row.bands.entries()) {
      const h = (height * b.amount) / sum,
        gap = i ? Math.min(1.5, h * 0.1) : 0
      const center = y + (dir * (h + gap)) / 2
      const fill = tone(side, b.key, i),
        fg = contrast(fill, 135)
      a.bar(x - w / 2, y + dir * gap, w, dir * (h - gap), fill)
      y += dir * h
      const text = people
        ? fmt(b.amount)
        : value(net ? signed(b.units?.value ?? null) : quantityText(b.units ?? { value: null }), pieces)
      if (h >= 61) {
        marker(b, x, center - 13, 43, fg)
        barLabel(a, text, x, center + 14, 22, 710, 'center', fg, w - 8)
      } else if (h >= lineHeight) {
        marker(b, x - w / 2 + 21, center, 33, fg)
        barLabel(a, text, x + 19, center, 21, 700, 'center', fg, w - 45)
      } else {
        const cy = tip + dir * ((label ? 56 : 23) + outside++ * lineHeight)
        a.bar(x - w / 2, cy - 12, 39, 24, fill)
        marker(b, x - w / 2 + 19.5, cy, 32, fg)
        barLabel(a, text, x + 21, cy, 21, 670, 'center', color, w - 43)
      }
    }
  }

  return Array.from({ length: pages }, (_, p) => {
    const start = p * perPage,
      page = sides.slice(start, start + perPage)
    const label = pages === 1 ? titles[metric] : `${titles[metric]} · ${p + 1}/${pages}`
    const stride = Math.min(190, (space - 30) / page.length),
      w = stride - 12
    return {
      key: p ? `${key}-${p + 1}` : key,
      title: label,
      camps: page.map((side) => a.names[side]),
      width,
      height: Math.ceil(end + 100),
      draw: () => {
        a.headingText(label, left, 76, span * 0.37)
        a.small(title, left + span, 52, 'right', muted, span * 0.37)
        const guide = people
          ? tr('Потери по странам', 'Casualties by country')
          : metric === 'production'
            ? tr('Итоги в IC · внутри столбцов — шт.', 'Totals in IC · components in units')
            : tr(`В штуках · высота по стоимости в ${axis}`, `Units · height by cost in ${axis}`)
        a.label(guide, left + span, 96, 27, 620, 'right', muted, span * 0.37)
        for (const [i, k] of keys.entries()) {
          const row = Math.floor(i / perLine),
            n = Math.min(perLine, keys.length - row * perLine)
          const dx = Math.min(390, span / n),
            x = left + (span - n * dx) / 2 + (i % perLine) * dx
          const y = 152 + row * 50
          page.forEach((side, j) =>
            a.bar(x + (64 * j) / page.length, y - 18, 64 / page.length, 36, tone(side, k)),
          )
          a.glyph(k, x + 32, y, 52, contrast(tone(page[0], k), 135))
          a.label(names[k], x + 77, y, 25, 620, 'left', ink, dx - 88)
        }
        const head = top - 161,
          slot = span / page.length
        a.line(left, head - 34, left + span, head - 34)
        a.label(tr('За весь период', 'Full period'), left - 14, head + 46, 20, 620, 'right', muted, left - 32)
        for (const [j, side] of page.entries()) {
          const cx = left + slot * (j + 0.5),
            i = start + j
          if (j) a.line(cx - slot / 2, head - 20, cx - slot / 2, head + 66)
          a.bar(cx - slot * 0.46, head - 12, 47, 24, a.accent[side])
          a.label(a.names[side], cx - slot * 0.46 + 62, head, 34, 800, 'left', ink, slot * 0.92 - 65, face)
          const summary = losses
            ? `↑ ${amount(totals[i])}    ↓ ${amount(losses.totals[i])}    Δ ${balance(totals[i], losses.totals[i])}`
            : amount(totals[i])
          barLabel(a, summary, cx - slot * 0.46, head + 46, 26, 700, 'left', muted, slot * 0.92)
        }
        if (losses) {
          a.line(left, divider, left + span, divider)
          a.label(tr('Баланс · выпуск − потери', 'Balance · output − losses'), left, divider + 42, 34, 760)
          a.label(
            tr('↑ Выпуск     ↓ Потери', '↑ Output     ↓ Losses'),
            left + span / 2,
            76,
            33,
            750,
            'center',
            ink,
            span * 0.23,
          )
        }
        a.label(axis, left - 14, top - 64, 23, 710, 'right', muted, left - 32)
        if (losses) a.label(axis, left - 14, divider + 100, 23, 710, 'right', muted, left - 32)
        for (const i of columns.keys()) {
          const x = left + space * i
          if (i % 2 === 0) a.bar(x, top - 80, space, end - top + 80, '#22354008')
          yearTick(a, ticks, i, x + space / 2, top - 64, space)
          if (losses) yearTick(a, ticks, i, x + space / 2, divider + 100, space)
        }
        grid(base, layout.base, below)
        if (losses) grid(zero, up, down, true)
        for (const [i, year] of columns.entries()) {
          for (const [j, side] of page.entries()) {
            const x = left + space * (i + 0.5) + (j - (page.length - 1) / 2) * stride
            const k = start + j,
              made = year[k]
            // A short swatch keeps zero and missing columns identifiable.
            a.line(x - 23, top - 45, x + 23, top - 45, a.accent[side], 4)
            stack(made, side, base, x, w, -1, amount(made))
            if (!losses) continue
            a.line(x - 23, divider + 122, x + 23, divider + 122, a.accent[side], 4)
            const lost = losses.columns[i][k],
              { net, gain, deficit } = changes[i][k]
            stack(lost, side, base, x, w, 1, amount(lost))
            const delta = balance(made, lost),
              negative = (net ?? 0) < 0
            stack(gain, side, zero, x, w, -1, negative ? undefined : delta, true)
            stack(deficit, side, zero, x, w, 1, negative ? delta : undefined, true)
            if (net != null && gain.value && deficit.value) {
              const y = zero - net * scale,
                edge = x + w / 2
              a.line(edge - 9, y, edge + 7, y, '#fffef9', 6)
              a.line(edge - 9, y, edge + 7, y, ink, 3)
            }
          }
        }
        a.line(left, end, left + span, end)
        a.label(
          [estimate, note].filter(Boolean).join(' '),
          left,
          end + 42,
          23,
          550,
          'left',
          muted,
          span * 0.75,
        )
        a.label(tr('—  нет данных', '—  no data'), left + span, end + 42, 23, 550, 'right', muted)
      },
    }
  })
}

export function campYearSheets(a: PageArt, sides: Side[], title: string, scene: Scene): Sheet[] {
  if (!sides.length || !a.stats.years.length) return []
  const { frames } = a.repo.meta
  const ticks = outputYears(a.stats, frames[scene.from - 1].date, frames[scene.to - 1].date)
  return comparisons.flatMap((metric) => sheets(a, sides, title, ticks, metric, scene))
}
