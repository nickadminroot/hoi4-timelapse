import { expect, test } from '@playwright/test'
import { drawHonours, honoursPages, type HonourPage, type Honours } from '../movie/honours'
import { fmt } from '../src/data'
import { msg } from '../src/i18n'
import { contributionAt, contributionHistory } from '../movie/honourHistory'

function country(tag: string, values: Record<string, number>, score = 100) {
  return {
    tag,
    visible: true,
    player: true,
    gap: false,
    impact: 0.5,
    score,
    airDelta: null,
    history: [0.5],
    values,
  }
}

function page(rows: Honours['land']['rows'], air = false, size = 10) {
  const empty = { rows: [], total: {} }
  const table = { rows, total: {} }
  const report = { land: air ? empty : table, air: air ? table : null, flags: {} }
  return honoursPages(report, [1940], (name) => ({ name }), size).filter(
    (p) => p.air === air && p.mode === 'score',
  )
}

// Record real canvas labels, including the same branch used by the PNG sheets.
function labels(page: HonourPage, legend?: number) {
  const text: string[] = []
  const context = new Proxy(
    {},
    {
      get: (_, key) => (key === 'fillText' ? (label: string) => text.push(label) : () => {}),
    },
  ) as CanvasRenderingContext2D
  drawHonours(context, page, 9, legend)
  const index = text.indexOf(page.rows[0].name)
  return { text, cells: text.slice(index + 1, index + (page.air ? 8 : 7)) }
}

test('every efficiency header shows the formula and only land applies a signed air delta', () => {
  const rows = [country('A', {}, 111), country('B', {}, 92)]
  for (const air of [false, true]) {
    const amount = air ? 'вклад' : 'урон'
    for (const sheet of page(rows, air, 1)) {
      for (const legend of [undefined, 0]) {
        const { text } = labels(sheet, legend)
        expect(text).toEqual(
          expect.arrayContaining([
            air ? 'Индекс = 100 ×' : 'Балл = 100 ×',
            '0,65 ×',
            `${amount} + потери`,
            '0,35 ×',
            `${amount} + силы`,
          ]),
        )
        expect(text.filter((t) => t === `2 × ${amount}`)).toHaveLength(2)
        if (air) {
          expect(text.join(' ')).toContain('самолёто-суток')
          expect(text.join(' ')).not.toContain('Δ')
        } else {
          expect(text.join(' ')).toContain('Индекс = среднее баллов по людям и технике (IC) + Δ воздух')
          expect(text.join(' ')).not.toContain('В дробях')
        }
      }
    }
  }
  expect(labels(syntheticImpact()).text).not.toContain('0,65 ×')
})

test('average army shows personnel and field equipment IC alongside unadjusted loss values', () => {
  const first = country(
    'A',
    {
      days: 2,
      soldierDays: 50,
      unitDays: 66,
      icDays: 920,
      men: 4,
      units: 5,
      ic: 610,
      menLost: 7,
      unitsLost: 8,
      unitsLostGap: 1,
      icLost: 749.95,
      adjustedIc: 713,
      adjustedIcLost: 888,
    },
    150,
  )
  const second = country('B', { units: 500, ic: 350 }, 110)
  const pages = page([second, first], false, 1)
  expect(pages.map((p) => p.rows[0].tag)).toEqual(['A', 'B'])
  for (const legend of [undefined, 0]) {
    const { text, cells } = labels(pages[0], legend)
    expect(cells).toEqual(['25', '460', '4', '610', '7', '750'])
    expect(text).not.toContain(msg.lossesUnits)
    expect(text.filter((s) => s === 'IC')).toHaveLength(3)
  }
})

test('old IC-only rows, missing values, lower bounds and explicit zeros stay distinct', () => {
  const [legacy] = page([country('A', { days: 2, icDays: 4000, ic: 500, icLost: 99, men: 0 })])
  expect(labels(legacy).cells).toEqual(['—', fmt(2000), '0', '500', '—', '99'])
  const [partial] = page([country('A', { icLost: 12.99, unpricedLoss: 1, menLost: 17, ic: 0.1 })])
  expect(labels(partial).text.join(' ')).not.toContain('В журналах есть пропуски.')
  expect(labels(partial, 0).text.join(' ')).toContain('В журналах есть пропуски.')
  expect(labels(partial).cells).toEqual(['—', '—', '—', '0,1', '17', '12'])
  const [incompleteArmy] = page([country('A', { unitDays: 33, days: 2, unitDaysGap: 1 })])
  expect(labels(incompleteArmy).cells[1]).toBe('—')
  for (const [values, expected] of [
    [{ days: 2, icDays: 0 }, '0'],
    [{ days: 0, icDays: 50 }, '—'],
    [{ days: 2, icDays: 50, unpricedDays: 1 }, '—'],
    [{ days: 2, icDays: 50, unitDaysGap: 1 }, '25'],
  ] as const) {
    const [sheet] = page([country('A', values)])
    expect(labels(sheet).cells[1]).toBe(expected)
    const png = labels(sheet, 0)
    expect(png.cells[1]).toBe(expected)
    expect(png.text.join(' ').includes('В журналах есть пропуски.')).toBe('unpricedDays' in values)
  }
})

test('aviation keeps damage in the original units and never fills missing history with zeros', () => {
  const row = country('A', {
    days: 2,
    planeDays: 48,
    kills: 10,
    lost: 4,
    ic: 510,
    icLost: 86,
    divisions: 2,
    buildings: 0,
    ships: 1,
    trucks: 3,
    trains: 4,
    railway_guns: 5,
  })
  expect(labels(page([row], true)[0]).cells).toEqual(['24', '510', '86', '2', '0', '1', '12'])
  expect(labels(page([{ ...row, gap: true }], true)[0]).cells).toEqual([
    '24',
    '510',
    '86',
    '2',
    '—',
    '1',
    '12',
  ])
  const { text } = labels(page([row], true)[0], 0)
  expect(text).toEqual(expect.arrayContaining(['Сбито, IC', 'Потеряно, IC']))
  const old = country('B', { kills: 10, lost: 4, units: 11, unitsLost: 13 })
  expect(labels(page([old], true)[0]).cells).toEqual(Array(7).fill('—'))
  expect(labels(page([old])[0]).cells).toEqual(Array(6).fill('—'))
})

test('only partial air scores carry the asterisk and key in the film and the PNG', () => {
  const partial = { ...country('A', {}, 115.4), gap: true }
  const full = country('B', {}, 90)
  const absent = { ...country('C', {}), gap: true, score: null }
  const sheets = page([full, absent, partial], true, 1)
  expect(sheets.map((sheet) => sheet.rows[0].tag)).toEqual(['A', 'B', 'C'])
  for (const legend of [undefined, 0]) {
    const [first, second, third] = sheets.map((sheet) => labels(sheet, legend).text)
    expect(first).toContain('115,4')
    expect(first).toContain('*')
    expect(first.join(' ')).toContain('* Индекс по неполным данным')
    for (const text of [second, third]) expect(text.join(' ')).not.toContain('*')
    const mixed = labels(page([partial, full, absent], true)[0], legend).text
    expect(mixed.filter((label) => label === '*')).toHaveLength(1)
  }
})

const hour = 6940 * 365 * 24
const at = (fraction: number) => 0.45 + 7.6 * fraction
function syntheticImpact() {
  const source = (tag: string, player: boolean, visible: boolean, increments: [number, number][]) => {
    const impact = increments.reduce((sum, [, amount]) => sum + amount, 0)
    return { ...country(tag, {}), player, impact, history: [impact], visible, increments }
  }
  // B leads early, then A passes B. Two hidden countries remain in the
  // denominator, grouped under the same residual sector at every instant.
  const rows = [
    source('A', true, true, [[4, 0.55]]),
    source('B', false, true, [[1, 0.25]]),
    source('C', true, false, [
      [1, 0.05],
      [2, 0.05],
    ]),
    source('D', false, false, [[4, 0.1]]),
  ]
  const h = {
    land: { rows, total: {} },
    air: null,
    flags: {},
    hours: [0, 24, 24, 48, 96].map((t) => hour + t),
  }
  return honoursPages(h, [1940], (name) => ({ name }))[0]
}

test('all curves, players, hidden flags and country ranks use a single game clock', () => {
  const { trend } = syntheticImpact()
  expect(trend!.dated).toBeTruthy()
  const blank = contributionAt(trend!, 0)
  expect(blank.shares).toEqual([null, null, null])
  expect(blank.playerShare).toBeNull()
  const early = contributionAt(trend!, at(0.25))
  expect(early.i).toBe(2)
  expect(early.values).toEqual([0, 0.25, 0.1])
  expect(early.playerShare).toBe(0)
  expect(early.shares[1]).toBeCloseTo(0.25 / 0.35)
  expect(early.ranks).toEqual([1, 0, 2])
  expect(contributionAt(trend!, at(0.45)).values).toEqual(early.values)
  const later = contributionAt(trend!, at(0.75))
  expect(later.values[0]).toBeCloseTo(0.275)
  expect(later.total).toBeCloseTo(0.675)
  expect(later.playerShare).toBeCloseTo(0.275 / 0.675)
  expect(later.interpolated).toBeTruthy()
  expect(later.ranks[0]).toBeGreaterThan(0)
  expect(later.ranks[0]).toBeLessThan(1)
  for (let j = 1; j <= 100; j++) {
    const { total, shares, values, playerShare } = contributionAt(trend!, at(j / 100))
    expect(shares.reduce<number>((sum, v) => sum + v!, 0)).toBeCloseTo(1)
    expect(playerShare).toBeCloseTo(values[0] / total)
  }
  const final = contributionAt(trend!, Infinity)
  expect(final.shares).toEqual([0.55, 0.25, 0.2])
  expect(final.ranks).toEqual([0, 1, 2])
  expect(contributionAt(trend!, at(0.25))).toEqual(early)
})

test('canvas shows the current share for the ring, centre and table and the final distribution for sheets', () => {
  const page = syntheticImpact()
  function draw(time: number, legend?: number) {
    const cells = new Map<number, string[]>()
    const arcs: number[] = []
    const context = new Proxy(
      {},
      {
        get: (_, key) =>
          key === 'fillText'
            ? (label: string, x: number) => cells.set(x, [...(cells.get(x) ?? []), label])
            : key === 'arc'
              ? (x: number, _y: number, r: number, start: number, end: number) => {
                  if (x === 401 && r === 272) arcs.push((end - start) / (2 * Math.PI))
                }
              : () => {},
      },
    ) as CanvasRenderingContext2D
    drawHonours(context, page, time, legend)
    return { centre: cells.get(401)?.at(-1), table: cells.get(1146)?.slice(1), arcs }
  }
  const frame = draw(at(0.75))
  expect(frame.centre).toEqual(frame.table?.[0])
  expect(frame.arcs[1]).toBeCloseTo(0.275 / 0.675, 2)
  const sheet = draw(10, 0)
  expect(sheet.centre).toBe('55%')
  expect(sheet.table).toEqual(['55%', '25%', '20%'])
  expect(sheet).toEqual(draw(Infinity))
  expect(sheet).toEqual(draw(9))
})

test('legacy honours replay only observed year-end totals without fabricating intermediate dates', () => {
  const rows = [{ ...country('A', {}), impact: 1, history: [0.1, 0.9] }]
  const [page] = honoursPages({ land: { rows, total: {} }, air: null, flags: {} }, [1939, 1940], (name) => ({
    name,
  }))
  const current = contributionAt(page.trend!, at(0.7))
  expect(current.values).toEqual([0.1])
  expect(current.date).toBe('1939')
  expect(current.interpolated).toBeFalsy()
  expect(contributionAt(page.trend!, Infinity).values).toEqual([1])
})

test('air lines plot replacement IC and reject legacy counts, including hidden countries', () => {
  const row = (tag: string, cost?: number) => ({
    ...country(tag, { kills: 9 }),
    visible: tag === 'A',
    increments: [[1, 0.5] as [number, number]],
    events: [[1, 9] as [number, number]],
    icEvents: cost == null ? undefined : [[1, cost] as [number, number]],
  })
  function graph(rows: Honours['land']['rows']) {
    const h = { land: { rows: [], total: {} }, air: { rows, total: {} }, flags: {}, hours: [hour, hour + 24] }
    return honoursPages(h, [1940], (name) => ({ name })).find((p) => p.air && p.mode === 'impact')!
  }
  const page = graph([row('A', 210), row('B', 50)])
  expect(contributionAt(page.trend!, Infinity).amounts).toEqual([210, 50])
  expect(contributionAt(page.trend!, Infinity).counts).toEqual([9, 9])
  expect(page.trend!.clock).toEqual([hour + 24])
  expect(contributionAt(page.trend!, at(0.5)).counts).toEqual([9, 9])
  expect(contributionAt(page.trend!, at(0.5)).amounts).toEqual([210, 50])
  expect(labels(page, 0).text).toContain('СБИТО САМОЛЁТОВ, IC')
  expect(graph([row('A'), row('B')]).trend!.peak).toBe(0)
})

test('air chart clips at first priced loss while carrying earlier contributions and aircraft counts', () => {
  const values = contributionHistory(
    [
      {
        tag: 'A',
        impact: 1,
        history: [1],
        player: true,
        increments: [
          [1, 0.25],
          [4, 0.75],
        ],
        events: [
          [1, 2],
          [2, 4],
          [4, 10],
        ],
        icEvents: [
          [2, 100],
          [4, 300],
        ],
      },
    ],
    [1940],
    [hour, hour + 24, hour + 48, hour + 72, hour + 96],
    [],
    true,
  )
  expect(values.clock).toEqual([hour + 48, hour + 72, hour + 96])
  const start = contributionAt(values, 0)
  expect(start.values).toEqual([0.25])
  expect(start.counts).toEqual([6])
  expect(start.amounts).toEqual([100])
  expect(contributionAt(values, at(0.5)).amounts).toEqual([100])
  expect(contributionAt(values, Infinity).amounts).toEqual([400])
})
