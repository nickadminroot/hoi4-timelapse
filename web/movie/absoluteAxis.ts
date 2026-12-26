// Keep a fixed zero and round whole-number ticks for the entire shot. The
// endpoint is a cumulative count in the displayed unit, never a share.
export function absoluteAxis(peak: number) {
  const power = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, peak / 4))))
  const step =
    [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
      .map((k) => k * power)
      .find((n) => Number.isInteger(n) && n * 4 >= peak) ?? power * 10
  const count = Math.max(1, Math.min(4, Math.ceil(peak / step)))
  return { max: count * step, ticks: Array.from({ length: count + 1 }, (_, i) => i * step) }
}

export const yearHours = 365 * 24

// HOI4 uses a 365-day calendar starting in year -5000. Label the start
// of a year, not the last observed save of an incomplete year.
export function yearTicks(from: number, until: number) {
  const ticks: { x: number; label: string }[] = []
  for (let y = Math.floor(from / yearHours); y * yearHours < until; y++) {
    const pos = Math.max(0, (y * yearHours - from) / (until - from))
    if (pos - (ticks.at(-1)?.x ?? -1) >= 0.13) ticks.push({ x: pos, label: String(y - 5000) })
  }
  return ticks
}
