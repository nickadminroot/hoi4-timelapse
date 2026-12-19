import type { Replay, Snapshot } from './data'
// The detailed reports read only measured values at the active save.
// The player owns the date, filters, interval and navigation.
export type ReportProps = {
  repo: Replay
  s: Snapshot
  code: string // a tag or F:n. For a province it may be empty (all).
  radius: number // inclusive km
  start: number // inclusive initial observation, frame numbers start at 1
  front?: number // local number for this save
  district?: number // a garrison. 0 = transit, <0 = state, >0 = strategic region
  province?: number
  go: (province: number, frame?: number) => void // close report, locate province on map
  select: (code: string) => void // switch to this nation or coalition
  plot: (metric: string) => void // open the main chart with this metric
  route: (kind: 'D' | 'W' | 'S', unit: number) => void // close and draw track on map
  jump: (frame: number) => void // seek exact save, stay in report
}
