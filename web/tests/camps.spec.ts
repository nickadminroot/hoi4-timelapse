import { expect, test } from '@playwright/test'
import { campAt, camps, changes, groupFrame, groupReplay, type CampPlan } from '../src/camps'
import type { Frame, Meta, Series } from '../src/data'

const [a, b] = camps
function recording() {
  const plan: CampPlan = {
    anchor: 'AAA',
    actors: ['AAA', 'BBB', 'CCC', 'XXX'],
    conflicts: [],
    spans: {
      AAA: [[1, 4, a]],
      BBB: [
        [1, 1, b],
        [2, 3, a],
        [4, 4, b],
      ],
      CCC: [[1, 4, b]],
      'F:1': [[1, 4, a]],
      'F:2': [[1, 4, b]],
    },
  }
  const meta = {
    tags: ['AAA', 'BBB', 'CCC', 'F:1', 'F:2'],
    frames: [1, 1, 1, 2].map((run, i) => ({ frame: i + 1, run })),
    factions: {},
    events: [
      { frame: 2, kind: 'faction_join' },
      { frame: 1, kind: 'front_born', a: 'F:1', b: 'F:2' },
    ],
  } as unknown as Meta
  const series = {
    fields: [
      'soldiers',
      'required',
      'fill',
      'store_tank',
      'est_mil_ic',
      'observed_casualties',
      'made_equipment_armor',
      'loss_plane',
    ],
    values: {
      AAA: Array(4).fill([30, 60, 50, 0, 0, 0, 0, 0]),
      BBB: [
        [90, 90, 100, 10, 120, 22, 7, 2],
        [0, 0, null, 0, 180, 22, 7, 2],
        [15, 30, 50, 1, 210, 23, 9, 3],
        [30, 60, 50, 4, 0, 0, 0, 0],
      ],
      CCC: Array(4).fill([10, 10, 100, 5, 0, 0, 0, 0]),
      'F:1': [],
      'F:2': [],
    },
    fronts: {
      1: {
        a: 'F:1',
        b: 'F:2',
        points: [
          [1, 10, { 'F:1': { soldiers: 30 }, 'F:2': { soldiers: 100 } }],
          [3, 9, { 'F:1': { soldiers: 45 }, 'F:2': { soldiers: 10 } }],
        ],
      },
    },
  } as unknown as Series
  groupReplay(meta, series, plan, 'Альфа')
  return { meta, series, plan }
}

test('disbanded troops and captured stock use the save, while previous gains and losses stay with their camp', () => {
  const { series } = recording()
  expect(series.values[b]).toEqual([
    [100, 100, 100, 15, 120, 22, 7, 2],
    [10, 10, 100, 5, 180, 22, 7, 2],
    [10, 10, 100, 5, 180, 22, 7, 2],
    [40, 70, 4000 / 70, 9, 0, 0, 0, 0],
  ])
  expect(series.values[a][1]).toEqual([30, 60, 50, 0, 0, 0, 0, 0])
  expect(series.values[a][2]).toEqual([45, 90, 50, 1, 30, 1, 2, 1])
  expect(series.values.BBB[0]?.[0]).toBe(90)
  expect(series.values['F:1']).toBeUndefined()
})

test('camp labels, events and front tracks have the same dates when seeking in either direction', () => {
  const { meta, series, plan } = recording()
  expect(changes(plan, meta)).toEqual([{ frame: 2, tag: 'BBB', from: b, side: a }])
  expect(meta.events.map((e) => [e.frame, e.kind, e.a, e.b])).toEqual([
    [1, 'front_born', a, b],
    [2, 'camp_change', 'BBB', a],
  ])
  expect(meta.factions[a].name).toContain('Альфа')
  expect(series.fronts[1].points[1][2][a].soldiers).toBe(45)
  for (const frame of [3, 1, 2, 4, 1]) {
    const data = {
      frame,
      nations: { AAA: ['F:1'], BBB: ['BBB'], CCC: ['F:2'], XXX: ['XXX'] },
      fronts: [
        {
          id: 8,
          a: 'F:2',
          b: 'F:1',
          totals: { 'F:2': { soldiers: 11 }, 'F:1': { soldiers: 40 } },
          sections: [{ side: 'F:2' }],
          regionStats: { 'F:1': [[1, 10, 0]] },
          recentLosses: { 'F:2': [[4, 15]] },
        },
      ],
      stacks: [
        [10, 'AAA', 'F:1', 8],
        [11, 'BBB', 'BBB', 0],
      ],
    } as unknown as Frame
    groupFrame(data, meta, plan)
    const f = data.fronts[0]
    expect([f.a, f.b, f.sections[0].side, data.stacks[0][2]]).toEqual([b, a, b, a])
    expect(f.regionStats?.[a]).toEqual([[1, 10, 0]])
    expect(f.recentLosses?.[b]).toEqual([[4, 15]])
    expect(data.stacks[1][2]).toBe(campAt(plan, 'BBB', frame))
    expect(data.nations.XXX[0]).toBe('XXX')
  }
})

test('an independent war or a three-sided conflict never collapses to a single front participant', () => {
  const { meta, plan } = recording()
  const data = {
    frame: 2,
    nations: {},
    fronts: [
      { a: 'AAA', b: 'BBB', totals: { AAA: 5, BBB: 7 } },
      { a: 'XXX', b: 'YYY', totals: { XXX: 9, YYY: 2 } },
    ],
    stacks: [],
  } as unknown as Frame
  groupFrame(data, meta, plan)
  expect(data.fronts.map((f) => Object.keys(f.totals))).toEqual([
    ['AAA', 'BBB'],
    ['XXX', 'YYY'],
  ])
})
