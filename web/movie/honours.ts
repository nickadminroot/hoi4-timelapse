import { abbreviated, clamp, fmt, type Dict } from '../src/data'
import { msg } from '../src/i18n'
import { tr } from './pageArt'
import {
  contributionAt,
  contributionHistory,
  type Contribution,
  type ContributionHistory,
} from './honourHistory'
import { face, sans } from './sidebar'
import { smooth } from './scene'
import { sectorLabel, percent as pct } from './sectorLabel'
import { rowOpacity } from './ranking'

type Row = Contribution & {
  score: number | null
  airDelta: number | null
  visible: boolean
  gap: boolean
  values: Dict<number>
}
type Table = { rows: Row[]; total: Dict<number> }
export type Honours = {
  hours?: number[]
  land: Table
  air: Table | null
  flags: Dict<[string, string, string]>
}
type Identity = { name: string; image?: HTMLImageElement }
type Entry = Row & Identity & { color: string }
export type HonourPage = {
  air: boolean
  mode: 'impact' | 'score' | 'missing'
  years: number[]
  rows: Entry[]
  trend?: ContributionHistory
}
const t = msg.finale,
  ink = '#162630',
  muted = '#485f68',
  gold = '#956c34',
  rule = '#30495636'
const palette = [
  '#215669',
  '#b2503e',
  '#327b68',
  '#be8238',
  '#56507d',
  '#8a5f46',
  '#477cb1',
  '#a55372',
  '#828e4b',
  '#438e95',
  '#775175',
  '#ba755f',
  '#536c40',
  '#78553d',
  '#897c54',
  '#7a97ad',
]
const pages = (n: number, max: number) => Math.max(1, Math.ceil(n / max))

// Filtering is presentation only. A single residual sector includes every
// hidden country. It has no synthetic efficiency and never competes for rank.
export function honoursPages(
  h: Honours,
  years: number[],
  identity: (tag: string) => Identity,
  rowsPerPage = 10,
) {
  const result: HonourPage[] = []
  for (const air of [false, true]) {
    const data = air ? h.air : h.land
    if (!data) {
      result.push({ air, mode: 'missing', years, rows: [] })
      continue
    }
    const visible = data.rows
      .filter((r) => r.visible)
      .map((r, i) => ({
        ...r,
        ...identity(r.tag),
        color: palette[i % palette.length],
      }))
    const other = data.rows.filter((r) => !r.visible && r.impact > 0)
    const chart = visible.filter((r) => r.impact > 0).sort((a, b) => b.impact - a.impact)
    if (other.length)
      chart.push({
        ...other[0],
        tag: 'rest',
        player: false,
        name: t.honoursOthers,
        color: '#879297',
        score: null,
        impact: other.reduce((n, r) => n + r.impact, 0),
        history: years.map((_, i) => other.reduce((n, r) => n + r.history[i], 0)),
        gap: other.some((r) => r.gap),
        events: other.flatMap((r) => r.events ?? []),
        icEvents: other.flatMap((r) => r.icEvents ?? []),
        increments: other.every((r) => r.increments) ? other.flatMap((r) => r.increments!) : undefined,
      })
    if (chart.length)
      result.push({
        air,
        mode: 'impact',
        years,
        rows: chart,
        trend: contributionHistory(chart, years, h.hours, other, air),
      })
    visible.sort(
      (a, b) => (b.score ?? -1) - (a.score ?? -1) || b.impact - a.impact || a.tag.localeCompare(b.tag),
    )
    const count = pages(visible.length, rowsPerPage),
      length = Math.ceil(visible.length / count)
    for (let j = 0; j < count; j++)
      result.push({
        air,
        mode: 'score',
        years,
        rows: visible.slice(j * length, (j + 1) * length),
      })
  }
  return result
}

// Both services show the unadjusted replacement cost of equipment lost.
// Average army equipment uses the same IC-days as the land index.
function scoreLabels(row: Row, air: boolean) {
  const v = row.values
  function value(n?: number | null, partial = false) {
    if (n == null || !Number.isFinite(n)) return '—'
    if (partial) return n >= 1 ? fmt(Math.floor(n)) : '—'
    if (n > 0 && n < 1) return fmt(n, 1)
    return fmt(n)
  }
  const average = (key: string) => value(v.days && v[key] != null ? v[key] / v.days : null, !!v[key + 'Gap'])
  const partial = row.gap
  const dealt = value(v.ic, partial || !!v.icGap)
  const lost = value(v.icLost, partial || !!(v.icLostGap || v.unpricedLoss))
  if (!air) {
    const equipment = v.unpricedDays ? '—' : average('icDays')
    return [average('soldierDays'), equipment, value(v.men), dealt, value(v.menLost), lost]
  }
  const transport = [v.trucks, v.trains, v.railway_guns]
  return [
    average('planeDays'),
    dealt,
    lost,
    value(v.divisions, partial),
    value(v.buildings, partial),
    value(v.ships, partial),
    value(transport.every(Number.isFinite) ? transport.reduce((sum, n) => sum + n, 0) : null, partial),
  ]
}

export function drawHonours(c: CanvasRenderingContext2D, page: HonourPage, time: number, legend?: number) {
  const { air, mode, years, rows } = page
  const accent = air ? '#315f86' : '#236656'
  function text(
    label: string,
    x: number,
    y: number,
    size: number,
    width: number,
    align: CanvasTextAlign = 'left',
    color = ink,
    weight = 620,
    font = sans,
    spacing = 0,
  ) {
    c.fillStyle = color
    c.font = `${weight} ${size}px ${font}`
    c.textAlign = align
    c.textBaseline = 'middle'
    c.letterSpacing = `${spacing}px`
    c.fillText(label, x, y, width)
  }
  function rect(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  function flag(r: Entry, x: number, y: number, w: number) {
    if (!r.image) return
    const h = w * 0.634
    rect(x - 1, y - h / 2 - 1, w + 2, h + 2, '#14263448')
    c.drawImage(r.image, x, y - h / 2, w, h)
  }
  function small(label: string, x: number, y: number, width: number, align: CanvasTextAlign = 'center') {
    text(label.toUpperCase(), x, y, 23, width, align, muted, 700, sans, 1.8)
  }
  function medal(x: number, y: number) {
    c.save()
    c.translate(x, y)
    c.fillStyle = gold
    c.beginPath()
    for (let i = 0; i < 10; i++) {
      const angle = (i / 5 - 0.5) * Math.PI,
        r = i % 2 ? 7 : 16
      c.lineTo(r * Math.cos(angle), r * Math.sin(angle))
    }
    c.closePath()
    c.fill()
    for (const sign of [-1, 1]) {
      c.save()
      c.scale(sign, 1)
      for (let i = 0; i < 7; i++) {
        const a = 0.22 * i + 0.18
        c.beginPath()
        c.ellipse(25 * Math.sin(a), 24 * Math.cos(a) - 3, 6.4, 2.5, -a - 0.24, 0, 2 * Math.PI)
        c.fill()
      }
      c.restore()
    }
    c.restore()
  }
  // Keep the terms of replay.honours.efficiency in shares, even though
  // the neighbouring columns show raw counts and replacement costs.
  function formula() {
    const output = air ? tr('вклад', 'impact') : tr('урон', 'damage')
    const y = air ? 105 : 95
    function fraction(x: number, cost: string) {
      text(`2 × ${output}`, x, y - 24, 30, 188, 'center', accent, 720)
      rect(x - 96, y - 1, 192, 2, accent)
      text(`${output} + ${cost}`, x, y + 23, 28, 188, 'center', ink, 610)
    }
    const label = air ? t.honoursScore : tr('Балл', 'Score')
    text(`${label} = 100 ×`, 1151, y, 32, 199, 'right', ink, 740)
    text('(', 1168, y - 4, 71, 19, 'center', muted, 400)
    text(`${fmt(0.65, 2)} ×`, 1222, y, 31, 84, 'center', ink, 690)
    fraction(1369, tr('потери', 'losses'))
    text('+', 1486, y, 36, 32, 'center')
    text(`${fmt(0.35, 2)} ×`, 1549, y, 31, 84, 'center', ink, 690)
    fraction(1694, tr('силы', 'force'))
    text(')', 1804, y - 4, 71, 19, 'center', muted, 400)
    if (air) {
      const units = tr(
        'Потери и силы — доли потерянных самолётов и самолёто-суток на заданиях.',
        'Losses and force are shares of aircraft lost and aircraft-days on missions.',
      )
      text(units, 1812, 178, 25, 865, 'right', muted, 560)
      return
    }
    // airDelta is the signed difference between the final and raw averages.
    // Never add it to a score that already uses air-adjusted damage.
    const mean = tr(
      'Индекс = среднее баллов по людям и технике (IC)',
      'Index = mean of manpower and equipment (IC) scores',
    )
    text(mean, 1660, 173, 30, 709, 'right', ink, 670)
    text(`+ ${t.honoursAdjustment}`, 1669, 173, 30, 143, 'left', accent, 760)
  }
  medal(141, 84)
  text(t.hall.toUpperCase(), 195, 85, 29, 600, 'left', gold, 820, face, 3.2)
  const title = mode === 'impact' ? (air ? t.airShare : t.landShare) : air ? t.airRating : t.landRating
  const showFormula = mode === 'score' && rows.length > 0
  text(title, 108, 166, 61, showFormula ? 810 : 1570, 'left', ink, 810, face, -1.5)
  if (showFormula) formula()
  rect(108, 222, 1704, 2, rule)
  rect(108, 221, 154 * smooth(time / 1.15), 5, accent)
  if (!rows.length) {
    text(mode === 'missing' ? t.honoursAirAbsent : t.noData, 960, 580, 44, 1600, 'center', muted)
    return
  }
  const note =
    mode === 'impact'
      ? air
        ? tr(
            'На секторах показано число сбитых самолётов. Вклад учитывает также урон наземным и морским целям.',
            'Sectors show aircraft shot down. Contribution also includes damage to ground and naval targets.',
          )
        : tr(
            'Вклад поровну учитывает потери противника в людях и стоимости техники за вычетом урона авиации.',
            'Contribution weights enemy manpower and equipment cost losses equally, excluding direct air damage.',
          )
      : air
        ? tr(
            'IC — оценка стоимости замены самолётов. У противника учтены потери в воздушных боях, у своих — по всем причинам.',
            'Air-to-air victories and own losses from all causes, valued at aircraft replacement cost.',
          )
        : tr(
            'IC — оценка стоимости замены потерянной в бою техники до поправки на авиацию.',
            'Combat losses at equipment replacement cost in IC, before air adjustment.',
          )
  const incomplete = rows.some(
    ({ gap, values: v }) => gap || v?.unpricedDays || v?.unpricedLoss || v?.icGap || v?.icLostGap,
  )
  const partialIndex = air && mode === 'score' && rows.some((r) => r.gap && r.score != null)
  const key = partialIndex ? tr('* Индекс по неполным данным', '* Index based on partial records') : ''
  const foot =
    legend == null
      ? key
      : [note, key || (incomplete ? tr('В журналах есть пропуски.', 'Some records are missing.') : '')]
          .filter(Boolean)
          .join(' ')
  if (foot) text(foot, 960, 1043, 21, 1704, 'center', muted, 530)
  if (mode === 'impact') {
    const trend = page.trend ?? contributionHistory(rows, years, undefined, [], air)
    const current = contributionAt(trend, legend == null ? time : Infinity)
    const cx = 401,
      cy = 626,
      tau = 2 * Math.PI
    small(t.honoursPlayers, cx, 290, 540)
    const share = (n: number | null) => (n == null ? '—' : pct(n))
    const ring = (a: number, b: number, inner: number, outer: number, color: string) => {
      if (b - a < 0.0001) return
      c.beginPath()
      c.arc(cx, cy, outer, a, b)
      c.arc(cx, cy, inner, b, a, true)
      c.closePath()
      c.fillStyle = color
      c.fill()
    }
    let from = -Math.PI / 2
    ring(from, from + tau, 164, 272, '#183a4e0d')
    // Stable sector order keeps flags attached to their colours during overtakes.
    for (const [i, row] of rows.entries()) {
      const to = from + (current.shares[i] ?? 0) * tau,
        pad = Math.min(0.006, (to - from) * 0.095)
      ring(from + pad, to - pad, 164, 272, row.color)
      if (row.player) ring(from + pad, to - pad, 279, 286, gold)
      const count = current.counts[i]
      sectorLabel(
        c,
        cx,
        cy,
        164,
        272,
        from,
        to,
        row.color,
        count == null ? undefined : fmt(count),
        row.image ? (x, y, w) => flag(row, x - w / 2, y, w) : undefined,
      )
      from = to
    }
    text(share(current.playerShare), cx, cy, 65, 300, 'center', ink, 810, face, -1.7)
    // The same colour follows the country from sector to key and cumulative curve.
    const size = Math.min(17, rows.length),
      step = Math.min(73, 660 / size)
    const start =
      legend == null
        ? Math.min(
            Math.max(0, rows.length - size),
            Math.floor(clamp((time - 1) / 8, 0, 0.999) * pages(rows.length, 17)) * size,
          )
        : legend * size
    small(t.honoursCountry, 746, 290, 235, 'left')
    small(t.honoursShare, 1146, 290, 130, 'right')
    for (const [i, r] of rows.entries()) {
      const position = current.ranks[i] - start
      if (position <= -0.5 || position >= size - 0.5) continue
      const y = 334 + step * (position + 0.5)
      c.save()
      c.globalAlpha *= rowOpacity(i, current.ranks, current.values)
      rect(747, y - 13, 9, 26, r.color)
      flag(r, 771, y, 40)
      text(r.name, 825, y, Math.min(30, step * 0.67), 203, 'left', ink, 620)
      text(share(current.shares[i]), 1146, y, Math.min(30, step * 0.7), 112, 'right', r.color, 770)
      c.restore()
    }
    const x0 = 1264,
      w = 535,
      y0 = 891,
      h = 512
    small(
      air
        ? tr('Сбито самолётов, IC', 'Aircraft shot down, IC')
        : tr('Потери противника, чел.', 'Enemy casualties'),
      x0 + w / 2,
      290,
      w,
    )
    if (!trend.peak) {
      text(t.noData, x0 + w / 2, y0 - h / 2, 26, w, 'center', muted)
      return
    }
    const { max, ticks } = trend.axis
    for (const amount of ticks) {
      const y = y0 - (h * amount) / max
      rect(x0, y, w, 1.5, rule)
      text(abbreviated(amount), x0 - 14, y, 21, 86, 'right', muted)
    }
    for (const tick of trend.ticks) {
      const x = x0 + tick.x * w
      text(tick.label, x, y0 + 38, 23, 49, 'center', muted)
      rect(x, y0 - h, 1, h, '#1a344714')
    }
    const edge = x0 + current.edge * w
    if (legend == null && Number.isFinite(time) && time < 10 && current.date) {
      text(current.date, x0 + w / 2, 336, 25, w, 'center', accent, 690)
      rect(edge - 1, y0 - h, 2, h, '#29475755')
    }
    const y = (v: number) => y0 - (h * v) / max
    // The residual sector has one table row but every contributing country
    // still has its own line. Its sum is the dashed grey reference curve.
    function curvePath(curve: Float64Array, amount: number, color: string, width: number, marker: boolean) {
      if (!(amount > 0)) return
      c.beginPath()
      c.moveTo(x0, y(curve[0]))
      for (let i = 1; i <= current.i; i++) {
        // Skip the interiors of observed plateaus, keeping their two endpoints.
        if (curve[i - 1] !== curve[i] || curve[i + 1] !== curve[i]) c.lineTo(x0 + trend.x[i] * w, y(curve[i]))
      }
      c.lineTo(edge, y(amount))
      c.lineJoin = 'round'
      c.lineWidth = width
      c.strokeStyle = color
      c.stroke()
      if (!marker) return
      c.beginPath()
      c.arc(edge, y(amount), 5, 0, tau)
      c.fillStyle = color
      c.fill()
    }
    if (trend.minorLines.length > 1) {
      for (const [i, curve] of trend.minorLines.entries())
        curvePath(curve, current.minorValues[i], palette[i % palette.length] + '85', 1.8, false)
    }
    for (let j = rows.length - 1; j >= 0; j--) {
      const r = rows[j]
      c.save()
      if (r.tag === 'rest' && trend.minorLines.length > 1) c.setLineDash([8, 6])
      curvePath(trend.lines[j], current.amounts[j], r.color, r.impact > 0.01 ? 5 : 2, true)
      c.restore()
    }
    return
  }
  // Score pages show both sides of the unadjusted exchange. Only the
  // index uses air-neutral values. Army columns are time-weighted means.
  const group = (label: string, x: number, w: number) => {
    small(label, x + w / 2, 277, w - 6)
    rect(x, 306, w, 1.4, rule)
  }
  small(t.honoursCountry, 108, 345, 220, 'left')
  const labels = air
    ? [
        t.honoursPlanes,
        `${t.honoursKills}, IC`,
        `${t.honoursLost}, IC`,
        t.honoursDivisions,
        t.honoursIndustry,
        t.honoursShips,
        t.honoursSupply,
      ]
    : [t.honoursMen, 'IC', t.honoursMen, 'IC', t.honoursMen, 'IC']
  const ends = air ? [515, 666, 824, 965, 1094, 1201, 1349] : [564, 714, 884, 1034, 1201, 1351]
  if (air) {
    group(t.honoursFighters, 405, 427)
    group(t.honoursDamage, 856, 503)
  } else {
    group(t.honoursForces, 405, 317)
    group(t.honoursCasualties, 746, 296)
    group(t.honoursOwn, 1062, 297)
  }
  for (const [i, label] of labels.entries())
    text(label, ends[i], 345, 26, ends[i] - (ends[i - 1] ?? 396) - 14, 'right', muted, 620)
  small(t.honoursShare, 1493, 345, 120, 'right')
  small(t.honoursScore, 1812, 345, 176, 'right')
  if (!air) text(t.honoursAdjustment.toUpperCase(), 1558, 345, 23, 108, 'center', accent, 760, sans, 1.8)
  const start = air ? 1533 : 1623,
    length = 1706 - start,
    mid = start + length / 2
  text('100', mid, 346, 22, 62, 'center', muted)
  rect(108, 381, 1704, 2, rule)
  const rowHeight = Math.min(86, 617 / rows.length)
  for (const [i, r] of rows.entries()) {
    const y = 390 + (i + 0.5) * rowHeight,
      q = smooth((time - 0.1 - i * 0.085) / 0.79)
    c.save()
    c.globalAlpha *= q
    c.translate(0, 9 * (1 - q))
    if (i % 2 === 0) rect(102, y - rowHeight / 2 + 1, 1718, rowHeight - 2, '#36556209')
    flag(r, 112, y, 49)
    text(r.name, 179, y, 30, 206, 'left', ink, 670)
    for (const [j, label] of scoreLabels(r, air).entries()) {
      text(
        label,
        ends[j],
        y,
        29,
        ends[j] - (ends[j - 1] ?? 393) - 12,
        'right',
        j < (air ? 1 : 2) ? muted : ink,
        550,
      )
    }
    text(pct(r.impact), 1493, y, 29, 118, 'right', ink, 670)
    if (!air) {
      const a = r.airDelta
      text(
        a == null ? '—' : (a > 0 ? '+' : '') + fmt(a, 1),
        1597,
        y,
        27,
        88,
        'right',
        a == null || a === 0 ? muted : a > 0 ? accent : '#99513b',
        670,
      )
    }
    const score = r.score,
      color = score == null ? muted : score >= 100 ? accent : '#99513b'
    if (score != null) {
      rect(start, y - 7, length, 14, '#263d5214')
      rect(mid, y - 7, ((score - 100) / 200) * length * q, 14, color)
      rect(mid - 1, y - 13, 2, 26, '#19304296')
      if (air && r.gap) text('*', 1815, y - 6, 28, 18, 'left', color, 780)
    }
    text(fmt(score, 1), 1812, y, 32, 95, 'right', color, 780)
    c.restore()
  }
}
