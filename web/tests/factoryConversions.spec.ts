import { expect, test } from '@playwright/test'
import type { Moment, Replay } from '../src/data'
import { conversionTotals } from '../src/factoryConversions'

const repo = {
  clock: [0, 24, 48, 72, 96, 288, 312, 336],
  meta: { frames: [1, 1, 1, 1, 1, 1, 1, 2].map((run) => ({ run })) },
  conversions: [
    {
      tag: 'AAA',
      points: [
        [2, 1],
        [4, 3],
      ],
      end: 5,
    },
    { tag: 'AAA', points: [[7, 1]], end: 7 },
    { tag: 'BBB', points: [[4, 2]], end: 4 },
  ],
} as unknown as Replay
function at(i: number, offset = 0) {
  return { left: { i, stamp: repo.meta.frames[i] }, clock: repo.clock[i] + offset } as Moment
}

test('only confirmed totals appear, including after backwards seeks, pauses and branch changes', () => {
  const totals = (i: number, offset = 0) => [...conversionTotals(repo, at(i, offset))]
  expect(totals(0, 23)).toEqual([])
  expect(totals(2, 23)).toEqual([['AAA', 1]])
  expect(totals(3)).toEqual([
    ['AAA', 3],
    ['BBB', 2],
  ])
  expect(totals(4, 167)).toEqual([['AAA', 3]])
  expect(totals(4, 168)).toEqual([])
  expect(totals(5)).toEqual([])
  expect(totals(6)).toEqual([['AAA', 1]])
  expect(totals(7)).toEqual([])
  expect(totals(1)).toEqual([['AAA', 1]])
})

test('the movie holds the final total on its own clock and never revives an earlier scene', () => {
  const film = { now: 10.2, second: (n: number) => n * 1.5, from: 1 }
  expect(conversionTotals(repo, at(5), film).get('AAA')).toBe(3)
  expect(conversionTotals(repo, at(5), { ...film, now: 11 }).size).toBe(0)
  expect(conversionTotals(repo, at(5), { ...film, from: 6 }).size).toBe(0)
})
