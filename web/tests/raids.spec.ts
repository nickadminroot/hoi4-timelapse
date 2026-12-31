import { expect, test } from '@playwright/test'
import { offlineSeries } from '../movie/bombingHistory'
import { bombingFlows } from '../movie/bombingPage'
import { schedule, type Scene } from '../movie/scene'
import { eventClock, stage, episodeKey, location } from '../src/episodes'
import type { Replay, Occurrence, Moment } from '../src/data'

const e = {
  kind: 'raid',
  a: 'AAA',
  b: 'BBB',
  frame: 2,
  state: 3,
  province: 81,
  raid: { id: 11, hours: 9, raidType: 'nuclear_strike', province: 0, result: 'success' },
} as Occurrence
const r = {
  labels: {},
  meta: {
    events: [e],
    frames: [
      { hours: 0, run: 1 },
      { hours: 24, run: 1 },
      { hours: 48, run: 1 },
    ],
  },
  state: () => 'Central',
  clock: [0, 24, 48],
} as unknown as Replay
const s = { from: 1, to: 3, seconds: 12 } as Scene

test('a completed raid is anchored to its state, dated to the hour and can be moved into one inset', () => {
  expect(location(r, e)).toBe('Central')
  expect(eventClock(r, e)).toBe(9)
  expect(schedule(r, s).events[0].start).toBeCloseTo(2.25)
  const key = episodeKey(e)
  const movie = schedule(r, { ...s, insets: [{ from: 1, to: 3, events: [{ key }], view: [100, 100, 2] }] })
  expect(movie.events).toHaveLength(0)
  expect(movie.insets[0].cues[0].e).toBe(e)
  function at(clock: number, run = 1) {
    return stage(r, { clock, left: { i: 0, stamp: { run } } } as Moment, e)
  }
  expect(at(8)).toBeUndefined()
  expect(at(10)?.sign).toBe('radiation')
  expect(at(10)?.parties).toEqual([['AAA'], ['BBB']])
  expect(at(10, 2)).toBeUndefined()
})
test('opposite sides keep a common IC scale and residual amounts when ranks are coalesced', () => {
  const { total, links, source, target } = bombingFlows([
    ['A', 'B', 600],
    ['', 'B', 200],
    ['A', 'C', 150],
    ['X', 'D', 3],
    ['Y', 'D', 2],
  ])
  expect(total).toBe(955)
  for (const set of [source, target, links]) expect(set.reduce((n, item) => n + item.value, 0)).toBe(total)
  expect(links.every((l) => l.left === l.right)).toBe(true)
  expect(source.find((n) => n.tag === '?')?.value).toBe(200)
  expect(source.find((n) => n.tag === '*')?.value).toBe(5)
})

test('downtime uses the current inventory of each type and leaves gaps without sites', () => {
  const frames = [0, 1, 4, 8, 12, 24, 32].map((hours) => ({ hours }))
  const row = {
    tag: 'AAA',
    start: 2,
    points: [
      [5, 4, 0, 0, 2, 0],
      [5, 8, 0, 0, 2, 0],
      [5, 8, 0, 0, 0, 0],
      null,
      [5, 0, 0, 2, 0, 0],
      [5, 8, 0, 2, null, 0],
    ],
  }
  expect(offlineSeries(row, frames, 1).map((p) => p && [p.hours, p.percent])).toEqual([
    [1, 50],
    [4, 25],
    [8, 0],
    null,
    null,
    null,
  ])
  expect(offlineSeries(row, frames, 0).at(-1)?.percent).toBe(40)
  expect(offlineSeries(row, frames, 2).every((p) => p === null)).toBe(true)
})
