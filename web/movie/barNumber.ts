import { fmt } from '../src/data'
import { msg } from '../src/i18n'
import type { PageArt } from './pageArt'
import { sans } from './sidebar'

// Quantities, balance signs and totals have already been rounded for display.
// Match only grouped integers, leaving signs, arrows and missing values intact.
export function fitBarNumber(text: string, max: number, measure: (s: string) => number) {
  let width = measure(text)
  if (width <= max) return { text, scale: 1 }
  const full = text
  for (const precision of [2, 1, 0]) {
    const candidate = full.replace(/\d{1,3}(?:[\u202f,]\d{3})+/g, (raw) => {
      const n = Number(raw.replace(/[\u202f,]/g, ''))
      if (n >= 999500) return msg.shortMillions(fmt(n / 1e6, precision))
      return msg.shortThousands(fmt(n / 1e3, Math.min(precision, 1)))
    })
    const w = measure(candidate)
    if (w < width) {
      text = candidate
      width = w
    }
    if (width <= max) break
  }
  // Even the shortest signed value may exceed a very narrow stack.
  return { text, scale: Math.min(1, max / width) }
}

export function barLabel(
  a: PageArt,
  text: string,
  x: number,
  y: number,
  size: number,
  weight: number,
  align: CanvasTextAlign,
  color: string,
  max: number,
) {
  const c = a.c
  c.font = `${weight} ${size}px ${sans}`
  c.letterSpacing = '0px'
  const fitted = fitBarNumber(text, max, (s) => c.measureText(s).width)
  a.label(fitted.text, x, y, size * fitted.scale, weight, align, color)
}
