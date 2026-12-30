import type { Snapshot } from '../src/data'
import type { Incident } from './staticFrontData'

export type Contacts = {
  line: number[] | null
  rings: number
  cutOff: number
  overruns: number
  losses: number
}

// Compute the figures for the header only. The moving map uses the continuous
// advance field, which can be well ahead of the last observed province edges.
export function contactCounts(
  snap: Snapshot,
  tracks: number[],
  codes: string[],
  events: Incident[],
  frame: number,
): Contacts {
  const places = new Set<number>(),
    fronts = new Set<number>()
  for (const track of tracks) {
    const f = snap.tracks.get(track)
    if (!f) continue
    fronts.add(f.id)
    for (const [, a, b] of f.edges) {
      places.add(a)
      places.add(b)
    }
  }
  const line = places.size ? codes.map(() => 0) : null
  if (line)
    for (const [p, , side, front, count] of snap.data.stacks) {
      if (!places.has(p) || !fronts.has(front) || !count) continue
      const j = codes.indexOf(side)
      if (j >= 0) line[j] += count
    }
  let rings = 0,
    cutOff = 0,
    overruns = 0,
    losses = 0
  for (const e of events) {
    if (e.start > frame) continue
    if (e.type === 'loss') losses += e.lost
    else if (e.type === 'overrun') overruns++
    else if (e.type === 'ring' && frame >= (e.ringStart ?? e.sample.frame)) rings++
    else cutOff++
  }
  return { line, rings, cutOff, overruns, losses }
}
