import { clamp, fmt, type Dict } from '../src/data'
import { msg } from '../src/i18n'
import { face, sans } from './sidebar'
import { smooth } from './scene'

type Row = {
  tag: string
  impact: number
  history: number[]
  score: number | null
  airDelta: number | null
  visible: boolean
  player: boolean
  gap: boolean
  values: Dict<number>
}
type Table = { rows: Row[]; total: Dict<number> }
export type Honours = {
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
const pct = (n: number) => (n > 0 && n < 0.001 ? `<${fmt(0.1, 1)}%` : fmt(n * 100, 1) + '%')
const pages = (n: number, max: number) => Math.max(1, Math.ceil(n / max))

// Filtering is presentation only. A single residual sector includes every
// hidden country. It has no synthetic efficiency and never competes for rank.
export function honoursPages(h: Honours, years: number[], identity: (tag: string) => Identity) {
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
    const chart = visible.filter((r) => r.impact > 0)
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
      })
    if (chart.length) result.push({ air, mode: 'impact', years, rows: chart })
    visible.sort(
      (a, b) => (b.score ?? -1) - (a.score ?? -1) || b.impact - a.impact || a.tag.localeCompare(b.tag),
    )
    const count = pages(visible.length, 10),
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

export function drawHonours(c: CanvasRenderingContext2D, page: HonourPage, time: number) {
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
  medal(141, 84)
  text(t.hall.toUpperCase(), 195, 85, 29, 600, 'left', gold, 820, face, 3.2)
  const title = mode === 'impact' ? (air ? t.airShare : t.landShare) : air ? t.airRating : t.landRating
  text(title, 108, 166, 61, 1570, 'left', ink, 810, face, -1.5)
  rect(108, 222, 1704, 2, rule)
  rect(108, 221, 154 * smooth(time / 1.15), 5, accent)
  if (!rows.length) {
    text(mode === 'missing' ? t.honoursAirAbsent : t.noData, 960, 580, 44, 1600, 'center', muted)
    return
  }
  if (mode === 'impact') {
    const q = smooth((time - 0.24) / 2.2),
      cx = 401,
      cy = 626,
      tau = 2 * Math.PI
    small(t.honoursPlayers, cx, 290, 540)
    const players = rows.reduce((n, r) => n + (r.player ? r.impact : 0), 0)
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
    ring(from, from + tau, 177, 272, '#183a4e0d')
    for (const row of rows) {
      const to = from + row.impact * tau * q,
        pad = Math.min(0.006, (to - from) * 0.095),
        angle = (from + to) / 2
      ring(from + pad, to - pad, 177, 272, row.color)
      if (row.player) ring(from + pad, to - pad, 279, 286, gold)
      if (row.image && to - from > 0.19) {
        const size = Math.min(60, 148 * (to - from))
        flag(row, cx + 224 * Math.cos(angle) - size / 2, cy + 224 * Math.sin(angle), size)
      }
      from = to
    }
    text(pct(players * q), cx, cy, 65, 300, 'center', ink, 810, face, -1.7)
    // The same colour follows the country from sector to key and cumulative curve.
    const size = Math.min(17, rows.length),
      step = Math.min(73, 660 / size)
    const start = Math.min(
      Math.max(0, rows.length - size),
      Math.floor(clamp((time - 1) / 8, 0, 0.999) * pages(rows.length, 17)) * size,
    )
    small(t.honoursCountry, 746, 290, 235, 'left')
    small(t.honoursShare, 1146, 290, 130, 'right')
    for (const [i, r] of rows.slice(start, start + size).entries()) {
      const y = 334 + step * (i + 0.5)
      c.save()
      c.globalAlpha *= smooth((time - 0.25 - i * 0.055) / 0.6)
      rect(747, y - 13, 9, 26, r.color)
      flag(r, 771, y, 40)
      text(r.name, 825, y, Math.min(30, step * 0.67), 203, 'left', ink, 620)
      text(pct(r.impact), 1146, y, Math.min(30, step * 0.7), 112, 'right', r.color, 770)
      c.restore()
    }
    const x0 = 1264,
      w = 535,
      y0 = 891,
      h = 512,
      n = years.length
    small(t.honoursTrend, x0 + w / 2, 290, w)
    const max = Math.max(0.04, Math.ceil(Math.max(...rows.map((r) => r.impact)) * 10) / 10)
    for (let j = 0; j <= 4; j++) {
      const y = y0 - (h * j) / 4
      rect(x0, y, w, 1.5, rule)
      text(
        fmt(max * j * 25, Number.isInteger(max * j * 25) ? 0 : 1) + '%',
        x0 - 14,
        y,
        21,
        78,
        'right',
        muted,
      )
    }
    const progress = smooth((time - 0.45) / 5.6)
    for (let j = 0; j < n; j++) {
      const x = x0 + ((j + 1) / n) * w
      if ((n - 1 - j) % Math.ceil(n / 7) === 0) text(String(years[j]), x, y0 + 38, 24, 70, 'center', muted)
      rect(x, y0 - h, 1, h, '#1a344714')
    }
    c.save()
    c.beginPath()
    c.rect(x0 - 3, y0 - h - 10, (w + 8) * progress, h + 18)
    c.clip()
    for (const r of [...rows].reverse()) {
      c.beginPath()
      c.moveTo(x0, y0)
      let value = 0
      for (const [i, a] of r.history.entries()) {
        value += a
        c.lineTo(x0 + ((i + 1) / n) * w, y0 - (h * value) / max)
      }
      c.lineJoin = 'round'
      c.lineWidth = r.impact > 0.01 ? 5 : 2
      c.strokeStyle = r.color
      c.stroke()
      c.beginPath()
      c.arc(x0 + w, y0 - (h * value) / max, 5, 0, tau)
      c.fillStyle = r.color
      c.fill()
    }
    c.restore()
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
        t.honoursKills,
        t.honoursLost,
        t.honoursDivisions,
        t.honoursIndustry,
        t.honoursShips,
        t.honoursSupply,
      ]
    : [t.honoursMen, 'IC', t.honoursMen, 'IC', t.honoursMen, 'IC']
  const ends = air ? [520, 651, 788, 943, 1077, 1194, 1349] : [564, 714, 884, 1034, 1201, 1351]
  if (air) {
    group(t.honoursFighters, 405, 392)
    group(t.honoursDamage, 821, 538)
  } else {
    group(t.honoursForces, 405, 317)
    group(t.honoursCasualties, 746, 296)
    group(t.honoursOwn, 1062, 297)
  }
  for (const [i, label] of labels.entries())
    text(label, ends[i], 345, 26, ends[i] - (ends[i - 1] ?? 396) - 14, 'right', muted, 620)
  small(t.honoursShare, 1493, 345, 120, 'right')
  small(t.honoursScore, 1812, 345, 176, 'right')
  if (!air) small(t.honoursAdjustment, 1558, 345, 108)
  const start = air ? 1533 : 1623,
    length = 1706 - start,
    mid = start + length / 2
  text('100', mid, 346, 22, 62, 'center', muted)
  rect(108, 381, 1704, 2, rule)
  const rowHeight = Math.min(86, 617 / rows.length)
  for (const [i, r] of rows.entries()) {
    const y = 390 + (i + 0.5) * rowHeight,
      v = r.values,
      q = smooth((time - 0.1 - i * 0.085) / 0.79)
    const avg = (key: string) => (v.days && v[key] != null ? v[key] / v.days : null)
    const values = air
      ? [
          avg('planeDays'),
          v.kills ?? 0,
          v.lost ?? 0,
          v.divisions ?? 0,
          v.buildings ?? 0,
          v.ships ?? 0,
          (v.trucks ?? 0) + (v.trains ?? 0) + (v.railway_guns ?? 0),
        ]
      : [avg('soldierDays'), avg('icDays'), v.men ?? 0, v.ic ?? 0, v.menLost ?? 0, v.icLost ?? 0]
    c.save()
    c.globalAlpha *= q
    c.translate(0, 9 * (1 - q))
    if (i % 2 === 0) rect(102, y - rowHeight / 2 + 1, 1718, rowHeight - 2, '#36556209')
    flag(r, 112, y, 49)
    text(r.name, 179, y, 30, 206, 'left', ink, 670)
    for (const [j, a] of values.entries()) {
      const label = a == null ? '—' : a > 0 && a < 1 ? '<1' : fmt(a)
      text(
        r.gap && j > 0 ? (a && a >= 1 ? `≥${label}` : '—') : label,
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
    }
    text(fmt(score, 1), 1812, y, 32, 95, 'right', color, 780)
    c.restore()
  }
}
