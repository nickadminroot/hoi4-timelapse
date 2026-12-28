import { expect, test } from '@playwright/test'
import { Finale } from '../movie/finale'
import type { Plan } from '../movie/scene'
import { overview } from '../movie/staticFrontMetrics'
import { finish, frontHistories, historyAt, type FrontDamage, type History } from '../movie/frontHistory'
import { keyPositions, positions } from '../movie/staticFrontData'
import type { Counts, Replay, Track } from '../src/data'

const scene = { from: 1, to: 4 }
const period = (from: number, to = from) => ({
  from,
  to,
  players: ['AAA', 'BBB'],
})
const track = (men: number): Track => ({
  a: 'X',
  b: 'Y',
  points: [1, 2, 3, 4].map((n) => [n, 1, { X: { soldiers: men } as Counts, Y: { soldiers: men } as Counts }]),
})
const repo = {
  clock: [0, 24, 48, 72],
  meta: { frames: Array.from({ length: 4 }, () => ({ run: 1 })) },
  series: {
    fronts: Object.fromEntries([500, 400, 300, 200, 100, 80, 1, 0, 10000].map((n, i) => [i + 1, track(n)])),
  },
  frontLines: { 8: [[1, [[1, 2, 3]]]] },
} as Replay

test('static sheets keep every PvP track, even below both film cutoffs and with zero weight', () => {
  const periods = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, [period(2)]]))
  const rows = frontHistories(
    repo,
    scene,
    [
      [7, 'Small'],
      [9, 'No encounter'],
    ],
    undefined,
    periods,
    true,
  )
  expect(rows.map((r) => r.track)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  expect(rows[6].title).toBe('Small')
  expect(rows[7].samples.map((s) => s.n)).toEqual([2])
  expect(historyAt([rows[7]], finish)).toMatchObject({ hour: 24, progress: 1 })
  expect(keyPositions(rows[7], positions(rows[7], repo)).map((p) => p.n)).toEqual([2])
  expect(frontHistories(repo, scene, undefined, undefined, periods).map((r) => r.track)).toEqual([
    1, 2, 3, 4, 5,
  ])
  expect(frontHistories(repo, scene, [[7, 'Small']], undefined, periods)).toHaveLength(1)
})

test('static sheets require encounters within the scene and cut dates between periods', () => {
  for (const periods of [undefined, {}, { 1: [] }, { 1: [period(5)] }])
    expect(frontHistories(repo, scene, [[1, 'Title']], undefined, periods, true)).toEqual([])
  const rows = frontHistories(repo, scene, [], undefined, { 1: [period(1), period(3, 4)] }, true)
  expect(rows.map((r) => r.samples.map((s) => s.n))).toEqual([[1, 3, 4]])
})

test('film reports print theatres in order and automatic reports retain every PvP line', () => {
  const replay = {
    ...repo,
    meta: { frames: repo.clock.map((hours) => ({ hours, run: 1, date: '1940-01-01 00:00' })) },
  } as Replay
  const playerFronts = { 1: [period(2, 4)], 2: [period(2, 4)], 3: [period(2, 4)], 4: [period(2, 4)] }
  const film = new Finale(
    {} as CanvasRenderingContext2D,
    replay,
    {
      scene: { ...scene, legend: { X: 'West', Y: 'East' } },
      quick: true,
      playerFronts: { ...playerFronts, 3: [period(3, 4)] },
      finale: [
        {
          title: 'Selected',
          compare: 'frontHistory',
          fronts: [
            [3, 'South'],
            [[1, 2], 'North'],
          ],
        },
        { title: 'All', compare: 'frontHistory' },
      ],
    } as Plan,
    { sides: {}, years: [1940], ends: [4], partial: [], playerFronts },
    new Map(),
    undefined,
    () => '#555555',
  )
  function sheets(i: number) {
    film.chapter(i)
    const rows: History[] = []
    film.sheets((row) => {
      rows.push(row)
      return { key: String(row.track), title: row.title || '', width: 1, height: 1, draw: () => {} }
    })
    return rows
  }
  const selected = sheets(0)
  expect(selected.map((s) => s.title)).toEqual(['South', 'North'])
  expect(selected[0].first).toBe(3)
  expect(selected[1].peakMen[0]).toBe(900)
  expect(sheets(1).map((s) => s.track)).toEqual([1, 2, 3, 4])
})

test('theatre sheets total each damage interval once, even across reversed fronts and partial records', () => {
  const reverse = track(20)
  for (const point of reverse.points) point[2] = { Y: point[2].Y, X: point[2].X }
  const source = { ...repo, series: { ...repo.series, fronts: { 1: track(10), 2: reverse } } }
  const hits: FrontDamage = {
    1: { 2: { X: [2, 3], Y: [1, 2] }, 3: { X: [3, 1], Y: [4, 3] }, 4: { X: [5, 2], Y: [1, 4] } },
    2: { 2: { Y: [2, 1], X: [10, 3] }, 3: { Y: [1, 1], X: [5, 1] }, 4: { Y: [3, 1], X: [5, 1] } },
  }
  const read = () => {
    const [row] = frontHistories(source, scene, [[[1, 2], 'North']], undefined, undefined, false, hits)
    return overview(
      row,
      repo.clock.map((hours) => ({ hours })),
    ).series
  }
  const data = read()
  expect(data.org_damage[0].points).toEqual([12, 12, 8, 10])
  expect(data.org_damage[0].mean).toEqual({ value: 10, sign: '' })
  expect(data.org_damage[1].mean.value).toBe(4)
  expect(data.str_damage[1].mean.value).toBe(4)
  delete hits[2][4].X
  expect(read().org_damage[0].mean).toEqual({ value: 25 / 3, sign: '≥' })
})
