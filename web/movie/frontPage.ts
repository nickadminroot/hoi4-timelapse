import { dateLabel, fmt, lerp, type Replay } from '../src/data'
import { msg } from '../src/i18n'
import { signs } from '../src/symbols'
import { face, sans } from './sidebar'
import { diameter, finish, type FrontPage } from './frontHistory'
import { smooth } from './scene'

export type FrontFrame = {
  page: FrontPage
  map: HTMLCanvasElement
  title: string
  sides: { name: string; color: string; flags: { image: HTMLImageElement; first: number }[] }[]
}
const ink = '#162630',
  muted = '#4d6068',
  hair = '#2d435539',
  paper = '#f5f5ed'
const center = 431,
  middle = 554,
  r = diameter / 2,
  turn = 2 * Math.PI
const left = 866,
  end = 1804,
  columns = [1333, 1664]
const paths = ['soldier', 'tank', 'plane', 'battle'] as const
const labels = [msg.manpower, msg.equipmentIc, msg.aircraft]

// A chart has one fixed scale for its two lines. Keep the two value
// columns fixed as the lines overtake one another.
export function drawFrontPage(c: CanvasRenderingContext2D, repo: Replay, frame: FrontFrame) {
  const { page, map, title, sides } = frame
  const { row, progress, elapsed, hour } = page
  const stroke = (color: string, width: number) => {
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  const line = (x: number, y: number, a: number, b: number, color = hair, width = 1) => {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(a, b)
    stroke(color, width)
  }
  const circle = (x: number, y: number, rad: number) => {
    c.beginPath()
    c.arc(x, y, rad, 0, turn)
  }
  const label = (
    str: string,
    x: number,
    y: number,
    size: number,
    weight: number,
    color = ink,
    align: CanvasTextAlign = 'left',
    max = 900,
    font = sans,
  ) => {
    c.textAlign = align
    c.textBaseline = 'middle'
    c.fillStyle = color
    c.font = `${weight} ${size}px ${font}`
    c.fillText(str, x, y, max)
  }
  const icon = (index: number, x: number, y: number) => {
    c.save()
    c.translate(x, y)
    c.scale(1.6, 1.6)
    c.fillStyle = muted
    c.fill(new Path2D(signs[paths[index]]), 'evenodd')
    c.restore()
  }
  c.save()
  c.globalAlpha *= page.fade
  c.translate(0, 14 * (1 - page.fade))
  label(title, center, 122, 58, 800, ink, 'center', 710, face)
  label(msg.losses, left, 122, 47, 800, ink, 'left', 225, face)
  const first = row.hours[0],
    last = row.hours.at(-1)!,
    cursor = lerp(left, end, progress)
  const at = (h: number) => (first === last ? end : lerp(left, end, (h - first) / (last - first)))
  const marker = (j: number, x: number, y: number) => {
    const size = j === 0 ? 7 : 9
    if (j === 0) circle(x, y, size)
    else {
      c.beginPath()
      c.moveTo(x, y - size)
      c.lineTo(x + size, y)
      c.lineTo(x, y + size)
      c.lineTo(x - size, y)
      c.closePath()
    }
    c.fillStyle = sides[j].color
    c.fill()
    stroke(paper, 2)
  }
  sides.forEach(({ name, color, flags }, j) => {
    const x = columns[j]
    c.font = `730 34px ${sans}`
    const w = Math.min(264, c.measureText(name).width)
    line(x - w / 2 - 50, 94, x - w / 2 - 8, 94, color, 5)
    marker(j, x - w / 2 - 29, 94)
    label(name, x + 25, 94, 34, 730, color, 'center', 264)
    const opening = flags.map(({ first: entry }) =>
      entry === first ? 1 : smooth((hour - entry) / Math.max(1, 0.047 * (last - first))),
    )
    const width = opening.reduce((n, u) => n + u, 0)
    for (const [i, { image }] of flags.entries()) {
      c.save()
      const u = opening[i]
      c.globalAlpha *= u
      const fx = x - 26 + 62 * (i - (width - 1) * 0.5),
        fy = 125 + 7 * (1 - u)
      c.drawImage(image, fx, fy, 52, 34)
      c.strokeStyle = '#17263556'
      c.lineWidth = 1.5
      c.strokeRect(fx, fy, 52, 34)
      c.restore()
    }
  })
  line(left, 184, end, 184)

  // The rim and the chart cursor are two readings of the same clock.
  c.save()
  c.translate(center, middle)
  const zoom = 0.965 + 0.035 * smooth(elapsed / 0.78)
  c.scale(zoom, zoom)
  circle(0, 0, r + 4)
  c.shadowBlur = 28
  c.shadowOffsetY = 8
  c.shadowColor = '#27374630'
  c.fillStyle = paper
  c.fill()
  c.shadowColor = 'transparent'
  circle(0, 0, r)
  c.save()
  c.clip()
  c.drawImage(map, -r, -r, diameter, diameter)
  c.restore()
  stroke('#20394675', 1.4)
  circle(0, 0, r + 11)
  stroke(hair, 2)
  for (let i = 0; i < 120; i++) {
    const thick = i % 10 === 0
    line(0, -r - 18, 0, -r - (thick ? 31 : 23), thick ? muted : hair, thick ? 2 : 1.5)
    c.rotate(turn / 120)
  }
  const angle = turn * (progress - 0.25)
  c.beginPath()
  c.arc(0, 0, r + 11, -turn / 4, angle)
  stroke('#496674', 5)
  circle(Math.cos(angle) * (r + 11), Math.sin(angle) * (r + 11), 7)
  c.fillStyle = ink
  c.fill()
  stroke(paper, 2)
  c.restore()
  const final = smooth((elapsed - finish) / 0.45),
    x = center - (page.battles != null ? 110 : 0) * final
  if (page.battles != null) {
    icon(3, x - 132, 959)
    label(msg.battles, x - 80, 976, 28, 600, muted, 'left', 90)
    label(fmt(page.battles), x + 125, 976, 36, 760, ink, 'right', 97)
  }
  if (final) {
    c.save()
    c.globalAlpha *= final
    const x = center + (page.battles == null ? 0 : 128)
    if (page.battles != null) line(x - 85, 957, x - 85, 994, hair, 2)
    label(row.active ? msg.finale.ongoing : msg.finale.closed, x + 12, 976, 28, 650, muted, 'center', 207)
    c.restore()
  }
  for (const [metric, pair] of page.losses.entries()) {
    c.save()
    c.globalAlpha *= smooth((elapsed - 0.12 * metric) / 0.55)
    const top = 287 + 246 * metric,
      bottom = top + 132
    const height = (v: number | null) =>
      v == null ? null : bottom - (v / Math.max(1, row.max[metric])) * (bottom - top)
    icon(metric, left, top - 66)
    label(labels[metric], left + 55, top - 48, 35, 700)
    line(left, bottom, end, bottom, '#31495a60', 1.5)
    for (let i = 0; i <= 4; i++) {
      const x = lerp(left, end, i / 4)
      line(x, top, x, bottom, '#31495a1f')
    }
    line(left, top, end, top, '#31495a1f')
    line(left, (top + bottom) / 2, end, (top + bottom) / 2, '#31495a1f')
    if (first !== last) line(cursor, top - 5, cursor, bottom + 7, '#31495a93', 1.6)
    const points = pair.map((v) => height(v.value))
    c.lineJoin = 'round'
    c.lineCap = 'round'
    for (const [j, side] of sides.entries()) {
      const { value, sign } = pair[j]
      const amount =
        sign === '≥' && value != null ? (value < 1 ? fmt(value, 2) : fmt(Math.floor(value))) : fmt(value)
      label(sign + amount, columns[j], top - 48, 43, 780, side.color, 'center', 278)
      const line = new Path2D(),
        area = new Path2D()
      let pen = false,
        start = 0,
        x = left
      const close = () => {
        if (!pen) return
        area.lineTo(x, bottom)
        area.lineTo(start, bottom)
        area.closePath()
        pen = false
      }
      const plot = (next: number, y: number | null) => {
        if (y == null) {
          close()
          return
        }
        x = next
        if (!pen) {
          line.moveTo(x, y)
          area.moveTo(x, y)
          start = x
        } else {
          line.lineTo(x, y)
          area.lineTo(x, y)
        }
        pen = true
      }
      for (let n = 0; n <= page.i; n++) plot(at(row.hours[n]), height(row.samples[n].losses[metric][j].value))
      plot(cursor, points[j])
      close()
      const wash = c.createLinearGradient(0, top, 0, bottom)
      wash.addColorStop(0, side.color + '42')
      wash.addColorStop(1, side.color + '08')
      c.fillStyle = wash
      c.fill(area)
      c.lineWidth = 4.5
      c.strokeStyle = side.color
      c.stroke(line)
    }
    points.forEach((p, j) => {
      if (p != null) marker(j, cursor, p)
    })
    c.restore()
  }
  const date = (h: number) => dateLabel(repo.date(h), 'numbers')
  if (first !== last) {
    const ticks = last - first >= 48 ? [first, lerp(first, last, 0.5), last] : [first, last]
    for (const h of ticks) {
      c.save()
      c.globalAlpha *= smooth((Math.abs(at(h) - cursor) - 129) / 50)
      label(date(h), at(h), 972, 25, 550, muted, 'center')
      c.restore()
    }
  }
  const moving = progress > 0 && progress < 1
  label((moving ? '≈ ' : '') + date(hour), cursor, 972, 32, 780, ink, 'center')
  c.restore()
}
