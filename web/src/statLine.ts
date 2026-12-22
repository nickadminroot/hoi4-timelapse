import type { Stat } from './frontStats'
import type { Overlay } from './overlay'

// Use the same measurements for collision tests, hit targets and ink.
export function statLine(
  view: Overlay,
  cells: Stat[],
  size: number,
  {
    compact = true,
    paper = false,
    main = false,
    approx = false,
    plain = false,
  }: { compact?: boolean; paper?: boolean; main?: boolean; approx?: boolean; plain?: boolean } = {},
) {
  const c = view.ctx
  const type = plain
    ? `620 ${size}px "Roboto Condensed Variable", sans-serif`
    : main && paper
      ? `740 ${size}px "Manrope Variable", sans-serif`
      : `${main ? 680 : 630} ${size}px "Roboto Condensed Variable", sans-serif`
  const icon = plain ? 0 : Math.round(size * (main ? 0.84 : 1.08)),
    gap = plain ? 0 : main ? 6 : 5,
    spacing = Math.round(size * 0.95)
  const qualifier = `750 ${Math.max(10, Math.round(size * 0.66))}px "Roboto Condensed Variable", sans-serif`
  let width = 0
  const items = cells.map(({ sign, qualifier: hint, short, exact }, i) => {
    const value = (approx ? '≈ ' : '') + (compact ? short : exact)
    const text = paper && main ? value.replace(/[\u202f\u00a0 ](?=\d{3}(?:\D|$))/g, '.') : value
    if (i) width += spacing
    const x = width + icon / 2
    width += icon
    const q = width + 1
    if (hint) {
      c.font = qualifier
      width += c.measureText(hint).width + 1
    }
    const tx = width + gap
    c.font = type
    width = tx + c.measureText(text).width
    return { x, q, hint, tx, sign, text }
  })
  return { items, width, size, icon, type, qualifier, paper, main }
}
export type StatLine = ReturnType<typeof statLine>
export function drawLine(view: Overlay, line: StatLine, center: number, y: number, ink: string) {
  const { width, items, type, icon, qualifier, paper, main, size } = line
  const left = center - width / 2,
    c = view.ctx
  const halo = !icon ? 0 : paper ? Math.max(2, size * 0.095) : 0,
    outline = main ? '#38251970' : '#33261ee3'
  for (const item of items) {
    if (paper) c.shadowColor = '#211c16c2'
    if (icon) view.icon(item.sign, left + item.x, y, icon, ink, halo, outline)
    if (item.hint)
      view.text(item.hint, left + item.q, y - size * 0.1, qualifier, ink, 'left', halo, 0, outline)
    view.text(
      item.text,
      left + item.tx,
      y + 0.5,
      type,
      paper ? '#fff' : main ? '#f5fbff' : '#e0ebf4',
      'left',
      halo,
      0,
      outline,
    )
  }
}
