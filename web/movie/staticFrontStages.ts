import { dateLabel, parts } from '../src/data'
import { lossRows, type History } from './frontHistory'
import type { Incident } from './staticFrontData'

export type FrontPart = {
  row: History
  events: Incident[]
  offset: number
  index: number
  count: number
  label: string
}

// Include the previous observation as a baseline where the line was continuous.
// Only changes *after* it contribute to this stage. Keep the original history
// intact for the whole-front sheet and never infer a rate across a PvP gap.
const counters = new Set(lossRows.flatMap(({ total, plot }) => [total, plot.total]))
function interval(row: History, start: number, end: number): History {
  const previous = row.samples[start - 1]
  const current = row.samples[start]
  const shared = previous && previous.n + 1 === current.n && previous.period === current.period
  const first = shared ? start - 1 : start
  const samples = row.samples.slice(first, end).map((s) => {
    if (!previous) return s
    const values = { ...s.values }
    for (const key of counters)
      values[key] = values[key].map(({ value, sign }, j) => {
        const base = previous.values[key][j]
        const delta = value == null || base.value == null ? null : Math.max(0, value - base.value)
        return { value: delta, sign: delta ? sign || base.sign : '' }
      })
    const battles = previous.battles == null || s.battles == null ? null : s.battles - previous.battles
    const inflicted =
      s === previous ? s.inflicted?.map((side) => side.map(() => ({ value: 0, sign: '' }))) : s.inflicted
    return { ...s, values, battles, inflicted }
  })
  const peakMen = [0, 0]
  for (const sample of samples)
    sample.values.soldiers.forEach(({ value }, j) => {
      peakMen[j] = Math.max(peakMen[j], value ?? 0)
    })
  const last = samples.at(-1)!.n
  return {
    ...row,
    samples,
    first: samples[0].n,
    last,
    peakMen,
    hours: row.hours.slice(first, end),
    playHours: row.playHours.slice(first, end).map((h) => h - row.playHours[first]),
    active: last === row.last && row.active,
    cut: last < row.last || row.cut,
  }
}

// Split only crowded periods, using calendar boundaries shared by all sides.
// Keep complete incidents in their starting period, including their original
// numbers and outcomes even if they were resolved during the next stage.
export function frontParts(row: History, events: Incident[], date: (frame: number) => string): FrontPart[] {
  const summary = { row, events, index: 0, offset: 0, count: 0, label: '' }
  if (events.length <= 36) return [summary]
  const result: FrontPart[] = []
  const months = row.samples.map(({ n }) => {
    const { y, m } = parts(date(n))
    return y * 12 + m - 1
  })
  let offset = 0
  function split(first: number, end: number, span: number) {
    for (let start = first; start < end;) {
      const boundary = (Math.floor(months[start] / span) + 1) * span
      let until = start + 1
      while (until < end && months[until] < boundary) until++
      const last = row.samples[until - 1].n
      let stop = offset
      while (stop < events.length && events[stop].start <= last) stop++
      if (stop - offset > 18 && span > 1) split(start, until, Math.floor(span / 2))
      else {
        const from = dateLabel(date(row.samples[start].n), 'month')
        const to = dateLabel(date(last), 'month')
        result.push({
          row: interval(row, start, until),
          events: events.slice(offset, stop),
          index: result.length + 1,
          count: 0,
          offset,
          label: from === to ? from : `${from} – ${to}`,
        })
        offset = stop
      }
      start = until
    }
  }
  split(0, row.samples.length, 12)
  if (result.length < 2) return [summary]
  for (const part of result) part.count = result.length
  return [{ ...summary, events: [], count: result.length }, ...result]
}
