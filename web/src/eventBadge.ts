import { msg } from './i18n'
import { fmt, type Occurrence } from './data'
import { overrunTotals, type Stage } from './episodes'
import { type Box, type Point, type Pulse, type Placement, placeEvent } from './eventPulse'
import { signs, type Sign } from './symbols'

type Cell = string | { icon: Sign } | { flags: string[] }
type Row = Cell[]
export type Badge = { icon: Sign; title: string; rows: Row[]; small: Row }
type Flag = (tag: string) => HTMLImageElement | undefined

// Keep every number next to its side. Missing force counts and unassigned
// sinkings are different observations from a reported zero.
export function episodeBadge(e: Occurrence, v: Stage, date = '', sides?: string[]): Badge {
  const ep = e.episode!
  const dated = (text: string) => (date ? `${text} · ${date}` : text)
  const rows: Row[] = sides?.length ? [[sides.join(' / ')]] : []
  const a = { flags: v.parties[0] }
  if (e.raid) {
    const small: Row = [a, v.detail]
    if (v.parties[1]) small.push({ flags: v.parties[1] })
    return { icon: v.sign, title: dated(v.title), rows: [...rows, small], small }
  }
  if ('losses' in v) {
    const b = { flags: v.parties[1] }
    const count = (n: number) => (n ? fmt(n) : '—')
    const [l, r, other] = v.losses
    const forces: Row = v.ships ? [a, count(v.ships[0]), { icon: 'ship' }, count(v.ships[1]), b] : []
    const lost: Row = [a, fmt(l), { icon: 'sunk' }, fmt(r), b]
    // Keep the strength and sinking rows in exactly the same order when
    // the result appears. Log-only encounters have no known force counts.
    let title = dated(msg.eventBadgeShipsSunk)
    if (v.ships) {
      title = v.finished ? '' : v.title
      rows.push(forces)
      if (l || r || other) rows.push([{ icon: 'sunk' }, dated(msg.sunkScore(l, r))])
      else if (v.finished) rows.push([dated(msg.noShipsSunk)])
    } else rows.push(lost)
    if (other) rows.push([{ icon: 'unknown' }, msg.unknownSideCount(other)])
    return {
      icon: 'anchor',
      title,
      rows,
      small: v.finished || !v.ships ? lost : forces,
    }
  }
  const title = dated(v.title)
  if (ep.type === 'overrun' || ep.type === 'loss') {
    const { direct, area } = overrunTotals(ep)
    const small: Row = [a, { icon: 'lost' }, direct]
    rows.push(small)
    if (area) rows.push([area])
    return {
      icon: ep.type === 'loss' ? 'lost' : 'overrun',
      title,
      rows,
      small,
    }
  }
  if (!v.finished) {
    const [units, men] = v.values
    const row: Row = [a, msg.divisionCount(units.value), { icon: 'soldier' }, men.value]
    rows.push(row)
    return {
      icon: v.sign === 'ring' ? 'division' : 'isolated',
      title,
      rows,
      small: [a, msg.divisionCount(units.value)],
    }
  }
  const small: Row = [a]
  const mixed = ep.type === 'pocket' && ep.reason === 'escaped' && ep.lost > 0 && ep.out > 0
  const words: Partial<Record<Sign, string>> = {
    lost: msg.losses,
    unknown: msg.eventBadgeUnknown,
    escaped: ep.reason === 'joined' ? msg.eventBadgeTransferred : msg.episodeHistoryEscaped,
  }
  const start = rows.length
  for (const { sign, value } of v.values) {
    small.push({ icon: sign }, value)
    if (mixed && sign === 'escaped') continue
    rows.push([rows.length === start ? a : { icon: sign }, msg.divisionOutcome(words[sign] ?? '', value)])
  }
  const icons: Record<string, Sign> = { destroyed: 'lost', uncertain: 'unknown', joined: 'division' }
  return {
    icon: icons[ep.reason] ?? 'escaped',
    title: mixed ? dated(msg.escapedDivisions(fmt(ep.out), fmt(ep.roster.length))) : title,
    rows,
    small,
  }
}

export function cityBadge(name: string, tag: string, country: string): Badge {
  const flag = { flags: [tag] }
  return {
    icon: 'flag',
    title: '',
    rows: [[name, '→', flag, country]],
    small: [name, '→', flag],
  }
}

const ink = '#fffef8',
  outline = '#201d1b94'
const family = '"Roboto Condensed Variable", sans-serif'
const paths = new Map<Sign, Path2D>()
function symbol(c: CanvasRenderingContext2D, sign: Sign, x: number, y: number, w: number) {
  let path = paths.get(sign)
  if (!path) paths.set(sign, (path = new Path2D(signs[sign])))
  c.save()
  c.translate(x - w / 2, y - (w * 10) / 24)
  // Keep the same stroke and shadow as the neighbouring glyphs at any icon size.
  const unit = w / 24
  c.scale(unit, unit)
  c.lineWidth /= unit
  c.stroke(path)
  c.fillStyle = sign === 'lost' || sign === 'sunk' ? '#ffb7a3' : sign === 'escaped' ? '#adffdf' : ink
  c.fill(path, 'evenodd')
  c.restore()
}

// Canvas centres the font box. Align the visible digits with the flags and silhouettes.
function baselineOffset(c: CanvasRenderingContext2D) {
  const digit = c.measureText('0')
  return (digit.actualBoundingBoxAscent - digit.actualBoundingBoxDescent) / 2
}

function letters(c: CanvasRenderingContext2D, text: string, x: number, y: number, w: number) {
  c.strokeText(text, x, y, w)
  c.fillStyle = ink
  c.fillText(text, x, y, w)
}

function drawFlag(c: CanvasRenderingContext2D, flag: Flag, tag: string, x: number, y: number, scale: number) {
  const im = flag(tag)
  if (!im) {
    c.save()
    c.font = `700 ${14 * scale}px ${family}`
    letters(c, tag, x, y + baselineOffset(c), 29 * scale)
    c.restore()
    return
  }
  // Round to device pixels only at the final step. Images have a hairline
  // on both light sea and dark land, independent of map zoom.
  const ratio = c.getTransform().a
  const w = Math.round(30 * scale * ratio),
    h = Math.round(19 * scale * ratio)
  x = Math.round(x * ratio - w / 2)
  y = Math.round(y * ratio - h / 2)
  c.save()
  c.resetTransform()
  c.fillStyle = outline
  c.fillRect(x - 1, y - 1, w + 2, h + 2)
  c.shadowColor = 'transparent'
  c.imageSmoothingQuality = 'high'
  c.drawImage(im, x, y, w, h)
  c.lineWidth = 1
  c.strokeStyle = '#fffdee66'
  c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
  c.restore()
}

function measure(c: CanvasRenderingContext2D, row: Row, scale: number) {
  let width = 0
  const cells = row
    .flatMap((cell) => {
      if (typeof cell === 'string' || 'icon' in cell) return [cell]
      const flags: Cell[] = cell.flags.slice(0, 3).map((tag) => ({ flags: [tag] }))
      // Keep the extra countries distinct from the adjacent troop or ship count.
      if (cell.flags.length > 3) flags.push(`(+${cell.flags.length - 3})`)
      return flags
    })
    .map((cell, i, list) => {
      const prev = list[i - 1]
      const flag = typeof cell !== 'string' && 'flags' in cell
      if (i) width += (flag && typeof prev !== 'string' && 'flags' in prev ? 3 : 7) * scale
      const w = typeof cell === 'string' ? c.measureText(cell).width : (flag ? 30 : 20) * scale
      width += w
      return { cell, x: width - w / 2, w }
    })
  return { cells, width }
}

export function layoutBadge(
  c: CanvasRenderingContext2D,
  p: Point,
  badge: Badge,
  pulse: Pulse,
  scale: number,
  width: number,
  fits: (b: Box) => boolean,
  time: number,
  last?: Placement,
  offset?: [number, number],
) {
  const font = `590 ${20 * scale}px ${family}`
  const saved = c.font
  c.font = font
  const line = 25 * scale
  for (const small of [false, true]) {
    const title = !small && badge.title && pulse.expand ? badge.title : ''
    const rows = (small ? [badge.small] : badge.rows).map((row) => measure(c, row, scale))
    const heading = title ? line * pulse.expand : 0
    const w = Math.max(c.measureText(title).width, ...rows.map((r) => r.width)) + 8 * scale
    const h = rows.length * line + heading
    if (w > width - 12) continue
    const place = placeEvent(p, { w, h }, scale, width, fits, time, last, offset)
    if (place) {
      c.font = saved
      return { ...place, font, rows, line, title, heading, small }
    }
  }
  c.font = saved
}

export function drawBadge(
  c: CanvasRenderingContext2D,
  p: Point,
  icon: Sign,
  pulse: Pulse,
  scale: number,
  flag: Flag,
  label: ReturnType<typeof layoutBadge>,
) {
  c.save()
  const pixel = scale * c.getTransform().a
  c.shadowColor = 'rgba(22, 19, 17, 0.85)'
  c.shadowOffsetX = pixel
  c.shadowOffsetY = 1.4 * pixel
  c.shadowBlur = 2.4 * pixel
  c.lineJoin = 'round'
  c.lineWidth = 1.3 * scale
  c.strokeStyle = outline
  if (pulse.ring) {
    c.globalAlpha = pulse.ring
    const r = pulse.radius * scale
    c.save()
    c.strokeStyle = ink
    c.lineCap = 'butt'
    c.lineWidth = r * 0.115
    c.beginPath()
    for (let i = 0; i < 18; i++) {
      const a = ((i + 0.5) * Math.PI) / 9,
        x = r * Math.cos(a),
        y = r * Math.sin(a)
      c.moveTo(p.x + x * 0.65, p.y + y * 0.65)
      c.lineTo(p.x + x, p.y + y)
    }
    c.stroke()
    c.restore()
    symbol(c, icon, p.x, p.y, (icon === 'division' ? 15 : 16) * scale)
  }
  if (label) {
    const { box, title, rows, line, heading, font } = label
    c.font = font
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    const offset = baselineOffset(c)
    const top = box.y - box.h / 2 + line / 2
    if (title) {
      c.globalAlpha = pulse.text
      letters(c, title, box.x, top + offset + pulse.lift * scale, box.w)
    }
    c.globalAlpha = pulse.body
    for (const [i, row] of rows.entries()) {
      const y = top + heading + i * line
      for (const { cell, x, w } of row.cells) {
        const cx = box.x - row.width / 2 + x
        if (typeof cell === 'string') letters(c, cell, cx, y + offset, w + 1)
        else if ('icon' in cell) symbol(c, cell.icon, cx, y, w)
        else drawFlag(c, flag, cell.flags[0], cx, y, scale)
      }
    }
  }
  c.restore()
}
