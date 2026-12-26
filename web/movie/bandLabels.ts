import type { Side } from './finaleData'

// Reserve the full, settled area of each bar and its total before placing
// any callouts. The layout is independent of the order that bars animate in.
export type LabelBox = { left: number; right: number; top: number; bottom: number }
export type Component = {
  edge: number
  center: number
  side: Side
  text: string
  size: number
  icon?: string
}
export function callout(label: Component, width: number, blocked: LabelBox[], left: number, right: number) {
  const { center, edge, side } = label
  const direction = side === 'F:A' ? -1 : 1
  const x = edge + direction * (14 + width / 2)
  const box = {
    left: Math.min(edge + direction * 2, x - width / 2 - 4),
    right: Math.max(edge + direction * 2, x + width / 2 + 4),
    top: center - 13,
    bottom: center + 13,
  }
  if (
    box.left < left ||
    box.right > right ||
    blocked.some((r) => r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top)
  )
    return
  blocked.push(box)
  return { x, line: edge + direction * 10 }
}
