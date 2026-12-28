import { expect, test } from '@playwright/test'
import { chartLines, chartScale, chartWindow } from '../src/chartWindow'
import type { Moment, Replay } from '../src/data'
import { alliancePlots, movieTitles, Sidebar } from '../movie/sidebar'
import { sidebarLabels } from '../movie/sidebarUnits'
import { column, type Scene, type Schedule } from '../movie/scene'

type Fields = Record<string, (number | null)[]>
function replay(a: Fields, b: Fields = {}, runs = [1, 1, 1]) {
  const clock = runs.map((_, i) => i * 24)
  const values: Record<string, Fields> = { A: a, B: b }
  return {
    clock,
    meta: { frames: runs.map((run) => ({ run })) },
    date: () => '1936-01-01 00:00',
    losses: { keys: Object.keys(a), shipsLost: (code: string) => values[code].hulls },
    atIndex: (code: string, key: string, i: number) => values[code][key]?.[i] ?? null,
  } as unknown as Replay
}
function moment(repo: Replay, i: number, t = 0) {
  return { left: { i }, right: { i: t ? i + 1 : i }, t, clock: repo.clock[i] + t * 24 } as Moment
}
function sample(repo: Replay, key: string, i: number, t = 0) {
  const scale = chartScale(),
    m = moment(repo, i, t)
  const { overview } = alliancePlots(repo, ['A', 'B'], scale).find((p) => p.key === key)!
  const rows = overview!.costs
  const range = chartWindow(repo.clock, rows, scale, m.clock)
  const { lines } = chartLines(repo, rows, scale, range)
  const ends = lines.map((line) => line.end)
  return { ends, text: sidebarLabels(overview!, m, ends) }
}

test('the sidebar plots the more expensive air force higher even with fewer planes and prints the counts', () => {
  const repo = replay(
    { owned_air_ic: [800], owned_aircraft: [2], loss_air_ic: [400], loss_aircraft: [1] },
    { owned_air_ic: [300], owned_aircraft: [8], loss_air_ic: [200], loss_aircraft: [5] },
  )
  const labels: { text: string; y: number }[] = []
  const ctx = new Proxy(
    {
      measureText: () => ({ width: 10 }),
      fillText: (text: string, _x: number, y: number, max: number) => {
        if (max === 69) labels.push({ text, y })
      },
    },
    { get: (obj, key) => Reflect.get(obj, key) ?? (() => {}) },
  ) as unknown as CanvasRenderingContext2D
  const sidebar = new Sidebar(
    ctx,
    repo,
    { legend: { A: 'A', B: 'B' } } as Scene,
    { captions: [] } as Schedule,
    () => 0,
  )
  sidebar.draw(moment(repo, 0), 0, 0, null, [])
  expect(
    Object.keys(movieTitles).filter((k) => movieTitles[k as keyof typeof movieTitles].includes('IC')),
  ).toEqual(['est_mil_ic', 'owned_ground_ic', 'loss_ground_ic'])
  for (const [index, expected] of [
    [3, ['2', '8']],
    [7, ['1', '5']],
  ] as const) {
    const top = column.top + column.step * index
    const samples = labels.filter(({ y }) => y >= top && y < top + column.step)
    expect(samples.map(({ text }) => text)).toEqual(expected)
    expect(samples[0].y).toBeLessThan(samples[1].y)
  }
})

test('ground inventory and loss labels follow the plotted IC even when counts differ', () => {
  const repo = replay({
    owned_ground_ic: [700, 701, 702],
    tanks: [4, 5],
    field_artillery: [12],
    field_guns: [10],
    field_spg: [2],
    store_tank: [5],
    store_artillery: [2],
    store_plane: [9000],
    field_infantry: [10076.7],
    loss_ground_ic: [600, 601, 602],
    loss_tank: [1],
    loss_artillery: [7],
    loss_support: [2.9],
    loss_plane: [999],
    observed_equipment: [500],
    loss_infantry_ic: [100],
  })
  expect(sample(repo, 'owned_ground_ic', 0)).toEqual({ ends: [700, null], text: ['700', '—'] })
  expect(sample(repo, 'owned_ground_ic', 1).text[0]).toBe('701')
  expect(sample(repo, 'owned_ground_ic', 0, 0.5).text[0]).toBe('701')
  expect(sample(repo, 'owned_ground_ic', 2).text[0]).toBe('702')
  expect(sample(repo, 'loss_ground_ic', 0)).toEqual({ ends: [600, null], text: ['600', '—'] })
  expect(sample(repo, 'loss_ground_ic', 2).text[0]).toBe('602')
  expect(sample(repo, 'loss_ground_ic', 0, 0.5).text[0]).toBe('601')
})

test('the industrial series labels the absolute interpolated IC of each camp independently', () => {
  const repo = replay(
    { est_mil_ic: [10, 110, 110], made_equipment_armor: [500] },
    { est_mil_ic: [30, 50, null] },
  )
  expect(sample(repo, 'est_mil_ic', 0, 0.5)).toEqual({ ends: [60, 40], text: ['60', '40'] })
  expect(sample(repo, 'est_mil_ic', 2).text).toEqual(['110', '—'])
  expect(sample(replay({ est_mil_ic: [0] }, { est_mil_ic: [0] }), 'est_mil_ic', 0).text).toEqual(['0', '0'])
})

test('missing aircraft counts and missing prices stay separate, air-log gaps persist up to the next branch', () => {
  const repo = replay(
    {
      owned_aircraft: [2, 8, 10],
      owned_air_ic: [90, 110, null],
      loss_aircraft: [1, 3, 7, 2],
      loss_air_ic: [7, 13, 20, 11],
      week_aircraft: [1, null, 4, 2],
    },
    { owned_aircraft: [null, 0, 0], owned_air_ic: [9, 0, 0] },
    [1, 1, 1, 2],
  )
  expect(sample(repo, 'owned_aircraft', 0, 0.5)).toEqual({ ends: [100, 4.5], text: ['5', '—'] })
  expect(sample(repo, 'owned_aircraft', 2)).toEqual({ ends: [null, 0], text: ['—', '0'] })
  expect(sample(repo, 'loss_aircraft', 2).text[0]).toBe('7')
  expect(sample(repo, 'loss_aircraft', 3).text[0]).toBe('2')
})

test('warship labels ignore convoys and retained journal entries in favour of cumulative hull debits', () => {
  const repo = replay(
    {
      owned_naval_ic: [3000],
      ships: [2],
      convoys: [340],
      loss_naval_ic: [0, 140, 140, 990, 0, 50],
      ships_lost: [8, 3, 3, 4, 7, 2],
      hulls: [0, 3, 3, 4, 0, 2],
    },
    { loss_naval_ic: [0, 100, 100], ships_lost: [0, null, 0] },
    [1, 1, 1, 1, 2, 2],
  )
  expect(sample(repo, 'owned_naval_ic', 0)).toEqual({ ends: [3000, null], text: ['2', '—'] })
  expect(sample(repo, 'loss_naval_ic', 2).text).toEqual(['3', '—'])
  expect(sample(repo, 'loss_naval_ic', 3).text[0]).toBe('4')
  expect(sample(repo, 'loss_naval_ic', 4).text[0]).toBe('0')
  expect(sample(repo, 'loss_naval_ic', 5).text[0]).toBe('2')
})

test('an unpriced inventory is a gap, and labels follow the same cut as the cost line', () => {
  const repo = replay(
    { owned_aircraft: [20, 25, 0], owned_air_ic: [80, 0, 0], owned_ground_ic: [0], tanks: [3] },
    { owned_naval_ic: [500], ships: [0] },
  )
  expect(sample(repo, 'owned_ground_ic', 0)).toEqual({ ends: [null, null], text: ['—', '—'] })
  const empty = replay({ owned_ground_ic: [0], tanks: [0] }, { owned_ground_ic: [0], store_tank: [3] })
  expect(sample(empty, 'owned_ground_ic', 0)).toEqual({ ends: [0, null], text: ['0', '—'] })
  expect(sample(repo, 'owned_aircraft', 0, 0.5).text[0]).toBe('20')
  expect(sample(repo, 'owned_aircraft', 1).text[0]).toBe('—')
  expect(sample(repo, 'owned_aircraft', 2).text[0]).toBe('0')
  expect(sample(repo, 'owned_naval_ic', 0).text[1]).toBe('—')
})
