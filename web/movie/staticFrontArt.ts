import { fmt, type Replay } from '../src/data'
import { type Incident, type Position } from './staticFrontData'
import { along, contours, distance, nearest, type Point, type Projection, type Shift } from './staticFrontMap'
import { sans } from './sidebar'

export const ink = '#162630',
  muted = '#4d6068',
  paper = '#f5f5ed',
  hair = '#2d435539'
const swatches = ['#2256a4', '#008174', '#7653a3', '#b47a0a', '#bc4971', '#b43316']
export function colorsFor(steps: Position[]) {
  return steps.map(
    (_, i) => swatches[Math.round((i * (swatches.length - 1)) / Math.max(1, steps.length - 1))],
  )
}
const light = '#fffef6',
  marker = '#243a47'
export function badge(c: CanvasRenderingContext2D, event: Incident, index: number, x: number, y: number) {
  c.save()
  c.translate(x, y)
  c.lineWidth = 3.5
  c.strokeStyle = light
  c.fillStyle = marker
  c.beginPath()
  c.roundRect(-43, -19, 86, 38, 20)
  c.fill()
  c.stroke()
  c.fillStyle = light
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = `650 19px ${sans}`
  c.fillText(String(index + 1), -24, 1, 25)
  c.beginPath()
  c.roundRect(-7, -15, 46, 30, 15)
  c.fill()
  c.fillStyle = marker
  c.font = `840 24px ${sans}`
  c.fillText(fmt(event.count), 16, 1, 37)
  c.restore()
}
const flagWidth = 48,
  flagHeight = 30,
  flagGap = 9,
  rowPitch = flagHeight + 8
export const extraCountryHeight = (count: number, across: number) =>
  Math.max(0, Math.ceil(count / across) - 1) * rowPitch

// Only the first line shares space with the outcome and its date. Keep flags
// at a fixed size and let missing flags share the remaining room as text.
export function drawCountries(
  c: CanvasRenderingContext2D,
  marks: (HTMLImageElement | string)[],
  x: number,
  y: number,
  width: number,
  across: number,
) {
  c.save()
  c.font = `720 21px ${sans}`
  c.textAlign = 'left'
  c.textBaseline = 'middle'
  c.imageSmoothingQuality = 'high'
  let firstWidth = 0
  for (let i = 0; i < marks.length; i += across) {
    const row = marks.slice(i, i + across)
    const names = row.filter((m) => typeof m === 'string').length
    const room = i ? width : width - 354 // Outcome including its trailing date and gap.
    const fixed = (row.length - names) * flagWidth + (row.length - 1) * flagGap
    const cy = y + (i / across) * rowPitch
    let dx = 0
    for (const mark of row) {
      if (typeof mark === 'string') {
        const max = (room - fixed) / names
        c.fillStyle = muted
        c.fillText(mark, x + dx, cy, max)
        dx += Math.min(max, c.measureText(mark).width)
      } else {
        const top = cy - flagHeight / 2
        c.fillStyle = '#16253244'
        c.fillRect(x + dx - 1, top - 1, flagWidth + 2, flagHeight + 2)
        c.drawImage(mark, x + dx, top, flagWidth, flagHeight)
        dx += flagWidth
      }
      dx += flagGap
    }
    if (!i) firstWidth = dx - flagGap
  }
  c.restore()
  return firstWidth
}

function stroke(c: CanvasRenderingContext2D, a: Point, b: Point, color: string, width: number) {
  c.beginPath()
  c.moveTo(a.x, a.y)
  c.lineTo(b.x, b.y)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
function arrow(c: CanvasRenderingContext2D, { a, b, index }: Shift, colors: string[]) {
  c.save()
  c.translate(a.x, a.y)
  c.rotate(Math.atan2(b.y - a.y, b.x - a.x))
  const end = distance(a, b) - 5
  c.beginPath()
  c.moveTo(6, -3.7)
  c.lineTo(end - 16, -3.7)
  c.lineTo(end - 19, -10)
  c.lineTo(end, 0)
  c.lineTo(end - 19, 10)
  c.lineTo(end - 16, 3.7)
  c.lineTo(6, 3.7)
  c.closePath()
  c.strokeStyle = light
  c.lineWidth = 4.5
  c.stroke()
  c.fillStyle = colors[index]
  c.fill()
  c.restore()
}

// A small occupancy raster makes long, jagged front lines inexpensive to
// test against every label. The high bits are reserved for other captions.
function occupancy(w: number, h: number) {
  const step = 5,
    width = Math.ceil(w / step),
    cells = new Uint8Array(width * Math.ceil(h / step))
  const cell = ({ x, y }: Point) => Math.floor(x / step) + Math.floor(y / step) * width
  const mark = (p: Point, radius: number, value: number) => {
    const r = Math.ceil(radius / step)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const i = cell(p) + dy * width + dx
        cells[i] |= value
      }
  }
  const box = (p: Point, rx: number, ry: number, reserve = false) => {
    if (p.x - rx < 9 || p.x + rx > w - 9 || p.y - ry < 9 || p.y + ry > h - 9) return Infinity
    let penalty = 0
    for (let y = p.y - ry; y <= p.y + ry; y += step)
      for (let x = p.x - rx; x <= p.x + rx; x += step) {
        const i = cell({ x, y })
        if (reserve) cells[i] = 8
        else if (cells[i] >= 4) return Infinity
        else penalty += cells[i] * 4
      }
    return penalty
  }
  const callout = (p: Point) => {
    let best = Infinity,
      result: Point | undefined
    for (let radius = 45; radius <= Math.hypot(w, h) && radius < best; radius += 15) {
      const n = Math.ceil(radius / 4)
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n - Math.PI / 2
        const q = {
          x: p.x + radius * Math.cos(a),
          y: p.y + radius * Math.sin(a),
        }
        let score = radius + box(q, 49, 26)
        if (score >= best) continue
        for (const point of along(p, q, step)) {
          if (distance(p, point) < 12) continue
          const value = cells[cell(point)]
          score += value >= 8 ? 200 : value >= 4 ? 22 : value
        }
        if (score < best) {
          best = score
          result = q
        }
      }
    }
    if (result) {
      for (const point of along(p, result, step)) mark(point, 1, 4)
      box(result, 49, 26, true)
    }
    return result
  }
  return { mark, box, callout }
}

export function mapArt(
  c: CanvasRenderingContext2D,
  repo: Replay,
  map: Projection,
  steps: Position[],
  events: Incident[],
  arrows: Shift[],
  firstEvent = 0,
) {
  const { w, h } = map,
    colors = colorsFor(steps),
    grid = occupancy(w, h)
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  c.clip()
  c.lineJoin = c.lineCap = 'round'
  const lines = contours(map, steps)
  for (const { path, segments } of lines) {
    c.strokeStyle = '#fffdf5ed'
    c.lineWidth = 8.5
    c.stroke(path)
    for (const { a, b } of segments) for (const p of along(a, b, 5)) grid.mark(p, 4, 1)
  }
  for (const { path, indices } of lines) {
    c.save()
    c.lineWidth = 4.8
    for (const [n, i] of indices.entries()) {
      // An unbroken base stroke prevents gaps at changes of dash colour.
      if (n) {
        c.setLineDash([14, 14 * (indices.length - 1)])
        c.lineDashOffset = -14 * n
      }
      c.strokeStyle = colors[i]
      c.stroke(path)
    }
    c.restore()
  }
  const dates = steps.map((_, i) => lines.filter((l) => l.indices.includes(i)))
  for (const shift of arrows) {
    const { index } = shift
    const a = nearest(
      shift.a,
      dates[index - 1].flatMap((l) => l.segments),
    )
    const b = nearest(
      shift.b,
      dates[index].flatMap((l) => l.segments),
    )
    if (distance(a, b) < 35) continue
    arrow(c, { a, b, index }, colors)
    for (const p of along(a, b, 4)) grid.mark(p, 9, 2)
  }
  const pins = events.flatMap((event, index) => {
    if (!repo.prov[event.sample.province]) return []
    const p = map.province(event.sample.province)
    grid.mark(p, 8, 4)
    return [{ p, event, index: firstEvent + index }]
  })
  const labels = pins.map((pin) => ({ ...pin, q: grid.callout(pin.p) }))
  for (const { p, q } of labels)
    if (q) {
      stroke(c, p, q, light, 5)
      stroke(c, p, q, marker, 1.9)
    }
  for (const { p, event } of pins) {
    c.beginPath()
    if (event.type === 'ring') c.arc(p.x, p.y, 8, 0, 2 * Math.PI)
    else if (event.type === 'loss') {
      c.moveTo(p.x - 7, p.y - 7)
      c.lineTo(p.x + 7, p.y + 7)
      c.moveTo(p.x - 7, p.y + 7)
      c.lineTo(p.x + 7, p.y - 7)
    } else if (event.type === 'overrun') {
      c.moveTo(p.x, p.y - 9)
      c.lineTo(p.x + 8, p.y + 6)
      c.lineTo(p.x - 8, p.y + 6)
      c.closePath()
    } else if (event.type === 'land') c.rect(p.x - 6.5, p.y - 6.5, 13, 13)
    else {
      c.moveTo(p.x, p.y - 9)
      c.lineTo(p.x + 9, p.y)
      c.lineTo(p.x, p.y + 9)
      c.lineTo(p.x - 9, p.y)
      c.closePath()
    }
    c.strokeStyle = light
    c.lineWidth = 6
    c.stroke()
    c.strokeStyle = marker
    c.fillStyle = event.type === 'ring' ? light : marker
    c.fill()
    c.lineWidth = 3.5
    c.stroke()
  }
  for (const { q, event, index } of labels) if (q) badge(c, event, index, q.x, q.y)
  // Place names are selected last, so that losing a label never costs a pin.
  const placed: Point[] = []
  for (const id of repo.cities) {
    const p = map.province(id)
    if (
      p.x < 24 ||
      p.y < 24 ||
      p.x > w - 24 ||
      p.y > h - 24 ||
      placed.some((q) => distance(q, p) < 154) ||
      grid.box(p, 10, 10)
    )
      continue
    const name = repo.city(id)
    c.font = `670 ${placed.length < 5 ? 24 : 21}px ${sans}`
    const rx = Math.min(125, c.measureText(name).width / 2) + 6
    const q = [
      { x: p.x + rx + 6, y: p.y },
      { x: p.x - rx - 6, y: p.y },
      { x: p.x, y: p.y - 24 },
      { x: p.x, y: p.y + 24 },
    ].find((x) => !grid.box(x, rx, 16))
    if (!q) continue
    grid.mark(p, 9, 8)
    grid.box(q, rx, 16, true)
    placed.push(p)
    c.fillStyle = '#243e4a'
    c.strokeStyle = '#faf9eef2'
    c.lineWidth = 5
    c.beginPath()
    c.arc(p.x, p.y, 4.5, 0, 2 * Math.PI)
    c.stroke()
    c.fill()
    c.textBaseline = 'middle'
    c.textAlign = 'center'
    c.strokeText(name, q.x, q.y + 1, 250)
    c.fillText(name, q.x, q.y + 1, 250)
    if (placed.length >= Math.round((w * h) / 74000)) break
  }
  c.restore()
  c.strokeStyle = hair
  c.lineWidth = 2
  c.strokeRect(0, 0, w, h)
  return dates.map((group) => {
    const path = new Path2D()
    for (const piece of group) path.addPath(piece.path)
    return path
  })
}

// The controller texture and the contact path come from the same save.
export function miniature(
  c: CanvasRenderingContext2D,
  ground: HTMLCanvasElement,
  map: Projection,
  path: Path2D,
  color: string,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const scale = Math.min(w / map.w, h / map.h)
  c.save()
  c.translate(x + w / 2, y + h / 2)
  c.scale(scale, scale)
  c.translate(-map.w / 2, -map.h / 2)
  c.beginPath()
  c.rect(0, 0, map.w, map.h)
  c.clip()
  c.drawImage(ground, 0, 0, map.w, map.h)
  c.fillStyle = '#faf9ef33'
  c.fillRect(0, 0, map.w, map.h)
  c.lineJoin = c.lineCap = 'round'
  c.strokeStyle = hair
  c.lineWidth = 2 / scale
  c.strokeRect(0, 0, map.w, map.h)
  c.lineWidth = 9 / scale
  c.strokeStyle = '#0c273964'
  c.stroke(path)
  c.lineWidth = 6.6 / scale
  c.strokeStyle = light
  c.stroke(path)
  c.lineWidth = 3.6 / scale
  c.strokeStyle = color
  c.stroke(path)
  c.restore()
}
