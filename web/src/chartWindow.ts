import { msg, decimal } from './i18n'
import { blend, clamp, fmt, locate, nearest } from './data'

export type ChartScale = { mode: 'relative' | 'absolute'; days: number }
export const defaultDays = 180
export function chartScale(value?: Partial<ChartScale> | null): ChartScale {
  const days = value?.days
  return {
    mode: value?.mode === 'absolute' ? 'absolute' : 'relative',
    days: days && Number.isSafeInteger(days) && days > 0 ? days : defaultDays,
  }
}

type Timeline = { clock: number[]; meta: { frames: { run: number }[] } }
type Line = { values: (number | null)[] }
export type ChartWindow = { a: number; b: number; first: number; last: number }

// Both ends are continuous game hours. first..last contains only actual saves
// in the window, and can be empty between two widely spaced saves.
export function chartWindow(clock: number[], rows: Line[], scale: ChartScale, now: number): ChartWindow {
  const b = clamp(now, 0, clock.at(-1)!)
  const last = locate(clock, b)
  let a = 0
  if (scale.mode === 'relative') {
    a = Math.max(0, b - 24 * scale.days)
    // Zoom into the available history of a newly formed front. In absolute
    // mode the empty space before its first observation belongs to the chart.
    let start = Infinity
    for (const row of rows) {
      const i = row.values.findIndex((v) => v != null)
      if (i >= 0 && i <= last) start = Math.min(start, clock[i])
      if (start <= a) break
    }
    if (start < Infinity) a = Math.max(a, start)
  }
  const left = locate(clock, a)
  return { a, b, first: left + Number(clock[left] < a), last }
}

export function chartIndex(clock: number[], range: ChartWindow, time: number) {
  const { first, last } = range
  return first > last ? undefined : clamp(nearest(clock, time), first, last)
}

export type ChartPoint = [time: number, value: number]

// Clip in data space, before fitting the vertical axis. Neither the previous
// peak nor the next save should set the zoom on a partially visible segment.
export function chartLines(
  { clock, meta }: Timeline,
  rows: Line[],
  scale: ChartScale,
  { a, b, first, last }: ChartWindow,
  current?: (number | null)[],
) {
  let min = Infinity,
    max = -Infinity
  const connected = (i: number) => i > 0 && i < clock.length && meta.frames[i - 1].run === meta.frames[i].run
  const marks: number[] = []
  for (let i = Math.max(first, 1); i <= last; i++) if (!connected(i)) marks.push(clock[i])
  const lines = rows.map(({ values }, j) => {
    const segments: ChartPoint[][] = []
    let line: ChartPoint[] | undefined
    function point(time: number, value: number | null) {
      if (value == null) {
        line = undefined
        return
      }
      if (!line) segments.push((line = []))
      line.push([time, value])
      min = Math.min(min, value)
      max = Math.max(max, value)
    }
    const at = (i: number, t: number) =>
      blend(values[i], values[i + 1], connected(i + 1) ? (t - clock[i]) / (clock[i + 1] - clock[i]) : 0)
    if (clock[first] > a && connected(first) && values[first] != null) point(a, at(first - 1, a))
    for (let i = first; i <= last; i++) {
      if (!connected(i)) line = undefined
      point(clock[i], values[i])
    }
    const end = current ? current[j] : at(last, b)
    if (b > clock[last]) point(b, end)
    return { segments, end }
  })
  const none = min === Infinity
  if (none) return { lines, marks, none, lo: 0, hi: 1 }
  // Nice tick spacing is independent of the domain. Snapping the domain to
  // multiples of a tick would make every curve jump at the same instant.
  const absolute = scale.mode === 'absolute'
  if (absolute) {
    min = Math.min(0, min)
    max = Math.max(0, max)
  }
  const span = max - min
  const pad = Math.max(span * 0.09, Math.max(Math.abs(max), Math.abs(min)) * 0.0001) || 1
  const lo = absolute && min === 0 ? 0 : min - pad
  const hi = absolute && max === 0 && min < 0 ? 0 : max + pad
  return { lines, marks, none, lo, hi }
}

// Keep the date under the pointer stable while scrubbing, including in the
// small blank margins. A single point at the start needs no made-up history.
export function chartAxis({ a, b }: ChartWindow, left: number, right: number) {
  const inset = (right - left) * 0.03
  const width = right - left - 2 * inset
  const x = (t: number) => left + inset + ((t - a) / Math.max(b - a, 1)) * width
  const time = (u: number) => clamp(a + ((u - left - inset) / width) * Math.max(b - a, 1), a, b)
  return { x, time }
}

function tickLabel(value: number, unit: number) {
  const size = Math.abs(value)
  const [divisor, suffix] =
    size >= 1e9
      ? [1e9, msg.billionSuffix]
      : size >= 1e6
        ? [1e6, msg.millionSuffix]
        : size >= 1e4
          ? [1e3, msg.thousandSuffix]
          : [1, '']
  const decimals = Math.max(0, -Math.floor(Math.log10(unit / divisor)))
  if (value === 0) return '0'
  if (decimals > 5) {
    const digits = Math.max(0, Math.floor(Math.log10(size)) - Math.floor(Math.log10(unit)))
    return value.toExponential(digits).replace('.', decimal)
  }
  return fmt(value / divisor, decimals) + suffix
}

export function valueTicks(lo: number, hi: number, count: number) {
  const ideal = (hi - lo) / count
  const scale = 10 ** Math.floor(Math.log10(ideal))
  // Prefer a readable interval, with at least two ticks even on small charts.
  const steps = [0.5, 1, 2, 5, 10].map((k) => k * scale)
  const at = steps.findIndex((v) => v >= ideal * 0.72)
  let step = steps[at]
  if (Math.ceil(lo / step) === Math.floor(hi / step)) step = steps[at - 1]
  const ticks = []
  for (let i = Math.ceil(lo / step); i <= Math.floor(hi / step); i++) {
    const value = i * step
    ticks.push({ value, label: tickLabel(value, step) })
  }
  return ticks
}
