import type { Side } from './finaleData'
import { tr } from './pageArt'
import type { AnnualMetric } from './scene'

export function annualGuide(metric: AnnualMetric) {
  if (metric === 'casualties') return tr('Потери по странам, чел.', 'Casualties by country, people')
  if (metric === 'production') return tr('Итоги в IC · по видам в шт.', 'Totals in IC · types in units')
  return metric === 'navalProduction'
    ? tr('Числа в шт. · высота в морском IC', 'Counts in units · height in naval IC')
    : tr('Числа в шт. · высота в IC', 'Counts in units · height in IC')
}

// Leave the whole width for the number, even for a signed six-digit balance.
export const bandHeight = 46
export function bandLabel(y: number, height: number) {
  const size = Math.min(44, height - 18)
  return { size, iconY: y - 11, textY: y + size * 0.31 }
}

// Reserve the full, settled area of each bar and its total before placing
// any callouts. The layout is independent of the order that bars animate in.
export type LabelBox = {
  left: number
  right: number
  top: number
  bottom: number
}
export type Component = {
  edge: number
  direction?: 1 | -1
  center: number
  side: Side
  text: string
  size: number
  icon?: string
  lost?: boolean
}
export function callout(label: Component, width: number, blocked: LabelBox[], left: number, right: number) {
  const { center, edge, side } = label
  const direction = label.direction ?? (side === 'F:A' ? -1 : 1)
  const h = label.icon ? 24 : 13
  const x = edge + direction * (14 + width / 2)
  const box = {
    left: Math.min(edge + direction * 2, x - width / 2 - 4),
    right: Math.max(edge + direction * 2, x + width / 2 + 4),
    top: center - h,
    bottom: center + h,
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
