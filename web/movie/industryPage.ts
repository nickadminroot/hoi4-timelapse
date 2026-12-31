import { camps } from '../src/camps'
import { fmt } from '../src/data'
import { msg } from '../src/i18n'
import { signs } from '../src/symbols'
import { bandHeight, bandLabel } from './bandLabels'
import type { EconomyData, IndustryKind, IndustryYear } from './economyData'
import { outputYears, type Side } from './finaleData'
import { enter, ink, mix, muted, tr, type PageArt, type Section } from './pageArt'
import { W } from './scene'
import { contrast } from './sectorLabel'
import type { Sheet } from './sheets'
import { chartLabels, face } from './sidebar'

const kinds = [
  ['civ', tr('Гражданские фабрики', 'Civilian factories'), 'civilianFactory'],
  ['mil', tr('Военные заводы', 'Military factories'), 'armsFactory'],
  ['dock', tr('Верфи', 'Dockyards'), 'dockyard'],
] as const

// Order and shade stay fixed even if two countries exchange places in a later year.
export function industryBars(years: IndustryYear[], kind: IndustryKind) {
  const scores = new Map<string, number>()
  for (const year of years)
    for (const [tag, value] of Object.entries(year[kind] ?? {}))
      scores.set(tag, (scores.get(tag) ?? 0) + value * year.hours)
  const tags = [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)! || a.localeCompare(b))
  return years.map((year) => {
    const row = year[kind]
    if (!row) return null
    const damage = year[`damaged_${kind}`]
    const parts = tags.map((tag, i) => ({ tag, i, value: row[tag] ?? 0 })).filter((p) => p.value > 0)
    const total = parts.reduce((sum, p) => sum + p.value, 0)
    // Both maps contain factory-hours divided by the same elapsed hours.
    // Divide after summing across countries, never average their percentages.
    if (!damage || !total || parts.some(({ tag }) => damage[tag] == null)) return { parts, total }
    const damaged = parts.reduce((sum, { tag }) => sum + damage[tag], 0)
    return { parts, total, damage, percent: (100 * damaged) / total }
  })
}

type Column = ReturnType<typeof industryBars>[number]
const labelStep = 23
// A higher plot fits more flags outside the column and lets larger segments
// carry their own label. Stop at the first height that fits every country.
export function industryHeight(columns: Column[], high: number) {
  for (let h = 422; ; h += labelStep) {
    const limit = 1 + Math.floor((h - 25) / labelStep)
    if (
      columns.every(
        (c) =>
          !c ||
          c.parts.filter(({ tag, value }) => ((value - (c.damage?.[tag] ?? 0)) * h) / high < labelStep)
            .length <= limit,
      )
    )
      return h
  }
}
const quantity = (n: number) => (n > 0 && n < 0.5 ? '<1' : fmt(n))

const damageInk = '#922e15'
function hatch(a: PageArt, left: number, y: number, width: number, height: number) {
  const c = a.c
  c.save()
  c.beginPath()
  c.rect(left, y, width, height)
  c.clip()
  a.bar(left, y, width, height, '#ffdda1')
  for (let i = 0; i < width + height; i += 7)
    a.line(left + i - height, y + height, left + i, y, damageInk, 2.7)
  c.restore()
}

function stack(
  a: PageArt,
  side: Side,
  column: Column,
  x: number,
  base: number,
  width: number,
  scale: number,
  q: number,
  labelHeight: number,
  sign: number,
) {
  const outside = labelHeight > 0
  const color = a.accent[side]
  const labels: { tag: string; value: number; y: number }[] = []
  let y = base
  for (const { tag, i, value } of column?.parts ?? []) {
    const h = value * scale * q
    const gap = y < base ? Math.min(h * 0.13, 1.65) : 0
    const bar = mix(color, '#fffef5', i < 5 ? 0.145 * i : 0.28 + 0.13 * (i % 4))
    // Hatch each country's own share. Keep flags and counts clear of the
    // stripes, and keep the leader anchored to the whole country band.
    const fraction = (column?.damage?.[tag] ?? 0) / value
    const striped = (h - gap) * fraction
    const clear = h - gap - striped
    const middle = y - (h + gap) / 2
    const center = middle + striped / 2
    y -= h
    a.bar(x - width / 2, y, width, h - gap, bar)
    if (striped > 0) hatch(a, x - width / 2, y, width, striped)
    if (h * (1 - fraction) < labelStep || width < 56) {
      if (outside) labels.push({ tag, y: middle, value })
      else if (h > 13 && width > 25) {
        const image = a.flag(tag, side),
          w = Math.min(32, (clear > 13 ? clear : h) * 1.1, width - 4)
        if (image) a.flagMark(image, x - w / 2, clear > 13 ? center : middle, w)
      }
      continue
    }
    const image = a.flag(tag, side)
    const front = contrast(bar)
    if (clear >= bandHeight) {
      const { iconY, textY, size } = bandLabel(center, clear)
      const flag = Math.min(37, size)
      if (image) a.flagMark(image, x - flag / 2, iconY, flag)
      else a.label(tag, x, iconY, 17, 750, 'center', front, width - 6)
      a.label(quantity(value), x, textY, 22, 730, 'center', front, width - 6)
      continue
    }
    const flag = Math.min(31, clear * 1.1, width * 0.39),
      size = Math.min(22, width * 0.3, clear * 0.79)
    const left = x - width / 2 + 5
    if (image) a.flagMark(image, left, center, flag)
    else a.label(tag, left, center, size * 0.8, 750, 'left', front, flag)
    a.label(quantity(value), x + width / 2 - 5, center, size, 730, 'right', front, width - flag - 14)
  }
  if (labels.length) {
    // Keep tiny countries at their real height. Put their flags beside the
    // column instead of making small contributions appear larger than they are.
    const edge = x + (sign * width) / 2
    for (const { index, y: cy } of chartLabels(
      labels.map((l) => l.y),
      base - labelHeight + 14,
      base - 11,
      labelStep,
    )) {
      const r = labels[index],
        image = a.flag(r.tag, side)
      a.line(edge, r.y, edge + sign * 9, cy, color + '91', 1.3)
      const start = edge + sign * 23
      if (image) a.flagMark(image, start - 12, cy, 24)
      else a.label(r.tag, start, cy, 15, 650, 'center', color, 24)
      a.label(quantity(r.value), edge + sign * 40, cy, 19, 650, sign > 0 ? 'left' : 'right', ink, 27)
    }
  }
  a.label(
    column ? quantity(column.total) : '—',
    x,
    y - (outside ? 23 : 17),
    outside ? 33 : 26,
    810,
    'center',
    color,
    width + 2,
  )
  if (column?.percent != null && column.percent >= 0.05)
    a.label(
      `${fmt(column.percent, 1)}%`,
      x,
      y - (outside ? 55 : 41),
      outside ? 26 : 20,
      800,
      'center',
      damageInk,
      width,
    )
}

const industryTitle = tr('Промышленность', 'Industry')
function industryReport(a: PageArt, data: EconomyData, sides: readonly Side[]) {
  const years = data.sides[sides[0]].industryYears
  const { frames } = a.repo.meta
  const ticks = outputYears(
    a.stats,
    frames[data.first - 1].date,
    frames[data.first + data.hours.length - 2].date,
  )
  const rows = kinds.map(([key, title, icon]) => {
    const columns = sides.map((side) => industryBars(data.sides[side].industryYears, key))
    const high = Math.max(1, ...columns.flat().map((c) => c?.total ?? 0))
    return {
      title,
      columns,
      high,
      height: industryHeight(columns.flat(), high),
      icon: new Path2D(signs[icon]),
    }
  })
  // Keep the same vertical scale and label capacity across continuations.
  const count = Math.min(4, sides.length)
  const strip = 78,
    column = 70
  const paperWidth = Math.max(W, years.length * (column + strip) * count + 160, 875 + count * 510)
  const paperHeight = 2050 + rows.reduce((sum, r) => sum + (r.height - 422), 0)
  const draw = (t: number, print = false, first = 0, heading = industryTitle) => {
    const page = sides.slice(first, first + count)
    const width = print ? paperWidth : W,
      margin = print ? 80 : 108
    a.headingText(heading, margin, 83, 670)
    a.label(
      tr('Среднее число доступных предприятий за год', 'Average available capacity by year'),
      margin,
      143,
      26,
      560,
      'left',
      muted,
      800,
    )
    if (
      rows.some((row) =>
        row.columns.slice(first, first + count).some((cols) => cols.some((col) => col?.percent)),
      )
    ) {
      const x = width - margin
      hatch(a, x - 44, 137, 44, 20)
      a.label(tr('Повреждено, %', 'Damaged, %'), x - 60, 147, print ? 28 : 24, 740, 'right', damageInk)
    }
    for (const [j, side] of page.entries()) {
      const right = width - margin,
        col = Math.min(650, (right - margin - 715) / page.length),
        x = right - (page.length - 1 - j) * col
      a.bar(x - 44, 94, 44, 20, a.accent[side])
      a.label(a.names[side], x - 60, 104, print ? 32 : 28, 760, 'right', a.accent[side], col - 96, face)
    }
    if (!years.length) {
      a.label(msg.finale.noData, margin, 300, 36)
      return
    }
    let top = print ? 227 : 205
    for (const [j, row] of rows.entries()) {
      const height = print ? row.height : 147,
        base = top + height + (print ? 96 : 71)
      // Reserve one strip for flag callouts per camp. Point them away from
      // the middle, keeping the original 12 px gap between the central bars.
      const slot = (width - 2 * margin) / years.length
      const gap = print ? strip : Math.min(10, (slot * 0.1) / page.length)
      const barWidth = print ? column : Math.min(92, (slot * 0.9) / page.length - gap)
      const pitch = barWidth + gap
      const scale = height / row.high
      const c = a.c
      c.save()
      c.translate(margin, top - 17)
      c.scale(1.7, 1.7)
      c.fillStyle = ink
      c.fill(row.icon, 'evenodd')
      c.restore()
      a.label(row.title, margin + 58, top, print ? 35 : 30, 760, 'left', ink, 900, face, -0.55)
      for (const v of [0.5, 1])
        a.line(margin, base - scale * row.high * v, width - margin, base - scale * row.high * v, '#25374618')
      for (const [i, year] of years.entries()) {
        const left = margin + i * slot,
          x = left + slot / 2
        if (i) a.line(left, top + 44, left, base, '#20304020')
        const q = enter(t, 0.2 + (4.8 * i) / years.length + j * 0.14, 1.1)
        if (q > 0)
          a.layer(enter(q, 0, 0.2), 0, 0, () => {
            for (const [k, side] of page.entries()) {
              const sign = k < page.length / 2 ? -1 : 1
              const shift = print && page.length > 1 ? (sign * (strip - 12)) / 2 : 0
              const center = x + (k - (page.length - 1) / 2) * pitch - shift
              stack(
                a,
                side,
                row.columns[first + k][i],
                center,
                base,
                barWidth,
                scale,
                q,
                print ? height : 0,
                sign,
              )
            }
          })
        a.label(
          ticks[i] ?? String(year.year),
          x,
          base + (print ? 34 : 27),
          print ? 27 : 23,
          620,
          'center',
          muted,
          slot - 10,
        )
      }
      a.line(margin, base, width - margin, base, '#21344652', 1.6)
      top += print ? height + 182 : 288
    }
  }
  return {
    draw,
    sheets: (title: string, heading?: string): Sheet[] => {
      const pages = Math.ceil(sides.length / count)
      return Array.from({ length: pages }, (_, i) => {
        const label = pages > 1 ? `${title} · ${i + 1}/${pages}` : title
        return {
          key: i ? `industry-${i + 1}` : 'industry',
          title: label,
          camps: sides.slice(i * count, (i + 1) * count).map((side) => a.names[side]),
          width: paperWidth,
          height: paperHeight,
          draw: () => draw(Infinity, true, i * count, heading ?? label),
        }
      })
    },
  }
}

export function industrySection(a: PageArt, data: EconomyData, sides: readonly Side[] = camps): Section {
  const { draw, sheets } = industryReport(a, data, sides)
  return { seconds: 13, draw, sheets: (title) => sheets(title, industryTitle) }
}

export function campIndustrySheets(a: PageArt, sides: Side[], title: string): Sheet[] {
  return sides.length ? industryReport(a, a.stats.economy!, sides).sheets(title) : []
}
