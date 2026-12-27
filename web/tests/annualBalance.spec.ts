import { expect, test } from '@playwright/test'
import {
  activeYears,
  annualBalance,
  annualGeometry,
  balanceBands,
  balanceText,
  reading,
  signed,
  type Annual,
} from '../movie/annualBalance'
import type { Column, Totals } from '../movie/finaleData'
import type { Replay } from '../src/data'
import type { Scene } from '../movie/scene'
import { callout, type LabelBox } from '../movie/bandLabels'
import { contributions, type Spread } from '../movie/contributions'
import { paperSize } from '../movie/sheets'

function column(...parts: [string, number, number][]): Column {
  return {
    value: parts.reduce((sum, [, ic]) => sum + ic, 0),
    lower: false,
    units: { value: parts.reduce((sum, [, , n]) => sum + n, 0) },
    bands: parts.map(([key, amount, n]) => ({ key, amount, units: { value: n } })),
  }
}
const chart = (made: Column, lost: Column): Annual => ({
  metric: 'navalProduction',
  columns: [[made, column()]],
  totals: [made, column()],
  losses: { columns: [[lost, column()]], totals: [lost, column()] },
})

test('output, losses and both sides of a zero net all use one vertical IC scale', () => {
  const view = chart(column(['cruiser', 120, 2]), column(['escort', 120, 7]))
  const { changes, scale, base, divider, balanceBase } = annualGeometry(view, 10, 1090, 120)
  const { net, gain, deficit } = changes[0][0]
  expect(net).toBe(0)
  expect(gain.bands).toEqual([{ key: 'cruiser', amount: 120, units: { value: 2 } }])
  expect(deficit.bands).toEqual([{ key: 'escort', amount: 120, units: { value: -7 } }])
  expect(scale).toBe(2)
  expect([base - 10, divider - base, balanceBase - divider - 120, 1090 - balanceBase]).toEqual([
    240, 240, 240, 240,
  ])
  const same = annualGeometry(chart(column(['convoy', 200, 10]), column()), 100, 1100, 100)
  expect(same.base - 100).toBe(same.balanceBase - same.divider - 100)
  expect(same.changes[0][0].gain.value).toBe(200)
})

test('ship type, sign of units and sign of cost are independent and convoy debits count once', () => {
  const made = column(['submarine', 40, 1], ['submarine', 40, 1], ['convoy', 80, 16])
  const lost = column(['submarine', 70, 3], ['convoy', 100, 20], ['cruiser', 30, 1])
  const { net, gain, deficit } = balanceBands(made, lost, 'navalProduction')
  expect(net).toBe(-40)
  expect(gain.bands).toEqual([{ key: 'submarine', amount: 10, units: { value: -1 } }])
  expect(deficit.bands.map((b) => [b.key, b.amount, b.units?.value])).toEqual([
    ['cruiser', 30, -1],
    ['convoy', 20, -4],
  ])
  expect(balanceText(reading(made, 'navalProduction'), reading(lost, 'navalProduction'))).toBe('−6')
  expect(balanceText(reading(made, 'production'), reading(lost, 'production'))).toBe('−40')
})

test('missing cost, missing count and incomplete classification never create a spurious category', () => {
  const made = column(['air', 100, 2]),
    lost = column(['tanks', 30, 1])
  expect(balanceBands(made, { ...lost, value: null }, 'production').net).toBeNull()
  expect(balanceBands(made, { ...lost, bands: [] }, 'production').gain).toEqual({
    value: 70,
    lower: false,
    bands: [],
  })
  expect(balanceText({ value: null }, { value: 1 })).toBe('—')
  expect(balanceText({ value: 8, estimated: true }, { value: 3, lower: true })).toBe('+5')
  expect(signed(-0.1)).toBe('0')
  const unknownUnits = balanceBands({ ...made, bands: [{ key: 'air', amount: 100 }] }, lost, 'production')
  expect(unknownUnits.gain.bands[0].units?.value).toBeNull()
  expect(annualGeometry(chart(column(), column()), 50, 950, 100).scale).toBeGreaterThan(0)
})

test('pair air models at the finest shared resolution independently per camp', () => {
  const record = (value: number, units: number) => ({
    1940: { value, units, lower: false, unitsLower: false },
  })
  const side = {
    production: { air: { 1940: 180 } },
    productionTypes: {
      air: { heavy_fighter: { 1940: 40 }, fighter: { 1940: 80 }, tac_bomber: { 1940: 60 } },
    },
    units: {
      production: { air: { 1940: 4 } },
      productionTypes: { air: { heavy_fighter: { 1940: 1 }, fighter: { 1940: 2 }, tac_bomber: { 1940: 1 } } },
    },
    aircraft: { fighter: { 1940: 1 }, bomber: { 1940: 1 } },
    aircraftIC: { fighter: { 1940: 40 }, bomber: { 1940: 60 } },
    airGaps: [],
  }
  const stats = {
    years: [1940],
    ends: [2],
    sides: {
      'F:A': { ...side, airLossTypes: { fighter_unspecified: record(40, 1), bomber: record(60, 1) } },
      'F:B': { ...side, airLossTypes: { heavy_fighter: record(40, 1), nav_bomber: record(60, 1) } },
    },
  } as unknown as Totals
  const annual = annualBalance({} as Replay, { from: 1 } as Scene, stats, 'aircraftProduction')
  expect(annual.columns[0].map((r) => r.bands.map((b) => b.key))).toEqual([
    ['fighter', 'bomber'],
    ['fighter', 'heavy_fighter', 'tac_bomber'],
  ])
  const [a, b] = annualGeometry(annual, 0, 600, 120).changes[0]
  expect(a.gain.bands).toEqual([{ key: 'fighter', amount: 80, units: { value: 2 } }])
  expect(a.deficit.value).toBe(0)
  expect(b.deficit.bands).toEqual([{ key: 'nav_bomber', amount: 60, units: { value: -1 } }])
  expect(a.net).toBe(b.net)
})

test('external component labels respect both neighbours and previously placed labels', () => {
  const blocked: LabelBox[] = [{ top: 1, bottom: 81, left: 0, right: 99 }]
  const part = { edge: 150, side: 'F:A' as const, center: 40, text: '35', size: 15 }
  expect(callout(part, 55, blocked, 0, 500)).toBeUndefined()
  expect(callout(part, 20, blocked, 0, 500)?.x).toBeLessThan(part.edge)
  expect(callout(part, 20, blocked, 0, 500)).toBeUndefined()
  expect(callout({ ...part, edge: 22, center: 150 }, 20, blocked, 0, 500)).toBeUndefined()
})

test('one dated observation drives cost lines, unit labels and current rank even on repeated game dates', () => {
  const page = { kind: 'countries', rows: ['AA', 'BB', 'rest'].map((key) => ({ key })) } as Spread
  const track = contributions(
    {
      deliveries: [
        [1, 'AA', 'air', 'cas', 200, 1, 0],
        [2, 'BB', 'air', 'cas', 80, 2, 0],
        [2, 'CC', 'air', 'fighter', 40, 1, 0],
        [3, 'BB', 'air', 'cas', 320, 8, 0],
        [3, 'DD', 'air', 'fighter', 20, 4, 0],
      ],
      battles: [],
    },
    [0, 10, 10, 30],
    page,
  )
  const middle = track.at(1 / 3)
  expect(middle.value).toBe(320)
  expect(middle.amount.value).toBe(4)
  expect(track.lines.map(({ row }) => row.key)).toEqual(['BB', 'AA', 'rest'])
  expect(track.lines.map(({ path }) => middle.read(path))).toEqual([80, 200, 40])
  expect(track.lines[2].path[3]).toBe(60)
  expect(track.at(2 / 3).amount.value).toBe(10)
  expect(track.at(1).ranks).toEqual([1, 0, 2])
  expect(track.at(1).value).toBe(660)
  expect(track.at(1).amount.value).toBe(16)
  expect(track.at(1 / 3).ranks).toEqual([0, 1, 2])
})

test('typed lines use the same IC as the sector, even when delivery counts reverse the ranking', () => {
  const row = (key: string, color: string) => ({ key, color, parts: {}, name: key, value: 0 })
  const groups: Spread = {
    kind: 'groups',
    unit: 'units',
    title: 'Types',
    rows: [row('tanks', '#964'), row('air', '#278'), row('general', '#983')],
  }
  const log: Parameters<typeof contributions>[0] = {
    deliveries: [
      [1, 'AA', 'tanks', 'medium', 500, 2, 0],
      [1, 'BB', 'tanks', 'medium', 400, 6, 0],
      [1, 'BB', 'air', 'medium', 70, 4, 0],
      [2, 'AA', 'tanks', 'artillery', 350, 12, 0],
      [2, 'AA', 'tanks', 'light', 50, 5, 0],
      [2, 'BB', 'tanks', 'aa', 15, 1, 0],
      [2, 'CC', 'general', 'infantry', 400, 100, 0],
    ],
    battles: [],
  }
  const types = contributions(log, [0, 12, 24], groups)
  expect(types.lines.map(({ row, path }) => [row.key, row.color, ...path])).toEqual([
    ['tanks', '#964', 0, 900, 1315],
    ['general', '#983', 0, 0, 400],
    ['air', '#278', 0, 70, 70],
  ])
  expect(types.plots.map((plot) => plot.axis.max)).toEqual([1600])
  const gear = contributions(log, [0, 12, 24], {
    kind: 'detail',
    group: groups.rows[0],
    unit: 'units',
    title: 'Tanks',
    rows: [row('medium', '#964'), row('spg', '#278'), row('rest', '#584')],
  })
  expect(gear.lines.map(({ row, path }) => [row.key, ...path])).toEqual([
    ['medium', 0, 900, 900],
    ['spg', 0, 0, 350],
    ['rest', 0, 0, 65],
  ])
  expect(gear.plots).toHaveLength(1)
  for (const trend of [types, gear])
    for (const t of [0, 0.5, 0.75, 1, 0.25]) {
      const moment = trend.at(t)
      for (const { row, path } of trend.lines) {
        const entry = moment.rows.find((x) => x.key === row.key)!
        expect(moment.read(path)).toBe(entry.value)
        expect(row.color).toBe(entry.color)
      }
    }
  expect(gear.at(1).rows.map((row) => row.units.value)).toEqual([8, 12, 6])
  expect(gear.at(1).rows[0].parts).toEqual({ AA: 500, BB: 400 })
})

test('only a large IC gap can split the scale, including production with no deliveries', () => {
  const rows = ['tanks', 'air', 'general'].map((key) => ({
    key,
    color: '#123',
    parts: {},
    name: key,
    value: 0,
  }))
  const actual = contributions(
    {
      deliveries: [
        [1, 'AA', 'tanks', 'medium', 50, 125000, 0],
        [2, 'AA', 'air', 'fighter', 40, 43000, 0],
        [2, 'AA', 'general', 'infantry', 450, 0, 2],
      ],
      battles: [],
    },
    [0, 12, 24],
    { kind: 'groups', unit: 'units', title: 'Types', rows },
  )
  expect(actual.plots.map((p) => p.lines.map((l) => l.row.key))).toEqual([['general'], ['tanks', 'air']])
  expect(actual.plots.map((p) => p.axis.ticks[0])).toEqual([0, 0])
  expect(actual.plots.map((p) => p.axis.max)).toEqual([500, 60])
  expect(actual.at(1).rows[2].units.value).toBeNull()
  expect(actual.plots[0].lines[0].path[2]).toBe(450)
  expect(actual.at(0.5).read(actual.plots[0].lines[0].path)).toBe(0)
})

test('the annual rim and columns follow the dated IC through New Year, including grouped countries', () => {
  const clock = 6941 * 8760
  const page: Spread = {
    kind: 'years',
    unit: 'IC',
    title: 'Output',
    rows: [
      { key: 'AA', name: 'A', color: '#123', value: 120, parts: { 1940: 30, 1941: 90 } },
      { key: 'rest', name: 'Other', color: '#345', value: 48, parts: { 1940: 12, 1941: 36 } },
    ],
  }
  const trend = contributions(
    {
      deliveries: [
        [1, 'AA', 'air', 'cas', 120, 2, 0],
        [1, 'BB', 'air', 'cas', 36, 1, 0],
        [1, 'CC', 'general', 'infantry', 12, 99, 0],
      ],
      battles: [],
    },
    [clock - 24, clock + 72],
    page,
  )
  const annual = (t: number) => trend.at(t).rows.map((row) => row.parts)
  expect(annual(0.25)).toEqual([
    { 1940: 30, 1941: 0 },
    { 1940: 12, 1941: 0 },
  ])
  expect(annual(0.5)).toEqual([
    { 1940: 30, 1941: 30 },
    { 1940: 12, 1941: 12 },
  ])
  expect(annual(1)).toEqual(page.rows.map((row) => row.parts))
  expect(trend.at(1).value).toBe(168)
  expect(annual(0)).toEqual([
    { 1940: 0, 1941: 0 },
    { 1940: 0, 1941: 0 },
  ])
})

test('one export density for both dimensions with a cap on large panels', () => {
  expect(paperSize({ width: 1920, height: 1640 }, 2)).toEqual({ width: 3840, height: 3280, scale: 2 })
  const paper = paperSize({ width: 3840, height: 10800 }, 2)
  expect(paper.height).toBeLessThanOrEqual(16000)
  expect(paper.width / paper.height).toBeCloseTo(3840 / 10800, 3)
  expect(paper.width * paper.height).toBeLessThan(48_020_000)
})

test('clip leading empty years only, keeping both halves of the balance on the same calendar', () => {
  const empty = column(),
    lost = column(['air', 81, 4]),
    made = column(['air', 100, 5])
  const full = chart(made, lost)
  full.columns = [
    [empty, empty],
    [empty, empty],
    [empty, empty],
    [made, empty],
  ]
  full.losses!.columns = [
    [empty, empty],
    [empty, lost],
    [empty, empty],
    [empty, empty],
  ]
  const reduced = activeYears(full)
  expect(reduced.offset).toBe(1)
  expect(reduced.chart.columns).toEqual(full.columns.slice(1))
  expect(reduced.chart.losses!.columns).toEqual(full.losses!.columns.slice(1))
  expect(reduced.chart.totals).toBe(full.totals)
  expect(activeYears(chart(empty, empty)).offset).toBe(0)
})

test('first loss on this chart determines its start, even if an unrelated country lost men earlier', () => {
  const page = { kind: 'lost', rows: ['AA', 'BB'].map((key) => ({ key })) } as Spread
  const trend = contributions(
    {
      deliveries: [],
      battles: [
        [1, 'lost', 'CC', 'EE', 90],
        [2, 'lost', 'BB', 'CC', 3],
        [3, 'lost', 'AA', 'DD', 2],
        [5, 'lost', 'AA', 'CC', 10],
      ],
    },
    [0, 10, 20, 20, 30, 40],
    page,
  )
  expect(trend.clock).toEqual([20, 20, 30, 40])
  expect(trend.at(0).value).toBe(5)
  expect(trend.at(0.5).value).toBe(5)
  expect(trend.at(1).rows[0].parts).toEqual({ CC: 10, DD: 2 })
  expect(trend.at(1).value).toBe(15)
})
