import { expect, test } from '@playwright/test'
import type { Moment, Replay } from '../src/data'
import { conversionEvents, conversionSite, drawConversion } from '../src/factoryConversions'
import type { Mark, Overlay } from '../src/overlay'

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
  const totals = (i: number, offset = 0) =>
    [...conversionEvents(repo, at(i, offset))].map(([tag, e]) => [tag, e.total])
  expect(totals(0, 23)).toEqual([])
  expect(totals(2, 23)).toEqual([['AAA', 1]])
  expect(totals(3)).toEqual([
    ['AAA', 3],
    ['BBB', 2],
  ])
  expect(totals(5)).toEqual([])
  expect(totals(6)).toEqual([['AAA', 1]])
  expect(totals(7)).toEqual([])
  expect(totals(1)).toEqual([['AAA', 1]])
})

test('the movie holds the final total on its own clock and never revives an earlier scene', () => {
  const film = { now: 10.2, second: (n: number) => n * 1.5, from: 1, flag: () => undefined }
  expect(conversionEvents(repo, at(5), film).get('AAA')?.total).toBe(3)
  expect(conversionEvents(repo, at(5), { ...film, now: 11 }).size).toBe(0)
  expect(conversionEvents(repo, at(5), { ...film, from: 6 }).size).toBe(0)
})

test('a blocked capital or caption leaves no orphan marker or distant callout', () => {
  const marks: Mark[] = []
  const view = {
    w: 900,
    h: 600,
    marks,
    ctx: { measureText: (text: string) => ({ width: text.length * 10 }) },
    fits: (b: Mark) => b.w <= 30,
  } as unknown as Overlay
  const site = conversionSite(view, { x: 450, y: 300 })!
  const m = at(3)
  expect(drawConversion(view, m, 'AAA', site, conversionEvents(repo, m).get('AAA')!)).toBeUndefined()
  expect(marks).toHaveLength(0)
  view.fits = () => false
  expect(conversionSite(view, site)).toBeUndefined()
})
