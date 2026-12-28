import { fmt } from '../src/data'
import type { Annual } from './annualBalance'
import { signed } from './annualBalance'
import { equipmentName, type Side } from './finaleData'
import type { Transfer } from './lendLease'
import {
  enter,
  ink,
  leftEdge as left,
  muted,
  rightEdge as right,
  tr,
  type PageArt,
  type Section,
} from './pageArt'
import { H, W } from './scene'

export function receiptTitle(chart: Annual, fallback: string) {
  if (!chart.transfers?.visible) return fallback
  if (chart.metric === 'production') return tr('Всё снаряжение', 'All equipment')
  if (chart.metric === 'aircraftProduction') return tr('Самолёты', 'Aircraft')
  if (chart.metric === 'tankProduction') return tr('Бронетехника', 'Armoured vehicles')
  return fallback
}
export function leaseLegend(a: PageArt, chart: Annual, x: number, y: number, width: number) {
  const transfers = chart.transfers
  if (!transfers?.visible) return
  const { origins } = transfers
  if (!origins.length) {
    a.label(
      tr('Ленд-лиз между альянсами · поставок нет', 'No lend-lease between alliances'),
      x,
      y,
      24,
      600,
      'left',
      muted,
      width,
    )
    return
  }
  const origin = origins[0]
  const unit = chart.metric === 'production' ? 'IC' : tr('шт.', 'units')
  const caption = tr('Ленд-лиз · цвет донора', 'Lend-lease · donor colour')
  a.label(caption, x, y, 25, 730, 'left', ink, 255)
  if (origins.length > 1) {
    const donors = [...new Set(origins.map((o) => o.from))]
    const slot = (width - 301) / donors.length
    donors.forEach((from, i) => {
      const px = x + 295 + slot * i
      a.bar(px, y - 11, 35, 22, a.accent[from])
      a.label(a.names[from], px + 47, y, 25, 710, 'left', a.accent[from], slot - 56)
    })
    return
  }
  const { from, to, received, lost } = origin
  a.bar(x + 287, y - 11, 40, 22, a.accent[from])
  const route = `${a.names[from]} → ${a.names[to]}`
  a.label(route, x + 341, y, 26, 730, 'left', ink, 440)
  const offset = 341 + Math.min(440, a.c.measureText(route).width) + 28
  const delta = received != null && lost != null ? received - lost : null
  const text = `↑ ${number(received)}      ↓ ${number(lost)}      Δ ${signed(delta)} ${unit}`
  a.label(text, x + offset, y, 26, 750, 'left', a.accent[from], width - offset)
}
export function leaseBalance(a: PageArt, chart: Annual, right: number, y: number, width: number) {
  const origin = chart.transfers?.origins[0]
  if (origin && chart.transfers?.visible && chart.transfers.origins.length === 1) {
    const field = chart.metric === 'production' ? 'ic' : 'units'
    const byYear = new Map<number, number>()
    for (const { row, flow, loss } of chart.transfers.changes) {
      const n = flow[field]
      if (n != null) byYear.set(row, (byYear.get(row) ?? 0) + (loss ? -n : n))
    }
    const parts = [...byYear].sort(([a], [b]) => a - b).map(([i, v]) => `${a.stats.years[i]}   ${signed(v)}`)
    if (parts.length > 0 && parts.length <= 4)
      a.label(
        `${tr('Вклад ленд-лиза', 'Lend-lease balance')}     ${parts.join('      ·      ')} ${field === 'ic' ? 'IC' : tr('шт.', 'units')}`,
        right,
        y,
        25,
        720,
        'right',
        a.accent[origin.from],
        width,
      )
  }
}
export function balanceTitle(chart: Annual) {
  return chart.transfers?.visible
    ? tr('Баланс · выпуск ± ленд-лиз − потери', 'Balance · output ± lend-lease − losses')
    : tr('Баланс · выпуск − потери', 'Balance · output − losses')
}
export function arrows(chart: Annual) {
  return chart.transfers?.visible
    ? tr('↑ Приход    ↓ Потери', '↑ Receipts    ↓ Losses')
    : tr('↑ Выпуск    ↓ Потери', '↑ Output    ↓ Losses')
}
const sum = (rows: Transfer[], field: 'ic' | 'units') =>
  rows.some((r) => r[field] == null) ? null : rows.reduce((v, r) => v + r[field]!, 0)
const number = (n: number | null) => (n == null ? '—' : fmt(n))
const label = (key: string) =>
  key === 'infantry'
    ? tr('Пехотное снаряжение', 'Infantry equipment')
    : key === 'unknown'
      ? tr('Прочее', 'Other')
      : (equipmentName[key] ?? key)

export function leaseSection(a: PageArt, ticks: string[]): Section {
  const ledger = a.stats.lendLease
  const routes = new Map<string, Transfer[]>()
  if (ledger?.significant)
    for (const row of ledger.flows) {
      const id = JSON.stringify([row.from, row.to])
      if (!routes.has(id)) routes.set(id, [])
      routes.get(id)!.push(row)
    }
  const pages: { from: Side; to: Side; draw: (t: number) => void }[] = []
  for (const route of routes.values()) {
    const { from, to } = route[0]
    const keys = [...new Set(route.map((r) => (r.group === 'unknown' ? 'unknown' : r.type)))]
    const byType = (key: string) => route.filter((r) => (r.group === 'unknown' ? 'unknown' : r.type) === key)
    keys.sort((a, b) => (sum(byType(b), 'ic') ?? 0) - (sum(byType(a), 'ic') ?? 0))
    const years = a.stats.years.filter((y) => route.some((r) => r.year === y))
    const mod = route.some((r) => r.source === 'origion')
    const source = (id: Transfer['source']) =>
      number(
        sum(
          route.filter((r) => r.source === id),
          'ic',
        ),
      ) + ' IC'
    const total = sum(route, 'ic')
    // Keep the legend and the stacked columns identical, even when a long
    // tail of mod designs needs a single combined sector.
    const palette = ['#1766a6', '#10796f', '#b46516', '#795498', '#a74554', '#456270']
    const share = (v: number) => `${(100 * v).toFixed(1).replace('.', tr(',', '.'))}%`
    const categories = keys.length > 6 ? [...keys.slice(0, 5), 'rest'] : keys
    const slices = categories.map((key, index) => {
      const rows = key === 'rest' ? keys.slice(5).flatMap(byType) : byType(key)
      return { key, color: palette[index], rows, ic: sum(rows, 'ic'), units: sum(rows, 'units') }
    })
    const byYear = years.map((year) => {
      const cost = sum(
        route.filter((r) => r.year === year),
        'ic',
      )
      const base = Object.values(a.stats.sides[to].production).reduce(
        (s, series) => s + (series[year] ?? 0),
        0,
      )
      return { cost, base, year }
    })
    const peak = Math.max(1, ...byYear.map((y) => y.cost ?? 0))
    for (let i = 0; i < byYear.length; i += 4) {
      const period = byYear.slice(i, i + 4)
      const draw = (t: number) => {
        const donor = a.accent[from],
          receiver = a.accent[to]
        a.headingText(tr('Ленд-лиз между альянсами', 'Lend-lease between alliances'), left, 97, 952)
        a.label(a.names[from], 1396, 95, 41, 770, 'right', donor, 330)
        a.line(1428, 94, 1502, 94, ink, 4)
        a.line(1488, 82, 1502, 94, ink, 4)
        a.line(1488, 106, 1502, 94, ink, 4)
        a.label(a.names[to], 1531, 95, 41, 770, 'left', receiver, right - 1531)
        a.line(left, 153, right, 153)
        a.label(tr('Поставки по годам', 'Annual deliveries'), left, 212, 39, 770)
        a.label(tr('шт.', 'units'), 752, 212, 26, 650, 'right', muted)
        a.label(tr('Состав поставок по IC', 'Share of total IC'), 880, 212, 39, 770)
        a.line(811, 194, 811, 850)
        const floor = 709,
          height = 389
        for (let i = 1; i <= 4; i++)
          a.line(left, floor - (height * i) / 4, 752, floor - (height * i) / 4, '#324d5b1c', 1.5)
        a.line(left, floor, 752, floor, muted, 2)
        const slot = 644 / period.length,
          width = Math.min(slot * 0.67, 219)
        for (const [j, { cost, base, year }] of period.entries()) {
          const x = left + slot * (j + 0.5),
            grow = enter(t, 0.12 + j * 0.29, 1.45)
          const h = ((cost ?? 0) / peak) * height
          let y = floor
          for (const { key, color, rows } of slices) {
            const items = rows.filter((r) => r.year === year)
            const value = sum(items, 'ic')
            if (!value || !cost) continue
            const size = (height * value) / peak,
              dy = size * grow
            a.bar(x - width / 2, y - dy, width, Math.max(0, dy - Math.min(3, dy * 0.1)), color)
            const cy = y - dy / 2 - 1
            const units = number(sum(items, 'units'))
            a.layer(enter(t, 1.18 + j * 0.29, 0.48), 0, 0, () => {
              if (size >= 32) {
                const icon = Math.min(51, size * 1.04, width * 0.27)
                if (key !== 'rest' && key !== 'unknown') a.glyph(key, x - width * 0.305, cy, icon, '#fffef5')
                a.label(
                  units,
                  x + width * 0.099,
                  cy,
                  Math.min(30, size * 0.64),
                  750,
                  'center',
                  '#fffef5',
                  width * 0.59,
                )
              } else if (size > 7 && period.length <= 2) {
                const edge = x + width / 2
                a.line(edge + 1, cy, edge + 9, cy, color, 2)
                a.label(units, edge + 14, cy, 22, 730, 'left', color, 66)
              }
            })
            y -= dy
          }
          a.layer(enter(t, 1.14 + j * 0.29, 0.5), 0, 0, () =>
            a.label(number(cost) + ' IC', x, floor - h * grow - 34, 36, 800, 'center', ink, slot - 18),
          )
          a.label(ticks[a.stats.years.indexOf(year)], x, floor + 43, 31, 720, 'center', ink, slot - 12)
          a.label(
            cost != null && base ? share(cost / base) : '—',
            x,
            floor + 92,
            32,
            730,
            'center',
            receiver,
            slot - 14,
          )
        }
        a.label(
          tr('Доля от выпуска получателя', 'Relative to the recipient’s output'),
          430,
          843,
          24,
          600,
          'center',
          muted,
          650,
        )
        // The wheel and the columns have the same unit, industrial cost.
        // Orient the sectors clockwise from twelve o'clock.
        const cx = 1104,
          cy = 555,
          r = 244,
          inner = 149,
          c = a.c,
          turn = 2 * Math.PI
        const wheel = enter(t, 0.51, 1.74)
        let angle = -Math.PI / 2
        const pitch = Math.min(133, 551 / slices.length)
        for (const [j, { key, color, ic, units }] of slices.entries()) {
          const fraction = total && ic ? ic / total : 0
          const end = angle + fraction * turn
          if (fraction > 0 && wheel > 0) {
            const gap = slices.length === 1 ? 0 : Math.min(0.011, fraction * 0.4)
            const a0 = angle + gap,
              a1 = a0 + (end - angle - 2 * gap) * wheel
            c.beginPath()
            c.arc(cx, cy, r, a0, a1)
            c.arc(cx, cy, inner, a1, a0, true)
            c.closePath()
            c.fillStyle = color
            c.fill()
            if (fraction > 0.065 && key !== 'rest' && key !== 'unknown') {
              const mid = (angle + end) / 2,
                rad = (inner + r) / 2
              a.layer(enter(t, 1.88, 0.42), 0, 0, () =>
                a.glyph(key, cx + Math.cos(mid) * rad, cy + Math.sin(mid) * rad, 77, '#fffefa'),
              )
            }
          }
          angle = end
          const y = cy + (j - (slices.length - 1) / 2) * pitch
          a.layer(enter(t, 1.12 + j * 0.21, 0.6), 0, 0, () => {
            const x = 1392
            a.bar(x, y - 36, 9, 72, color)
            a.label(
              key === 'rest' ? tr('Остальное', 'Other') : label(key),
              x + 26,
              y - 20,
              30,
              730,
              'left',
              ink,
              266,
            )
            a.label(fraction ? share(fraction) : '—', right, y - 20, 32, 800, 'right', color, 119)
            a.label(
              `${number(units)} ${tr('шт.', 'units')}   ·   ${number(ic)} IC`,
              x + 26,
              y + 21,
              25,
              580,
              'left',
              muted,
              right - x - 26,
            )
          })
        }
        a.label(number(total), cx, cy - 17, 56, 800, 'center', ink, 253)
        a.label('IC', cx, cy + 39, 28, 700, 'center', muted)
        a.line(left, 900, right, 900)
        a.label(tr('Дипломатия', 'Diplomacy'), left, 970, 33, 710, 'left', ink, 371)
        a.label(source('diplomacy'), 752, 970, 35, 770, 'right', donor, 302)
        if (mod) {
          a.label(tr('Решения мода Origion', 'Origion mod decisions'), 880, 970, 33, 710, 'left', ink, 535)
          a.label(source('origion'), right, 970, 35, 770, 'right', donor, 336)
        }
      }
      pages.push({ from, to, draw })
    }
  }
  const duration = 14
  return {
    seconds: duration * pages.length,
    draw(t) {
      const i = Math.min(Math.floor(t / duration), pages.length - 1)
      pages[i]?.draw(t - i * duration)
    },
    sheets: (title) =>
      pages.map(({ from, to, draw }, i) => ({
        key: i ? 'lend-lease-' + (i + 1) : 'lend-lease',
        title,
        camps: [a.names[from], a.names[to]],
        width: W,
        height: H,
        draw: () => draw(Infinity),
      })),
  }
}
