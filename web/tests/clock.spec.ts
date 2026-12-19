import { expect, test } from '@playwright/test'
import { addHours, runTime, type Moment, type Stamp, type Snapshot, type Replay } from '../src/data'
import { Player } from '../src/player'

test('fixed game calendar and gaps between sparse saves', () => {
  expect(addHours('1940-02-28 23:00', 1)).toBe('1940-03-01 00:00')
  expect(addHours('1940-12-31 23:00', 3.7)).toBe('1941-01-01 02:00')
  expect(addHours('1936-01-01 00:00', 24 * 365 * 5 + 53)).toBe('1941-01-03 05:00')
})
test('a held snapshot stays downloadable until the rollback starts', () => {
  const frames = [
    { hours: 48, run: 1 },
    { hours: 96, run: 1 },
    { hours: 0, run: 2 },
    { hours: 624, run: 2 },
  ] as Stamp[]
  const clock = runTime(frames)
  expect(clock).toEqual([0, 48, 72, 696])
  const p = Object.create(Player.prototype) as Player
  const left = { i: 1 } as Snapshot,
    right = { i: 2 } as Snapshot
  Object.assign(p, { repo: { clock, meta: { frames } } as Replay })
  const at = (m: Moment) => {
    p.m = m
    return p.stamp
  }
  expect(at({ left, right: left, t: 0, clock: 71.99 })).toBe(frames[1])
  expect(at({ left: right, right, t: 0, clock: 72 })).toBe(frames[2])
  expect(at({ left: right, right: { i: 3 } as Snapshot, t: 0.5, clock: 384 })).toBe(frames[2])
  expect(at({ left: right, right: { i: 3 } as Snapshot, t: 0.75, clock: 540 })).toBe(frames[3])
})
