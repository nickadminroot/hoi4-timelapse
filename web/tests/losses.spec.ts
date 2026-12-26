import { test, expect } from '@playwright/test'
import {
  addFrontLosses,
  CountryLosses,
  mainCurves,
  navalCoverage,
  triple,
  weekPeople,
  type LossData,
  type NavalLedger,
} from '../src/losses'
import type { Counts, Meta, Series } from '../src/data'
import { frontDisplay, restoreDisplay, advantage, inverse } from '../src/frontDisplay'
import { metric, unit } from '../src/metrics'
import type { CampPlan } from '../src/camps'

const frames = [0, 24, 24, 48, 191, 192, 0, 24].map((hours, i) => ({
  hours,
  frame: i + 1,
  run: i < 6 ? 1 : 2,
}))
const meta = { frames } as Meta
function recording() {
  const rows = [
    [0, 0],
    [2, 100],
    [2, 100],
    [6, 130],
    [10, 230],
    [11, 260],
    [0, 0],
    [1, 10],
  ]
  const side = (n: number) => ({ front_losses: n }) as Counts
  const series = {
    fields: ['observed_casualties', 'est_mil_ic'],
    values: { A: rows, 'F:A': rows, 'F:B': rows, 'F:C': rows },
    frontKeys: ['front_losses', 'org_damage', 'air_org_damage'],
    fronts: {
      1: {
        a: 'A',
        b: 'B',
        points: rows.map(([n], i) => [
          i + 1,
          1,
          i >= 3 && i <= 5 ? { B: side(0), C: side(n) } : { A: side(n), B: side(0) },
        ]),
      },
    },
  } as unknown as Series
  const ledger: LossData = {
    countries: [
      [2, 'A', 'F:C', { ground: 10, aircraft: 1, air: 2, battle: 4, recovered: 5 }],
      [3, 'A', 'F:C', { ground: 3 }],
      [4, 'A', 'F:C', { ground: 7, aircraft: 2, air: 3 }],
      [8, 'A', 'F:C', { aircraft: 4, air: 5 }],
    ],
    fronts: [
      [2, 1, 'A', { ground: 10, aircraft: 1, air: 2 }],
      [3, 1, 'A', { ground: 3 }],
      [4, 1, 'C', { ground: 7, aircraft: 2, air: 3 }],
      [8, 1, 'A', { aircraft: 4, air: 5 }],
    ],
    air: true,
    regions: true,
    aircraft: true,
  }
  return { series, ledger }
}

test('the 168h window excludes both saves at its left edge, tracks side changes and resets after a rollback', () => {
  const { series, ledger } = recording()
  addFrontLosses(meta, series, ledger)
  const points = series.fronts[1].points
  const values = (k: string) => points.map(([, , v]) => (v.A || v.C)[k])
  expect(values(weekPeople)).toEqual([0, 2, 2, 6, 10, 9, 0, 1])
  expect(values('week_ground_ic')).toEqual([0, 10, 13, 20, 20, 7, 0, 0])
  expect(values('loss_total_ic')).toEqual([0, 12, 15, 25, 25, 25, 0, 5])
  expect(values('week_aircraft')).toEqual([0, 1, 1, 3, 3, 2, 0, 4])
  expect(values('loss_aircraft')).toEqual([0, 1, 1, 3, 3, 3, 0, 4])
  expect(values('week_air_ic')).toEqual([0, 2, 2, 5, 5, 3, 0, 5])
  expect(points.every(([, , v]) => v.B.loss_total_ic === 0)).toBe(true)
  expect(frontDisplay(series)).toEqual({
    primary: 'soldiers',
    rows: ['field_artillery', 'tanks', 'planes', weekPeople, 'week_ground_ic', 'week_aircraft'],
    chart: triple,
  })
  const old = ['field_artillery', 'tanks', 'planes', weekPeople, 'week_ground_ic', 'week_air_ic']
  expect(restoreDisplay(series, { version: 2, rows: old })).toEqual(frontDisplay(series))
  expect(restoreDisplay(series, { version: 3, rows: old }).rows).toEqual(old)
  expect(restoreDisplay(series, { version: 2, rows: ['week_air_ic'], chart: 'loss_air_ic' })).toMatchObject({
    rows: ['week_air_ic'],
    chart: 'loss_air_ic',
  })
  expect(advantage('week_aircraft', 1, 3)).toBe(0.75)
  const previous = {
    rows: ['field_artillery', 'tanks', 'planes', 'org_damage', 'air_org_damage'],
    chart: 'front_losses',
  }
  expect(restoreDisplay(series, previous)).toEqual(frontDisplay(series))
  expect(restoreDisplay(series, { ...previous, version: 2 }).rows).toEqual(previous.rows)
  expect(frontDisplay(series, previous).chart).toEqual('front_losses')
  expect(frontDisplay(series, { rows: ['org_damage'], chart: 'week_air_ic' }).rows).toEqual(['org_damage'])
  expect(advantage('week_ground_ic', 100, 300)).toBe(0.75)
  expect(inverse('loss_recovered_ic')).toBe(false)
})

test('camp switches keep earlier costs, country and faction series compare gross loss against actual output', () => {
  const { series, ledger } = recording()
  const plan: CampPlan = {
    actors: ['A'],
    anchor: 'A',
    conflicts: [],
    spans: {
      A: [
        [1, 3, 'F:A'],
        [4, 8, 'F:B'],
      ],
    },
  }
  const world = new CountryLosses(meta, series, ledger, plan)
  expect(world.value('F:A', 'loss_aircraft', 5)).toBe(1)
  expect(world.value('F:B', 'loss_aircraft', 5)).toBe(2)
  expect(world.value('A', 'loss_aircraft', 5)).toBe(3)
  expect(world.value('F:A', 'loss_total_ic', 5)).toBe(15)
  expect(world.value('F:B', 'loss_total_ic', 5)).toBe(10)
  expect(world.value('F:A', 'week_total_ic', 5)).toBe(0)
  expect(world.value('A', 'week_total_ic', 5)).toBe(10)
  expect(world.value('A', 'loss_balance_ic', 5)).toBe(235)
  expect(world.value('A', 'week_balance_ic', 5)).toBe(150)
  expect(world.value('A', 'week_share_ic', 5)).toBe(6.25)
  expect(world.value('A', 'loss_share_ic', 0)).toBeNull()
  expect(world.value('A', 'loss_attrition_ic', 5)).toBe(16)
  expect(world.value('A', 'loss_recovered_ic', 5)).toBe(5)
  expect(world.value('A', weekPeople, 5)).toBe(9)
  expect(world.value('A', 'loss_total_ic', 7)).toBe(5)
  expect(new CountryLosses(meta, series, ledger).value('F:C', 'loss_total_ic', 5)).toBe(25)
  expect(unit('week_ground_ic')).toBe('IC')
  expect(unit('loss_share_ic')).toBe('%')
  expect(metric('week_output_ic').name).toContain('7 дн.')
})

test('air history gaps expire without inventing zero loss or hiding land totals', () => {
  const { series, ledger } = recording()
  ledger.countries.push([2, 'A', 'F:C', { air_gap: 1 }])
  ledger.fronts.push([2, 1, 'A', { air_gap: 1 }])
  const world = new CountryLosses(meta, series, ledger)
  expect(world.value('A', 'week_aircraft', 4)).toBeNull()
  expect(world.value('A', 'week_aircraft', 5)).toBe(2)
  expect(world.value('A', 'week_air_ic', 4)).toBeNull()
  expect(world.value('A', 'week_ground_ic', 4)).toBe(20)
  expect(world.value('A', 'week_air_ic', 5)).toBe(3)
  addFrontLosses(meta, series, ledger)
  expect(series.fronts[1].points[4][2].C.week_aircraft).toBeUndefined()
  expect(series.fronts[1].points[4][2].C.week_air_ic).toBeUndefined()
  expect(series.fronts[1].points[5][2].C.week_air_ic).toBe(3)
  expect(series.fronts[1].points[5][2].C.air_gaps).toBe(1)
  expect(series.fronts[1].points[6][2].A.air_gaps).toBeUndefined()
})

test('inventories are snapshots, leave the old camp immediately and never inflate output or losses', () => {
  const { series, ledger } = recording()
  ledger.assets = [
    [2, 'A', 'F:C', 11, 14, 0, 7],
    [2, 'B', 'F:C', 13, 12, 5, 3],
    [4, 'A', 'F:C', 17, 3, 0, 1],
  ]
  ledger.stores = true
  const plan: CampPlan = {
    actors: ['A', 'B'],
    anchor: 'A',
    conflicts: [],
    spans: {
      A: [
        [1, 3, 'F:A'],
        [4, 8, 'F:B'],
      ],
      B: [[1, 8, 'F:A']],
    },
  }
  const world = new CountryLosses(meta, series, ledger, plan)
  expect(world.value('A', 'owned_ground_ic', 1)).toBe(11)
  expect(world.value('A', 'owned_air_ic', 1)).toBe(14)
  expect(world.value('F:A', 'owned_air_ic', 1)).toBe(26)
  expect(world.value('F:A', 'assets_unpriced', 1)).toBe(5)
  expect(world.value('F:A', 'owned_ground_ic', 1)).toBe(24)
  expect(world.value('F:A', 'owned_ground_ic', 3)).toBe(0)
  expect(world.value('F:B', 'owned_ground_ic', 3)).toBe(17)
  expect(world.value('F:B', 'owned_air_ic', 3)).toBe(3)
  expect(world.value('F:A', 'loss_ground_ic', 3)).toBe(13)
  expect(world.value('F:B', 'owned_ground_ic', 4)).toBe(0)
  expect(world.value('F:B', 'owned_ground_ic', 7)).toBe(0)
  expect(new CountryLosses(meta, series, ledger).value('F:C', 'owned_air_ic', 1)).toBe(26)
  expect(new CountryLosses(meta, series, { ...ledger, stores: false }).keys).not.toContain('owned_air_ic')
  expect(world.value('F:A', 'owned_aircraft', 1)).toBe(10)
  expect(world.value('A', 'owned_aircraft', 1)).toBe(7)
  expect(world.value('F:B', 'owned_aircraft', 3)).toBe(1)
  for (const key of ['owned_aircraft', 'loss_aircraft', 'week_aircraft']) expect(unit(key)).toBe('шт.')
  expect(unit('owned_air_ic')).toBe('IC')
  expect(inverse('owned_ground_ic')).toBe(false)
})

test('fleet IC follows owners but sinking debits stay with the original faction and camp', () => {
  const { series, ledger } = recording()
  const plan: CampPlan = {
    actors: ['A', 'B'],
    anchor: 'A',
    conflicts: [],
    spans: {
      A: [
        [1, 3, 'F:A'],
        [4, 8, 'F:B'],
      ],
      B: [[1, 8, 'F:A']],
    },
  }
  const navy: NavalLedger = {
    ships: true,
    convoys: true,
    lost: true,
    convoyLost: true,
    starts: [1, 7],
    assets: [
      [2, 'A', 'F:C', 300, 0, 70, 0],
      [2, 'B', 'F:C', 20, 1, 0, 0],
      [3, 'A', 'F:C', 0, 1, 0, 2],
      [4, 'A', 'F:B', 500, 0, 35, 0],
    ],
    countries: [
      [2, 'A', 'F:C', { naval: 110, convoy: 35, ship_count: 3 }],
      [3, 'A', 'F:C', { unpriced_naval: 2, ship_count: 2 }],
      [4, 'A', 'F:B', { naval: 30, ship_count: 1 }],
      [7, 'A', 'F:B', { unpriced_naval: 1 }],
    ],
  }
  expect(mainCurves).toEqual([
    'est_mil_ic',
    'soldiers',
    'owned_ground_ic',
    'owned_aircraft',
    'owned_naval_ic',
    'observed_casualties',
    'loss_ground_ic',
    'loss_aircraft',
    'loss_naval_ic',
  ])
  const world = new CountryLosses(meta, series, ledger, plan, navy)
  expect(world.shipsLost('F:A')).toEqual([0, 3, 5, 5, 5, 5, 0, 0])
  expect(world.shipsLost('F:B')).toEqual([0, 0, 0, 1, 1, 1, null, null])
  expect(world.shipsLost('A')).toEqual([0, 3, 5, 6, 6, 6, null, null])
  expect(world.value('F:A', 'owned_naval_ic', 1)).toBe(320)
  expect(world.value('F:A', navalCoverage('owned_naval_ic')!, 1)).toBe(1)
  expect(world.value('F:A', 'owned_naval_ic', 2)).toBeNull()
  expect(world.value('F:A', 'owned_convoy_ic', 2)).toBeNull()
  expect(world.value('F:A', 'owned_naval_ic', 3)).toBe(0)
  expect(world.value('F:B', 'owned_naval_ic', 3)).toBe(500)
  expect(world.value('F:B', 'owned_convoy_ic', 3)).toBe(35)
  expect(world.value('F:A', 'loss_naval_ic', 5)).toBe(110)
  expect(world.value('F:A', 'loss_convoy_ic', 5)).toBe(35)
  expect(world.value('F:A', navalCoverage('loss_naval_ic')!, 5)).toBe(2)
  expect(world.value('F:B', 'loss_naval_ic', 5)).toBe(30)
  expect(world.value('A', 'loss_naval_ic', 5)).toBe(140)
  expect(world.value('A', 'week_naval_ic', 4)).toBe(140)
  expect(world.value('A', 'week_naval_ic', 5)).toBe(30)
  expect(world.value('A', 'week_convoy_ic', 5)).toBe(0)
  expect(world.value('A', 'loss_naval_ic', 7)).toBeNull()
  expect(world.value('A', 'loss_total_ic', 5)).toBe(25)
  const factions = new CountryLosses(meta, series, undefined, undefined, navy)
  expect(factions.value('F:C', 'loss_naval_ic', 5)).toBe(110)
  expect(factions.value('F:C', 'owned_naval_ic', 1)).toBe(320)
  expect(factions.value('F:B', 'loss_naval_ic', 5)).toBe(30)
  expect(factions.keys).not.toContain('loss_ground_ic')
  expect(new CountryLosses(meta, series, ledger).keys).not.toContain('owned_naval_ic')
  expect(unit('week_naval_ic')).toBe('IC')
  expect(unit('owned_unpriced_convoy')).toBe('шт.')
  expect(unit('loss_unpriced_naval_ic')).toBe('шт.')
  expect(inverse('owned_naval_ic')).toBe(false)
  expect(inverse('loss_naval_ic')).toBe(true)
  addFrontLosses(meta, series, ledger)
  expect(series.frontKeys).not.toContain('loss_naval_ic')
})
