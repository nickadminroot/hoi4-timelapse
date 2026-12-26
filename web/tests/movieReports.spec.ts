import { industryBars, industryHeight } from '../movie/industryPage'
import { deficitRows } from '../movie/resourcePage'
import { expect, test } from '@playwright/test'
import type { Replay } from '../src/data'
import { facts, layout, selectedSeries, statGroups } from '../movie/designPage'
import type { DesignSeries, DesignStage, FormationGroup } from '../src/designData'
import { affectedCountries, coverage, ratioText, sample } from '../movie/economyPage'
import type { EconomyData, ResourceSeries } from '../movie/economyData'
import { comparison, type Totals } from '../movie/finaleData'
import type { Scene } from '../movie/scene'

const resource = (demand: number, supplied: number, mil: number | null) =>
  ({ totals: { demand, supplied, missing: demand - supplied, mil, dock: null } }) as ResourceSeries

test('shortage totals count affected factories once, separately from energy and absent demand', () => {
  expect(coverage(resource(0, 0, 0))).toBeNull()
  expect(ratioText(coverage(resource(10000, 9999, 1)))).toBe('>99,9%')
  expect(sample([1, null, 12, 14], 1, 0.5)).toBeNull()
  expect(sample([1, null, 12, 14], 2, 0.5)).toEqual(13)
  const country = {
    resources: { steel: resource(100, 70, 3), energy: resource(500, 0, null), rubber: resource(32, 12, 2) },
    totals: { shortMil: 3, shortDock: 1 },
  }
  const s = { countries: { AA: country }, leaders: { shortages: ['AA'] } }
  const data = {
    hours: [1, 13, 13, 49],
    resources: { steel: { ru: 'Сталь' } },
    sides: { 'F:A': s },
  } as unknown as EconomyData
  expect(affectedCountries(data, 'F:A')).toEqual([{ tag: 'AA', name: 'Сталь', ratio: 0.7, affected: 2 }])
})

test('the fleet report separates dockyard work, convoy construction and confirmed losses with gaps', () => {
  const output = {
    value: 45,
    estimated: true,
    lower: false,
    classes: { convoy: 10, destroyer: 5, heavy_cruiser: 10, light_cruiser: 12, unknown_mod: 8 },
  }
  const lost = { value: 23, lower: true, classes: { battleship: 23 } }
  const side = {
    output: { annual: { 1940: output, 1941: { ...output, classes: {}, value: 0 } } },
    lost: { annual: { 1940: lost } },
  }
  const totals = {
    years: [1940, 1941],
    ends: [10, 11],
    naval: { 'F:A': side, 'F:B': side },
  } as unknown as Totals
  const report = (key: 'navalLoss' | 'navalProduction') =>
    comparison({} as Replay, { from: 1 } as Scene, totals, key)
  const work = report('navalProduction')
  expect(work.columns[0][0].bands).toEqual([
    { key: 'cruiser', amount: 22 },
    { key: 'escort', amount: 5 },
    { key: 'convoy', amount: 10 },
    { key: 'other', amount: 8 },
  ])
  expect(work.totals[0]).toEqual({
    value: 45,
    estimated: true,
    lower: false,
    units: { value: null, estimated: false, lower: true },
  })
  const losses = report('navalLoss')
  expect(losses.columns[1][0].value).toBeNull()
  expect(losses.totals[1]).toEqual({
    value: 23,
    lower: true,
    units: { value: null, estimated: false, lower: true },
  })
  expect(losses.columns[0][0].bands).toEqual([{ key: 'capitalShip', amount: 23 }])
})

test('designer cells preserve coordinates, known empty positions and gaps outside known rules', () => {
  const grid: FormationGroup = {
    width: 5,
    height: 5,
    cells: [{ x: 1, y: 3, type: 'infantry', label: 'Infantry' }],
  }
  const line = layout(grid)
  expect(line.cells).toHaveLength(25)
  expect(line.cells[16].unit).toEqual(grid.cells[0])
  expect(line.cells[0]).toMatchObject({ x: 0, y: 0, visible: true, unit: undefined })
  expect(layout({ ...grid, width: null }).cells.filter((c) => c.visible)).toHaveLength(1)
})

test('designer columns use their own keys and do not infer zero from unknown values', () => {
  const price = { key: 'cost', label: 'Цена', unit: 'IC', value: 4.25 }
  const series = [
    {
      id: 'blue',
      kind: 'tank',
      stages: [
        { stats: [price] },
        {
          stats: [
            { key: 'speed', label: 'Скорость', unit: 'км/ч', value: 5 },
            { ...price, value: 0 },
          ],
        },
      ],
    },
  ] as DesignSeries[]
  const designs = { series, picks: ['blue'] }
  expect(selectedSeries(designs)).toEqual(series)
  expect(() => selectedSeries(designs, ['blue', 'blue'])).toThrow(/Duplicate/)
  expect(() => selectedSeries(designs, ['removed'])).toThrow(/series/)
  expect(statGroups(series[0])[0].rows).toEqual([
    { label: 'Цена · IC', values: ['4,25', '0'] },
    { label: 'Скорость · км/ч', values: ['—', '5'] },
  ])
})

test('division comparison shows template limits and never substitutes current battle values', () => {
  const stage = (maxOrganisation: number | null) =>
    ({
      first: 3,
      effects: { frame: 3 },
      formation: {
        stats: {
          manpower: 900,
          hp: 45,
          maxOrganisation,
          people: 800,
          strength: 40,
          organisation: 12,
          softAttack: 76,
        },
      },
    }) as DesignStage
  const series = { kind: 'division', stages: [stage(52.5), stage(null)] } as DesignSeries
  expect(statGroups(series)).toEqual([
    {
      heading: 'Шаблон с бонусами',
      rows: [
        { label: 'Личный состав', values: ['900', '900'] },
        { label: 'Макс. прочность', values: ['45', '45'] },
        { label: 'Макс. организация', values: ['52,5', '—'] },
      ],
    },
    {
      heading: 'Снаряжение и бонусы · оценка',
      rows: [{ label: 'Против пехоты', values: ['76', '76'] }],
    },
  ])
})

test('designer shows completed units right after IC, before peak employment and combat', () => {
  const stage = {
    ic: 500,
    factories: 7,
    produced: 43,
    converted: 0,
    combat: 8,
  } as DesignStage
  const tank = { kind: 'tank' } as DesignSeries
  expect(facts(tank, stage)).toEqual([
    ['Выработка · IC', '≈ 500'],
    ['Выпущено · шт.', '43'],
    ['Заводы · пик', '7'],
    ['В боях · пик машин', '8'],
  ])
  expect(
    facts(tank, {
      ...stage,
      produced: 0,
      converted: 12,
      estimatedProduction: true,
    }).slice(1, 3),
  ).toEqual([
    ['Новых · шт.', '≈ 0'],
    ['Переделано · шт.', '≈ 12'],
  ])
  expect(facts({ ...tank, kind: 'air' }, { ...stage, produced: null })[1][1]).toBe('—')
  expect(facts({ ...tank, kind: 'ship' }, { ...stage, hulls: 0 })[1]).toEqual(['Построено · шт.', '0'])
  expect(facts({ ...tank, kind: 'division' }, stage)).toEqual([['Дивизии в боях', '8']])
})

test('industry bars retain small countries with a stable order and distinguish zero and missing years', () => {
  const year = (year: number, hours: number, civ: Record<string, number> | null) => ({
    year,
    hours,
    civ,
    mil: null,
    dock: null,
  })
  const bars = industryBars(
    [
      year(1940, 8760, { A: 26, B: 10, C: 0.3 }),
      year(1941, 3, { B: 32, A: 11 }),
      year(1942, 200, null),
      year(1943, 300, { A: 0 }),
    ],
    'civ',
  )
  expect(bars[0]?.parts.map((v) => v.tag)).toEqual(['A', 'B', 'C'])
  expect(bars[0]?.total).toBeCloseTo(36.3)
  expect(bars[1]?.parts.map((v) => v.tag)).toEqual(['A', 'B'])
  expect(bars[2]).toBeNull()
  expect(bars[3]).toEqual({ parts: [], total: 0 })
})

test('each raw material has a scale shared by both camps, including gaps and no shortfall', () => {
  const side = (n: number) => ({
    resources: { a: { missing: [null, 0, n] }, b: { missing: [0, 0, 0] } },
    balances: { oil: { missing: [0, 4, null] } },
  })
  const report = {
    sides: { 'F:A': side(2), 'F:B': side(3) },
    resources: { a: {}, b: {} },
    balances: { oil: {} },
  } as unknown as EconomyData
  expect(deficitRows(report).map(({ key, max, balance }) => [key, max, balance])).toEqual([
    ['a', 3, false],
    ['b', 0, false],
    ['oil', 4, true],
  ])
})

test('give every small country a flag and number outside a crowded annual column', () => {
  const parts = Array.from({ length: 39 }, (_, i) => ({ tag: String(i), i, value: 1 }))
  const h = industryHeight([{ parts, total: 39 }, null], 1000)
  expect(h - 25).toBeGreaterThanOrEqual((parts.length - 1) * 23)
  expect(industryHeight([{ parts: parts.slice(0, 10), total: 10 }], 1000)).toBe(422)
})
