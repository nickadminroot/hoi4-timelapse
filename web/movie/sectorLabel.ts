import { fmt } from '../src/data'
import { sans } from './sidebar'

export const percent = (fraction: number) =>
  (fraction > 0 && fraction < 0.001 ? `<${fmt(0.1, 1)}` : fmt(fraction * 100, 1)) + '%'
export const contrast = (color: string, threshold = 140) =>
  [1, 3, 5].reduce((v, i, j) => v + parseInt(color.slice(i, i + 2), 16) * [0.26, 0.64, 0.1][j], 0) > threshold
    ? '#12242e'
    : '#fffef9'

// Keep upright lettering entirely inside a moving annular sector. Test the
// nearest point on the box as well as the corners (the hole is convex).
export function sectorLayout(
  from: number,
  to: number,
  inner: number,
  outer: number,
  mark: boolean,
  number: boolean,
) {
  const angle = (from + to) / 2,
    half = (to - from) / 2,
    r = (inner + outer) / 2 - 1
  const x = r * Math.cos(angle),
    y = r * Math.sin(angle)
  const fits = (width: number, height: number) => {
    const w = width / 2,
      h = height / 2
    if (
      Math.hypot(Math.max(0, Math.abs(x) - w), Math.max(0, Math.abs(y) - h)) < inner + 2 ||
      Math.hypot(Math.abs(x) + w, Math.abs(y) + h) > outer - 2
    )
      return false
    if (half >= Math.PI / 2) return true
    for (const a of [angle - half, angle + half]) {
      if (r * Math.sin(half) < w * Math.abs(Math.sin(a)) + h * Math.abs(Math.cos(a)) + 3) return false
    }
    return true
  }
  // Percentages take priority. Use a fixed box so that the design doesn't
  // jump when a digit is added, or drop the flag when the value increases.
  if (half >= 0.22 && number && fits(74, mark ? 71 : 48))
    return { x, y, flag: mark ? 36 : 0, pct: 22, value: 20, width: 74 }
  if (half >= 0.22 && number && fits(59, mark ? 58 : 40))
    return { x, y, flag: mark ? 28 : 0, pct: 19, value: 17, width: 59 }
  if (fits(58, mark ? 49 : 24)) return { x, y, flag: mark ? 34 : 0, pct: 21, value: 0, width: 58 }
  if (fits(48, mark ? 40 : 21)) return { x, y, flag: mark ? 27 : 0, pct: 18, value: 0, width: 48 }
  if (fits(44, 20)) return { x, y, flag: 0, pct: 17, value: 0, width: 44 }
  if (mark && fits(28, 20)) return { x, y, flag: 26, pct: 0, value: 0, width: 28 }
}

export function sectorLabel(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  inner: number,
  outer: number,
  from: number,
  to: number,
  color: string,
  amount: string | undefined,
  mark?: (x: number, y: number, w: number, fill: string) => void,
) {
  const layout = sectorLayout(from, to, inner, outer, !!mark, !!amount && amount !== '—')
  if (!layout) return
  const { flag, pct, value, width } = layout,
    x = cx + layout.x,
    y = cy + layout.y,
    fill = contrast(color)
  const top = y - (pct + value) / 2
  if (flag) mark!(x, top, flag, fill)
  if (!pct) return
  c.save()
  c.fillStyle = fill
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.letterSpacing = '0px'
  const ty = top + flag * 0.34 + pct / 2
  c.font = `780 ${pct}px ${sans}`
  c.fillText(percent((to - from) / (2 * Math.PI)), x, ty, width)
  if (value) {
    c.font = `620 ${value}px ${sans}`
    c.fillText(amount!, x, ty + (pct + value) / 2, width)
  }
  c.restore()
}
