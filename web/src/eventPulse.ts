import { clamp } from './data'

// The player uses game hours even when scrubbing. The studio supplies seconds
// on the shot clock, which can have its own pauses and speed ramps.
export const eventHours = 48
export const eventHold = 84 / eventHours
const ease = (x: number) => {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}

// The site and the observation are visible even on the first paused frame.
// Only the heading folds away. A result gets its own entrance, not a second
// burst. Don't flash a heading for a fraction of a second before the result.
export function eventPulse(age: number, remaining: number, closing: number, opening = 72 / eventHours) {
  const active = closing < 0
  const enter = ease((active ? age : closing) / 0.25)
  const headline = !active || age - closing >= 0.4
  const left = active ? opening - age : Infinity
  // Fade the words before settling the numbers into the freed space.
  const expand = headline ? ease(left / 0.18) : 0
  const fade = ease(remaining / 0.5)
  return {
    radius: 15 + 19 * (1 - ease(age / 0.14)),
    ring: (0.72 + 0.28 * ease(age / 0.05)) * fade,
    body: (0.72 + 0.28 * ease(age / 0.2)) * fade,
    text: (0.58 + 0.42 * enter) * (headline ? ease((left - 0.16) / 0.21) : 0) * fade,
    lift: (1 - enter) * 3,
    expand,
  }
}
export type Pulse = ReturnType<typeof eventPulse>
export type Point = { x: number; y: number }
export type Size = { w: number; h: number }
export type Box = Point & Size
export type Placement = Box & { time: number }

// All boxes are centre-based. When the heading folds or the figures change,
// keep the near edge anchored relative to the battle, even on a moving map.
export function placeEvent(
  p: Point,
  { w, h }: Size,
  scale: number,
  width: number,
  fits: (box: Box) => boolean,
  time: number,
  last?: Placement,
  offset?: [number, number],
) {
  const dx = w / 2 + 25 * scale,
    dy = h / 2 + 23 * scale,
    positions = [
      [-dx, 0],
      [dx, 0],
      [0, -dy],
      [0, dy],
      [-dx, -dy],
      [dx, -dy],
      [-dx, dy],
      [dx, dy],
      [0, -dy - h],
      [0, dy + h],
    ]
  if (offset) positions.unshift([offset[0] + w / 2, offset[1] + h / 2])
  if (last && Math.abs(last.time - time) < 0.3) {
    const u = last.x + (Math.abs(last.x) > last.w / 2 ? (Math.sign(last.x) * (w - last.w)) / 2 : 0)
    const v = last.y + (Math.abs(last.y) > last.h / 2 ? (Math.sign(last.y) * (h - last.h)) / 2 : 0)
    const nearby = [[u, v]]
    for (const d of [3, 6, 10, 15, 20]) nearby.push([u, v - d], [u, v + d], [u - d, v], [u + d, v])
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
    if (fits(box))
      return {
        box,
        placement: { ...box, x: box.x - p.x, y: box.y - p.y, time },
      }
  }
}
