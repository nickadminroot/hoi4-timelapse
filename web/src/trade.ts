import { type Dict } from './data'

export type Curve = (number | null)[]
type Inputs = { used: Curve; missing: Curve }
type Exchange = { sold: Curve; bought: Curve }
export type TradeHistory = {
  first: number
  hours: number[]
  labels: Dict<{ ru: string; en: string }>
  sides: Dict<{
    lines: Dict<Inputs>
    trade: Dict<Exchange>
    factories?: Exchange
  }>
}

// Use the same resource order above and below, followed by trade-only inputs.
const order = ['aluminium', 'aluminum', 'rubber', 'steel', 'tungsten', 'chromium', 'oil', 'coal']
export function resourceOrder(keys: string[]) {
  return [...order.filter((key) => keys.includes(key)), ...keys.filter((key) => !order.includes(key)).sort()]
}
export function balance({ sold, bought }: Exchange): Curve {
  return sold.map((value, i) => (value == null || bought[i] == null ? null : value - bought[i]))
}

// Colors are keyed by material so a trade-only resource cannot shift the legend.
const colors: Dict<[string, string]> = {
  aluminium: ['#126abd', '#77b9ff'],
  aluminum: ['#126abd', '#77b9ff'],
  rubber: ['#df660b', '#ffac62'],
  steel: ['#058166', '#61d7b4'],
  tungsten: ['#8551bb', '#c5a1ff'],
  chromium: ['#c93761', '#ff869e'],
  oil: ['#475465', '#b5cadd'],
  coal: ['#aa8900', '#e3cf65'],
}
export function resourceColor(key: string, index: number, dark = false) {
  return colors[key]?.[Number(dark)] ?? `hsl(${(index * 137.51) % 360} 66% ${dark ? 70 : 40}%)`
}

// Apply the volume threshold per material, after combining member queues and
// before choosing the highest unmet share. It only affects the background.
export const minimumMissing = 50
export function shortageColor(fraction: number) {
  const t = Math.min(1, Math.max(0, (fraction - 0.1) / 0.2))
  return `rgb(255,${Math.round(226 - 141 * t)},${Math.round(80 + 4 * t)})`
}
export function worstShortage(lines: Inputs[], i: number) {
  let worst = 0
  for (const { used, missing } of lines) {
    const u = used[i],
      m = missing[i]
    if (u != null && m != null && m >= minimumMissing) worst = Math.max(worst, m / (u + m))
  }
  return worst
}
export function shortageBands(lines: Inputs[]) {
  const bands: { from: number; to: number; color: string }[] = []
  for (let i = 0; i < (lines[0]?.used.length ?? 0) - 1; i++) {
    const worst = worstShortage(lines, i)
    if (worst < 0.1) continue
    const color = shortageColor(worst),
      last = bands.at(-1)
    if (last?.to === i && last.color === color) last.to = i + 1
    else bands.push({ from: i, to: i + 1, color })
  }
  return bands
}

// Sum the two sides separately. A simultaneous import and export must remain
// visible even if they cancel out, and a gap must interrupt the whole stack.
export function stack(rows: { color: string; trade?: Exchange }[], leg: 'sold' | 'bought') {
  const series = rows.flatMap((r) => (r.trade ? [{ color: r.color, values: r.trade[leg] }] : []))
  const totals: Curve = Array(series[0]?.values.length ?? 0).fill(0)
  const bands = series.map(({ color, values }) => {
    values.forEach((v, i) => {
      const prev = totals[i]
      totals[i] = prev == null || v == null ? null : prev + (leg === 'sold' ? v : -v)
    })
    return { color, values: totals.slice() }
  })
  for (const { values } of bands)
    for (let i = 0; i < totals.length; i++) if (totals[i] == null) values[i] = null
  return bands.reverse()
}
