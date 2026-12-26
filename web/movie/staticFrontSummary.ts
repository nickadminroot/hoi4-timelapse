import { fmt, type Replay } from '../src/data'
import { signs } from '../src/symbols'
import { amount, byCost, equipmentNote, lossTotal, rows, type FrontFrame } from './frontPage'
import type { Position } from './staticFrontData'
import { hair, ink, muted, paper } from './staticFrontArt'
import { chartKey, damage, forceLabel, forces } from './frontHistory'
import { lossKeys, overview, type Profile } from './staticFrontMetrics'
import { tr } from './pageArt'
import { face, sans } from './sidebar'
import { msg } from '../src/i18n'

export const summaryHeight = 1352
const left = 76,
  end = 1844,
  split = 758,
  start = 824,
  mid = (start + end) / 2
const captions: typeof rows = {
  ...rows,
  supply_ratio: ['crate', msg.supply],
  people: rows.week_casualties,
  ground: rows.week_ground_ic,
  air: rows.week_air_ic,
}
export function drawSummary(
  c: CanvasRenderingContext2D,
  repo: Replay,
  frame: FrontFrame,
  steps: Position[],
  colors: string[],
  date: (n: number) => string,
  extra?: { x: number; y: number; w: number; h: number },
) {
  const {
    sides,
    page: { row },
  } = frame
  const { series, totals, counts, daily, days, time, starts } = overview(row, repo.meta.frames)
  const label = (
    value: string,
    x: number,
    y: number,
    size: number,
    max: number,
    align: CanvasTextAlign = 'center',
    color = ink,
    weight = 670,
    font = sans,
  ) => {
    c.fillStyle = color
    c.font = `${weight} ${size}px ${font}`
    c.textAlign = align
    c.textBaseline = 'middle'
    c.fillText(value, x, y, max)
  }
  const bar = (x: number, y: number, w: number, h: number, color = hair) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  const caption = (key: string, x: number, y: number, size: number, w: number) => {
    const [glyph, name] = captions[key]
    c.font = `660 ${size}px ${sans}`
    const text = Math.min(w - size - 9, c.measureText(name).width)
    c.save()
    c.translate(x - (text + size + 9) / 2, y - size / 2)
    c.scale(size / 24, size / 24)
    c.fillStyle = muted
    c.fill(new Path2D(signs[glyph]), 'evenodd')
    c.restore()
    label(name, x + (size + 9) / 2, y + 1, size, text)
  }
  const header = (text: string, x: number, y: number, w: number) => {
    label(text, x + w / 2, y, 32, w - 32, 'center', ink, 780, face)
    const pad = Math.max(0, (w - c.measureText(text).width) / 2 - 24)
    bar(x, y, pad, 1.5)
    bar(x + w - pad, y, pad, 1.5)
  }
  function chart(
    data: Profile,
    x: number,
    y: number,
    w: number,
    h: number,
    one?: number,
    percent = false,
    limit = 0,
  ) {
    const base = y + h
    let max = percent ? 100 : limit
    if (!percent) for (const t of data) for (const v of t.points) max = Math.max(max, v ?? 0)
    for (let k = 1; k < 4; k++) bar(x + (w * k) / 4, y, 1, h, '#20394b1b')
    bar(x, base, w, 1.25, '#28475450')
    if (one == null && !limit) for (const k of [0, 0.5]) bar(x, y + k * h, w, 1, '#20394b24')
    c.save()
    c.lineCap = c.lineJoin = 'round'
    for (const [j, trace] of data.entries()) {
      if (one != null && j !== one) continue
      const color = sides[j].color,
        line = new Path2D(),
        area = new Path2D()
      let draw = false,
        lastX = x,
        lastY = base
      const stop = () => {
        if (draw) {
          area.lineTo(lastX, base)
          area.closePath()
          draw = false
        }
      }
      for (const [i, v] of trace.points.entries()) {
        if (starts[i] || v == null) stop()
        if (v == null) continue
        lastX = x + time[i] * w
        lastY = base - (max ? v / max : 0) * h
        if (!draw) {
          line.moveTo(lastX, lastY)
          area.moveTo(lastX, base)
          draw = true
        }
        line.lineTo(lastX, lastY)
        area.lineTo(lastX, lastY)
      }
      stop()
      const wash = c.createLinearGradient(0, y, 0, base)
      wash.addColorStop(0, color + (one == null ? '44' : '68'))
      wash.addColorStop(1, color + '0c')
      c.fillStyle = wash
      c.fill(area)
      c.lineWidth = one == null ? 4 : 2.8
      c.strokeStyle = color
      c.stroke(line)
      if (trace.points.at(-1) != null && one == null) {
        c.save()
        c.translate(lastX, lastY)
        if (j) c.rotate(Math.PI / 4)
        bar(-7, -7, 14, 14, paper)
        bar(-5, -5, 10, 10, color)
        c.restore()
      }
    }
    c.restore()
  }
  function profile(key: string, y: number, small = false) {
    const data = series[chartKey(key)],
      men = key === 'soldiers',
      percent = key === 'supply_ratio'
    const lo = small ? left : start,
      hi = small ? split : end,
      center = (lo + hi) / 2
    const n = small ? 115 : men ? 191 : 153,
      half = small ? 101 : 122
    const w = (hi - lo) / 2 - half - n - 14,
      h = men ? 57 : small ? 42 : 48
    caption(key, center, y - 7, small ? 22 : 26, 2 * half - 14)
    const [a, b] = data.map((v) => v.mean.value),
      total = a != null && b != null ? a + b : 0
    if (total > 0 && !data.some((v) => v.mean.sign === '≥')) {
      const span = 2 * half - 37
      const frac = a! / total
      bar(center - span / 2, y + 17, span * frac, 6, sides[0].color)
      bar(center + span / 2, y + 17, span * (frac - 1), 6, sides[1].color)
      if (frac && frac < 1) bar(center + span * (frac - 0.5) - 1, y + 17, 2, 6, paper)
    }
    const labels = daily[lossKeys.indexOf(key)] ?? series[forceLabel(key)].map((v) => v.mean)
    for (const [j, mean] of labels.entries()) {
      const color = sides[j].color,
        align = j ? 'right' : 'left',
        x = j ? hi : lo
      const digits = small || percent || (mean.value ?? 0) < 100 ? 1 : 0
      const value = amount(mean, digits) + (percent && mean.value != null ? '%' : '')
      label(value, x, men && !extra ? y - 12 : y, men ? 43 : small ? 27 : 32, n, align, color, 770)
      if (men && !extra)
        label(`${tr('Пик', 'Peak')} ${fmt(row.peakMen[j])}`, x, y + 24, 22, n, align, muted, 590)
      chart(data, j ? center + half : lo + n + 14, y - h / 2, w, h, j, percent)
    }
  }

  if (extra) {
    const { x, y, w, h } = extra
    const men = series.soldiers
    const highest = Math.max(1, ...row.peakMen)
    const top = y + 133
    const height = Math.min(h - 198, 390)
    header(tr('Силы на линии', 'Troops on the front'), x, y + 18, w)
    sides.forEach((side, j) => {
      label(side.name, j ? x + w : x, y + 73, 24, w / 2 - 12, j ? 'right' : 'left', side.color, 740)
    })
    const nice = Math.pow(10, Math.floor(Math.log10(highest)) - 1)
    const limit = Math.ceil(highest / (4 * nice)) * 4 * nice
    const left = x + 131
    const width = w - 141
    for (let i = 0; i <= 4; i++) {
      const cy = top + height * (1 - i / 4)
      label(fmt((limit * i) / 4), left - 14, cy, 20, 111, 'right', muted, 570)
      bar(left, cy, width, 1.35)
    }
    chart(men, left, top, width, height, undefined, false, limit)
    for (const [j, data] of men.entries()) {
      const index = data.points.indexOf(row.peakMen[j])
      if (index < 0) continue
      const xx = left + width * time[index],
        yy = top + height * (1 - row.peakMen[j] / limit)
      c.beginPath()
      c.arc(xx, yy, 6, 0, Math.PI * 2)
      c.fillStyle = sides[j].color
      c.strokeStyle = paper
      c.lineWidth = 3
      c.stroke()
      c.fill()
    }
    label(date(row.first), left, top + height + 35, 21, width / 2 - 5, 'left', muted)
    label(date(row.last), x + w, top + height + 35, 21, width / 2 - 5, 'right', muted)
    if (h > 690) {
      for (const [j, trace] of men.entries()) {
        const index = trace.points.indexOf(row.peakMen[j])
        if (index < 0) continue
        const cy = top + height + 99 + j * 46
        label(
          tr('Пик', 'Peak') + ' · ' + date(row.samples[index].n),
          x,
          cy,
          24,
          w / 2 - 6,
          'left',
          sides[j].color,
        )
        label(fmt(row.peakMen[j]), x + w, cy, 29, w / 2 - 6, 'right', sides[j].color, 760)
      }
    }
  }
  label(tr('Численность по датам', 'Troops by date'), left, 58, 36, split - left, 'left', ink, 790, face)
  label(tr('Средние силы', 'Average forces'), mid, 58, 31, 254, 'center', ink, 780, face)
  bar(left, 98, split - left, 1.5)
  bar(start, 98, end - start, 1.5)
  label(tr('Дата', 'Date'), left, 131, 23, 160, 'left', muted)
  for (const [j, side] of sides.entries()) {
    const x = j ? end : start,
      direction = j ? -1 : 1
    const width = 355 - side.flags.length * 44
    label(side.name, x, 58, 34, width, j ? 'right' : 'left', side.color, 780, face)
    const used = Math.min(width, c.measureText(side.name).width)
    for (const [k, { image }] of side.flags.entries()) {
      const fx = x + direction * (used + 32 + 44 * k) - 19
      c.drawImage(image, fx, 46, 38, 25)
      c.strokeStyle = hair
      c.strokeRect(fx, 46, 38, 25)
    }
    label(side.name, split - (1 - j) * 212, 131, 23, 202, 'right', side.color, 710)
  }
  const step = Math.min(77, 354 / Math.max(steps.length, 1))
  for (const [i, s] of steps.entries()) {
    const y = 166 + step * (i + 0.5)
    bar(left, y - 2, 45, 4, colors[i])
    c.fillStyle = colors[i]
    c.beginPath()
    c.arc(left + 22, y, 15, 0, 2 * Math.PI)
    c.fill()
    label(String(i + 1), left + 22, y + 1, 20, 25, 'center', '#fff', 810)
    label(date(s.n), left + 65, y + 1, 24, 190, 'left')
    for (const [j, v] of row.samples[s.i].values.soldiers.entries())
      label(fmt(v.value), split - (1 - j) * 212, y, 30, 200, 'right', sides[j].color, 740)
    bar(left, y + step / 2, split - left, 1)
  }
  const totalDays = tr('Суток на линии', 'Days on front')
  label(totalDays, left, 561, 25, 320, 'left', muted)
  label(fmt(days, 2), split, 561, 31, 250, 'right', ink, 760)
  header(tr('Средний урон за сутки', 'Average damage per day'), left, 643, split - left)
  for (const [j, s] of sides.entries())
    label(s.name, j ? split : left, 704, 24, 300, j ? 'right' : 'left', s.color, 720)
  damage.forEach((key, i) => profile(key, 768 + i * 90, true))
  profile('soldiers', 156)
  for (const [i, key] of [...forces.slice(1), 'supply_ratio'].entries()) profile(key, 252 + i * 74)
  label(equipmentNote, mid, 597, 19, end - start, 'center', muted, 540)
  header(tr('Средние потери за сутки', 'Average losses per day'), start, 643, end - start)
  lossKeys.forEach((key, i) => profile(key, 717 + i * 76))
  header(tr('Суммарные потери за период', 'Total losses over the period'), left, 953, end - left)
  for (const [k, data] of totals.entries()) {
    const w = 542,
      x = left + (k * (end - left - w)) / 2
    caption(lossKeys[k], x + w / 2, 1016, 26, 212)
    for (const [j, count] of counts[k].entries())
      label(lossTotal(count), j ? x + w : x, 1016, 35, 163, j ? 'right' : 'left', sides[j].color, 770)
    chart(data, x, 1067, w, 157)
    const [a, b] = data.map((v) => v.mean.value)
    if (a && b && Math.min(a, b) >= 0.005 && data.every((v) => v.mean.sign !== '≥')) {
      const d = Math.min(a, b)
      const ratio = `${fmt(a / d, 2)} ∶ ${fmt(b / d, 2)}`
      const middle = x + w / 2 - (k ? 26 : 0)
      label(ratio, middle, 1261, 27, 178)
      if (k)
        label(
          byCost,
          middle + Math.min(178, c.measureText(ratio).width) / 2 + 10,
          1261,
          20,
          55,
          'left',
          muted,
          580,
        )
    }
    label(date(row.first), x, 1261, 22, 178, 'left', muted, 590)
    label(date(row.last), x + w, 1261, 22, 178, 'right', muted, 590)
  }
  label(
    tr(
      'Средние учитывают время на линии. Урон, часть потерь и стоимость снаряжения восстановлены по сейвам.',
      'Averages reflect time on the front. Damage, some losses and equipment costs are estimated from saves.',
    ),
    960,
    1318,
    21,
    1750,
    'center',
    muted,
    540,
  )
}
