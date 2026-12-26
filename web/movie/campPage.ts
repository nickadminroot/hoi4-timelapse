import { fmt } from '../src/data'
import type { Matrix, Side, Totals } from './finaleData'
import { enter, ink, leftEdge, muted, rightEdge, tr, type PageArt } from './pageArt'
import { W } from './scene'
import { percent } from './sectorLabel'
import type { Sheet } from './sheets'

const perPage = 12
const tankColor = '#b26c43',
  airColor = '#327e80',
  otherColor = '#acb9b8'
const sum = (values: Record<string, number> = {}) => Object.values(values).reduce((a, b) => a + b, 0)
const total = (matrix: Matrix) => Object.values(matrix).reduce((n, values) => n + sum(values), 0)

// Use the full ledgers before the individual pages pool small countries into
// "Other". Output, including the two shares, is weighted by military IC.
export function campTotals(data: Totals['sides'][string]) {
  return {
    output: total(data.equipment),
    tanks: sum(data.equipment.tanks),
    air: sum(data.equipment.air),
    lost: total(data.lost),
    inflicted: total(data.inflicted),
  }
}

export function campSheets(a: PageArt, sides: Side[], title: string, time = () => Infinity): Sheet[] {
  const rows = sides.map((side) => ({
    side,
    ...campTotals(a.stats.sides[side]),
  }))
  // Use the same scales and report totals on every continuation. Both kinds
  // of casualties must be directly comparable, even on an asymmetric front.
  const output = Math.max(1, ...rows.map((r) => r.output)),
    losses = Math.max(1, ...rows.flatMap((r) => [r.lost, r.inflicted])),
    totals = rows.reduce(
      (acc, row) => ({
        output: acc.output + row.output,
        tanks: acc.tanks + row.tanks,
        air: acc.air + row.air,
        lost: acc.lost + row.lost,
        inflicted: acc.inflicted + row.inflicted,
      }),
      { output: 0, tanks: 0, air: 0, lost: 0, inflicted: 0 },
    )
  const pages = Math.ceil(rows.length / perPage)
  return Array.from({ length: pages }, (_, i) => {
    const page = rows.slice(i * perPage, (i + 1) * perPage),
      step = Math.min(144, 690 / page.length),
      size = Math.min(36, step * 0.47),
      top = 242,
      end = top + page.length * step,
      label = pages === 1 ? title : `${title} · ${i + 1}/${pages}`
    return {
      key: i ? `camps-${i + 1}` : 'camps',
      title: label,
      camps: page.map(({ side }) => a.names[side]),
      width: W,
      height: end + 186,
      draw: () => {
        a.headingText(label, leftEdge, 100, 860)
        for (const [x, key, name, color] of [
          [1060, 'tanks', tr('Танки', 'Tanks'), tankColor],
          [1310, 'air', tr('Авиация', 'Aircraft'), airColor],
          [1590, 'general', tr('Прочее', 'Other'), otherColor],
        ] as const) {
          a.glyph(key, x, 100, 72, color)
          a.label(name, x + 50, 100, 28, 650, 'left', muted, 170)
        }
        a.small(tr('Лагерь', 'Camp'), leftEdge, 204)
        a.small(tr('Военный выпуск, IC', 'Military output, IC'), 916, 204, 'right', muted, 308)
        a.small(tr('Доли выпуска в IC', 'Share of IC'), 1131, 204, 'center', muted, 320)
        a.small(tr('Свои потери', 'Own casualties'), 1544, 204, 'right', muted, 224)
        a.small(tr('Нанесённые потери', 'Casualties inflicted'), rightEdge, 204, 'right', muted, 242)
        a.line(leftEdge, top, rightEdge, top)
        function figures(row: typeof totals, y: number, color?: string) {
          const progress = enter(time(), 0.4 + (y - top) / 770, 1.25)
          const font = color ? size : 34,
            weight = color ? 660 : 800
          const baseline = y + font * 0.77
          function amount(n: number, right: number, w: number, max: number) {
            a.label(fmt(n), right, y, font, weight, 'right', ink, w)
            if (!color) return
            a.bar(right - w, baseline, w, 6, '#20314116')
            a.bar(right - w, baseline, (progress * w * n) / max, 6, color)
          }
          amount(row.output, 916, 302, output)
          amount(row.lost, 1544, 204, losses)
          amount(row.inflicted, rightEdge, 204, losses)
          const share = (cost: number) => (row.output ? percent(cost / row.output) : '—')
          a.label(share(row.tanks), 978, y, font, weight, 'left', tankColor, 143)
          a.label(share(row.air), 1284, y, font, weight, 'right', airColor, 143)
          if (row.output) {
            const tanks = (306 * row.tanks) / row.output
            a.bar(978, baseline, 306 * progress, 8, otherColor)
            a.bar(978, baseline, tanks * progress, 8, tankColor)
            a.bar(978 + tanks * progress, baseline, (306 * row.air * progress) / row.output, 8, airColor)
          }
        }
        for (const [j, row] of page.entries()) {
          const y = top + (j + 0.5) * step,
            color = a.accent[row.side],
            leader = a.repo.meta.factions[row.side]?.leader,
            flag = leader && a.flag(leader, row.side),
            w = size * 1.85
          a.bar(leftEdge, y - size * 0.6, 8, size * 1.2, color)
          if (flag) a.flagMark(flag, leftEdge + 24, y, w)
          const x = leftEdge + 24 + (flag ? w + 18 : 0)
          a.label(a.names[row.side], x, y, size, 740, 'left', ink, 570 - x)
          figures(row, y - size * 0.15, color)
        }
        a.line(leftEdge, end, rightEdge, end, muted, 2)
        a.label(tr('Все лагеря', 'All camps'), leftEdge, end + 56, 34, 800)
        figures(totals, end + 56)
        a.label(
          tr(
            'Выпуск оценён по темпам производства между сохранениями. Потери людей взяты из счётчиков войн.',
            'Output is estimated from production rates between saves. Personnel losses come from war counters.',
          ),
          leftEdge,
          end + 132,
          23,
          550,
          'left',
          muted,
          rightEdge - leftEdge,
        )
      },
    }
  })
}
