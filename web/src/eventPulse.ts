import { clamp } from './data'

// In the player one second of the effect is two game days at normal speed.
// The film passes seconds from the shot's own clock, including any speed ramps.
export const eventHours = 48
export const eventHold = 2.25
const ease = (x: number) => {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}

// A brief encounter gets one readable result instead of flashing the opening
// count for a frame. On long battles the little ring stays between captions.
export function eventPulse(age: number, remaining: number, closing: number, opening = eventHold) {
  const intro = closing < 0
  const left = Math.min(remaining, intro ? Math.min(opening - age, -closing) : Infinity)
  const show = !intro || age - closing >= 1
  const enter = Math.min(age - 0.39, intro ? Infinity : closing)
  return {
    radius: 15 + 19 * (1 - ease(age / 0.14)),
    ring: (0.72 + 0.28 * ease(age / 0.05)) * ease(remaining / 0.28),
    text: show ? ease(enter / 0.31) * ease(left / 0.29) : 0,
    reserve: show && left > 0,
  }
}

type Point = { x: number; y: number }
// Relative to the battle site. Keep the chosen side as the map moves or a
// neighbouring caption expires. Recompute on a seek or a change of caption.
export type Placement = { x: number; y: number; time: number; text: string }
type Box = Point & { w: number; h: number }
const font = (scale: number) => `590 ${20 * scale}px "Roboto Condensed Variable", sans-serif`

// Center coordinates throughout. Reserve the final footprint even before the
// fade-in, so the map underneath doesn't rearrange when the letters appear.
export function placeEvent(
  ctx: CanvasRenderingContext2D,
  p: Point,
  lines: string[],
  scale: number,
  width: number,
  fits: (box: Box) => boolean,
  time: number,
  last?: Placement,
  offset?: [number, number],
) {
  const previousFont = ctx.font
  ctx.font = font(scale)
  const w = Math.min(
      Math.max(...lines.map((s) => ctx.measureText(s).width)) + 8 * scale,
      432 * scale,
      width - 12,
    ),
    h = 24 * lines.length * scale,
    dx = w / 2 + 29 * scale,
    dy = h / 2 + 26 * scale,
    positions = [
      [-dx, -3 * scale],
      [dx, -3 * scale],
      [0, -dy],
      [0, dy],
      [-dx, -dy],
      [dx, -dy],
      [-dx, dy],
      [dx, dy],
      [0, -dy - h],
      [0, dy + h],
    ]
  ctx.font = previousFont
  if (offset) positions.unshift([offset[0] + w / 2, offset[1] + h / 2])
  const text = lines.join('\n')
  if (last?.text === text && Math.abs(last.time - time) < 0.3) {
    // Prefer a small local adjustment to flipping across the map when a
    // moving front figure brushes the edge of an established caption.
    const nearby = [[last.x, last.y]]
    for (const d of [3, 6, 10, 15, 20])
      nearby.push([last.x, last.y - d], [last.x, last.y + d], [last.x - d, last.y], [last.x + d, last.y])
    positions.unshift(
      ...nearby.filter(([x, y]) => (Math.abs(x) <= dx + 20 && Math.abs(y) <= dy + h + 20) || !!offset),
    )
  }
  for (const [u, v] of positions) {
    const box = {
      x: clamp(p.x + u, w / 2 + 6, width - w / 2 - 6),
      y: p.y + v,
      w,
      h,
    }
    if (fits(box)) return { box, placement: { x: box.x - p.x, y: box.y - p.y, time, text } }
  }
}

export function drawEvent(
  ctx: CanvasRenderingContext2D,
  p: Point,
  lines: string[],
  scale: number,
  pulse: ReturnType<typeof eventPulse>,
  box?: Box,
) {
  ctx.save()
  // Canvas shadows, unlike the stroke and font, ignore the DPR transform.
  const pixel = scale * ctx.getTransform().a
  ctx.shadowColor = 'rgba(22, 19, 17, 0.85)'
  ctx.shadowOffsetX = pixel
  ctx.shadowOffsetY = 1.4 * pixel
  ctx.shadowBlur = 2.4 * pixel
  ctx.globalAlpha = pulse.ring
  const r = pulse.radius * scale
  ctx.strokeStyle = '#fffef5'
  ctx.lineCap = 'butt'
  ctx.lineWidth = r * 0.115
  ctx.beginPath()
  for (let i = 0; i < 18; i++) {
    const a = ((i + 0.5) * Math.PI) / 9,
      x = r * Math.cos(a),
      y = r * Math.sin(a)
    ctx.moveTo(p.x + x * 0.65, p.y + y * 0.65)
    ctx.lineTo(p.x + x, p.y + y)
  }
  ctx.stroke()
  if (box && pulse.text > 0) {
    ctx.globalAlpha = pulse.text
    ctx.font = font(scale)
    ctx.fillStyle = '#fffef8'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const [i, line] of lines.entries()) {
      const y = box.y + (i - (lines.length - 1) / 2) * 24 * scale
      ctx.fillText(line, box.x, y, box.w - 8 * scale)
    }
  }
  ctx.restore()
}
