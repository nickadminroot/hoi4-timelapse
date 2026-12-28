import { expect, test } from '@playwright/test'
import { chartScale } from '../src/chartWindow'
import type { Occurrence, Replay } from '../src/data'
import { mainCurves } from '../src/losses'
import {
  comparison,
  fronts,
  outputYears,
  producerBands,
  rank,
  register,
  subtypes,
  total,
  type Totals,
} from '../movie/finaleData'
import { alliancePlots, chartLabels } from '../movie/sidebar'
import {
  column,
  europe,
  H,
  insetAt,
  insetHeight,
  pacing,
  schedule,
  W,
  wrap,
  type Scene,
} from '../movie/scene'

const clock = [0, 24, 72, 96, 144, 192, 240, 288, 336]
const naval = {
  frame: 3,
  province: 44,
  episode: { type: 'naval', number: 8, end: 4, samples: [{ frame: 3, province: 44 }] },
} as Occurrence
const repo = {
  clock,
  prov: { 44: [44, 100, 200, 2] },
  meta: { tags: ['AAA'], events: [naval], frames: clock.map(() => ({ run: 1 })) },
  series: { fronts: { 15: { points: [[2], [3], [4]] } } },
} as unknown as Replay
const scene: Scene = {
  title: 'Европа',
  view: europe,
  legend: { 'F:A': 'Запад', 'F:B': 'Восток' },
  from: 1,
  to: 9,
  seconds: 28,
}
const view: [number, number, number] = [4800, 690, 1.25]

test('Europe keeps Baku in frame, the sidebar west of Ireland and all four losses under an inset', () => {
  const [x, y, z] = europe
  const project = (p: number) => W / 2 + (p - x) * z
  expect(project(3582)).toBeLessThan(W - 60)
  expect(project(3582)).toBeGreaterThan(W - 110)
  expect(project(2636)).toBeGreaterThan(column.x + column.width + 20)
  expect(H / 2 + (900 - y) * z).toBeLessThan(H - 30)
  expect(insetHeight).toBeLessThan(5 * column.step)
  expect(column.top + 9 * column.step).toBeLessThan(H)
})

test('pace is in game hours, with exact saves, a hold and a single European camera', () => {
  const at = pacing(clock, {
    ...scene,
    pace: [
      [0.25, 3],
      [0.5, 3],
    ],
  })
  expect([0, 0.125, 0.25, 0.36, 0.5, 0.75, 1].map(at)).toEqual([0, 36, 72, 72, 72, 204, 336])
  for (const plan of [
    { to: 10 },
    { from: 0 },
    {
      pace: [
        [0.5, 3],
        [0.4, 5],
      ],
    },
    {
      pace: [
        [0.5, 4],
        [0.7, 2],
      ],
    },
    { pace: [[0.5, 3.5]] },
  ]) {
    expect(() => pacing(clock, { ...scene, ...plan })).toThrow()
  }
})

test('a front opens and closes a single inset on its first and first absent save, even on seeking', () => {
  const timeline = schedule(repo, { ...scene, insets: [{ track: 15, view }] })
  expect(timeline.insets[0].start).toBeCloseTo(2)
  expect(timeline.insets[0].until).toBeCloseTo(12)
  expect(insetAt(timeline, 1.98)).toBeUndefined()
  expect(insetAt(timeline, 2.24)?.opacity).toBeCloseTo(0.5)
  expect(insetAt(timeline, 4)?.opacity).toBe(1)
  expect(insetAt(timeline, 11.76)?.opacity).toBeCloseTo(0.5)
  expect(insetAt(timeline, 12.05)).toBeUndefined()
  expect(insetAt(timeline, 4)?.cut.spec.view).toEqual(view)
  expect(timeline.clockAt(0.5)).toBe(168)
})

test('a naval result remains on its own map, using a single copy of the customised badge', () => {
  const event = 'sea-8-44-3'
  const t = schedule(repo, { ...scene, insets: [{ event, view, events: [{ key: event, hold: 4 }] }] })
  expect(t.events).toHaveLength(0)
  expect(t.insets[0].cues).toHaveLength(1)
  expect(t.insets[0].start).toBeCloseTo(6)
  expect(t.insets[0].until).toBeCloseTo(12)
  expect(insetAt(t, 11)?.opacity).toEqual(1)
  expect(insetAt(t, 12.1)).toBeUndefined()
  expect(schedule(repo, { ...scene, insets: [{ event, view }] }).insets[0].cues[0].e).toBe(naval)
})

test('director markers follow the save clock and never modify the battle journal', () => {
  const marker = {
    frame: 3,
    province: 44,
    tag: 'AAA',
    icon: 'plane' as const,
    text: 'На логистику',
  }
  const cue = { key: 'cue-air', marker, hold: 5 }
  const t = schedule(repo, {
    ...scene,
    pace: [
      [0.25, 3],
      [0.5, 3],
    ],
    events: [cue],
  })
  const event = t.events[0]
  expect(event.start).toBeCloseTo(7)
  expect(event.until).toBeCloseTo(12)
  expect(event.marker?.badge.rows).toEqual([[{ flags: ['AAA'] }, marker.text]])
  expect(event.e).toBeUndefined()
  expect(repo.meta.events).toEqual([naval])
  const inset = schedule(repo, {
    ...scene,
    insets: [{ event: cue.key, view, events: [cue] }],
  }).insets[0]
  expect(inset.start).toBeCloseTo(6)
  expect(inset.until).toBeCloseTo(11)
  for (const bad of [
    { frame: 10 },
    { province: 1 },
    { tag: 'XYZ' },
    { text: ' ' },
    { icon: 'constructor' as 'plane' },
  ]) {
    expect(() =>
      schedule(repo, {
        ...scene,
        events: [{ ...cue, marker: { ...marker, ...bad } }],
      }),
    ).toThrow(/marker/)
  }
  for (const bad of [{ key: 'sea-8-44-3' }, { hold: 0 }, { marker: { ...marker, frame: 9 } }]) {
    expect(() => schedule(repo, { ...scene, events: [{ ...cue, ...bad }] })).toThrow(/marker/)
  }
})

test('a continued engagement uses the held final save instead of disappearing at its timestamp', () => {
  const e = { ...naval, episode: { ...naval.episode, end: undefined, samples: [{ frame: 3 }, { frame: 9 }] } }
  const r = { ...repo, meta: { ...repo.meta, events: [e] } } as Replay
  const t = schedule(r, { ...scene, pace: [[0.7, 9]], events: [{ key: 'sea-8-44-3' }] })
  expect(t.events[0].until).toBe(28)
  expect(t.clockAt(0.9)).toBe(clock.at(-1))
})

test('reject accidental overlapping theatres, invalid triggers and late or duplicate cues', () => {
  const inset = { from: 2, to: 4, view }
  expect(() => schedule(repo, { ...scene, insets: [inset, { from: 3, to: 6, view }] })).toThrow(/Overlapping/)
  expect(() => schedule(repo, { ...scene, insets: [{ track: 31, view }] })).toThrow(/No front/)
  expect(() => schedule(repo, { ...scene, insets: [{ from: 2, to: 10, view }] })).toThrow(/interval/)
  expect(() =>
    schedule(repo, { ...scene, insets: [{ from: 5, to: 6, view, events: [{ key: 'sea-8-44-3' }] }] }),
  ).toThrow(/after/)
  expect(() =>
    schedule(repo, {
      ...scene,
      comments: [
        [3, 'Раз'],
        [3, 'Два'],
      ],
    }),
  ).toThrow(/timing/)
})

test('short commentary follows pacing, clears on its own and keeps short prepositions and numbers together', () => {
  const { captions } = schedule(repo, {
    ...scene,
    pace: [[0.5, 3]],
    comments: [
      [2, 'Рига', 15],
      [3, 'Минск'],
      [5, 'Баку', 3],
    ],
  })
  expect(captions[0].end).toBeCloseTo(14)
  expect(captions[1].start).toBeCloseTo(14)
  expect(captions[1].end).toBeCloseTo(17.75)
  expect(captions[2].end - captions[2].start).toBeCloseTo(3)
  expect(wrap('МП · нонхист\nМод\n12.01.2026\nСервер', 12, (s) => s.length)).toEqual([
    'МП · нонхист',
    'Мод',
    '12.01.2026',
    'Сервер',
  ])
  expect(() => wrap('A\nB\nC\nD\nE', 10, (s) => s.length)).toThrow(/Shorten/)
  expect(() => wrap('A\nToo wide', 5, (s) => s.length)).toThrow(/Shorten/)
  expect(wrap('AAA\nname_1234567', 10, (s) => s.length)).toEqual(['AAA', 'name_1234567'])
  expect(() => wrap('AAA\nname_12345678', 10, (s) => s.length)).toThrow(/Shorten/)
  const lines = wrap('Фронт в Карелии. 100 000 человек', 15, (s) => s.length)
  expect(lines.join(' ')).toContain('в\u00a0Карелии')
  expect(lines.join(' ')).toContain('100\u202f000')
  expect(() => wrap('А Б В Г Д Е Ж З И К Л М Н О П', 1, (s) => s.length)).toThrow(/Shorten/)
  expect(() => schedule(repo, { ...scene, comments: [[12, 'Минск']] })).toThrow(/outside/)
})

test('intro and result headings replace only the caption clock during a hold', () => {
  const cut: Scene = {
    ...scene,
    pace: [
      [0.25, 1],
      [0.75, 9],
    ],
    comments: [
      [1, 'Формат', 7, 0, 'Дата встречи'],
      [3, 'Надпись'],
      [9, 'Результат', 5, 2, 'Итог'],
    ],
  }
  const { captions, clockAt } = schedule(repo, cut)
  expect(captions.map((c) => c.heading)).toEqual(['Дата встречи', undefined, 'Итог'])
  expect(captions[2]).toMatchObject({ start: 23, end: 28 })
  expect(clockAt(0.1)).toBe(clock[0])
  expect(clockAt(0.9)).toBe(clock.at(-1))
  for (const bad of [' ', 'Две\nстроки'])
    expect(() => schedule(repo, { ...cut, comments: [[1, 'Текст', 4, 0, bad]] })).toThrow(/heading/)
})

test('film-second offsets move only the commentary, independently of both map speeds', () => {
  const cut: Scene = {
    ...scene,
    pace: [[0.25, 5]],
    events: [{ key: 'sea-8-44-3' }],
  }
  const original = schedule(repo, cut)
  const shifted = schedule(repo, {
    ...cut,
    comments: [
      [3, 'После боя', 2, 1.5],
      [3, 'Перед боем', 2, -1.5],
      [7, 'Следующий этап', 3, -1.5],
    ],
  })
  expect(shifted.captions.map((c) => c.text)).toEqual(['Перед боем', 'После боя', 'Следующий этап'])
  expect(shifted.captions[0].start).toBeCloseTo(2)
  expect(shifted.captions[1].start).toBeCloseTo(5)
  expect(shifted.captions[2].start).toBeCloseTo(16)
  expect(shifted.events[0].start).toBeCloseTo(3.5)
  expect(shifted.events).toEqual(original.events)
  for (let i = 0; i <= 28; i++)
    expect(shifted.clockAt(i / 28)).toBeCloseTo(i <= 7 ? (144 * i) / 7 : 144 + (192 * (i - 7)) / 21)
  for (const offset of [-4, 25, Infinity, NaN]) {
    expect(() => schedule(repo, { ...cut, comments: [[3, 'Проверка', 2, offset]] })).toThrow(/timing/)
  }
})

test('the nine alliance curves use the player fields, keep gaps, and never sum reserves twice', () => {
  const r = {
    clock,
    atIndex: (code: string, k: string, i: number) =>
      i === 2 ? null : mainCurves.indexOf(k) * 100 + (code === 'F:B' ? 50 : 0) + i,
  } as unknown as Replay
  const plots = alliancePlots(r, ['F:A', 'F:B'], chartScale())
  expect(plots.map((p) => p.key)).toEqual([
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
  expect(plots.map((p) => p.rows[0].values[1])).toEqual([1, 101, 201, 301, 401, 501, 601, 701, 801])
  expect(plots[6].rows[1].values.slice(0, 4)).toEqual([650, 651, null, 653])
  expect(plots[0].scale.mode).toBe('relative')
})

test('movie values follow the current dots, preserving series identity through a crossing and rewind', () => {
  const place = (a: number, b: number) => chartLabels([a, b], 0, 72).map(({ index, y }) => [index, y])
  const before = place(66, 6)
  expect(before).toEqual([
    [1, 6],
    [0, 66],
  ])
  expect(place(50.5, 18.25)).toEqual([
    [1, 18.25],
    [0, 50.5],
  ])
  expect(place(38, 34)).toEqual([
    [1, 25],
    [0, 47],
  ])
  expect(place(36, 36)).toEqual([
    [0, 25],
    [1, 47],
  ])
  expect(place(34, 38)).toEqual([
    [0, 25],
    [1, 47],
  ])
  expect(place(6, 66)).toEqual([
    [0, 6],
    [1, 66],
  ])
  expect(place(66, 6)).toEqual(before)
})

test('close chart labels share the available space without pushing the other labels out of the row', () => {
  const ys = (...points: (number | null)[]) => chartLabels(points, 0, 72).map((label) => label.y)
  expect(ys(51)).toEqual([51])
  expect(ys(5, 3, 58)).toEqual([0, 22, 58])
  expect(ys(70, 68, 69)).toEqual([28, 50, 72])
  expect(ys(33, 42, 36)).toEqual([15, 37, 59])
  expect(chartLabels([null, 10], 0, 72)).toEqual([
    { point: 10, index: 1, y: 10 },
    { point: null, index: 0, y: 72 },
  ])
})

test('one anchor per inset, one occurrence per film, and readable intervals', () => {
  const event = 'sea-8-44-3'
  expect(() => schedule(repo, { ...scene, insets: [{ view, from: 3, to: 4, event }] })).toThrow(/Choose/)
  expect(() => schedule(repo, { ...scene, insets: [{ view, event }], events: [{ key: event }] })).toThrow(
    /Duplicate/,
  )
  expect(() => schedule(repo, { ...scene, events: [{ key: event, hold: -1 }] })).toThrow(/duration/)
  expect(() => schedule(repo, { ...scene, insets: [{ view, from: 9, to: 9 }] })).toThrow(/end/)
  expect(() => schedule(repo, { ...scene, comments: [[9, 'Поздно']] })).toThrow(/timing/)
  const held = schedule(repo, { ...scene, pace: [[0.75, 9]], comments: [[9, 'Конец']] })
  expect(held.captions[0].start).toBeCloseTo(21)
})

test('the ring groups small countries without losing a year or a casualty-only member', () => {
  const output = { AA: { 1938: 40, 1939: 5 }, BB: { 1938: 10 }, CC: { 1938: 2, 1939: 1 }, DD: { 1938: 1 } }
  const ring = rank(output, 3)
  expect(ring.map((r) => r.key)).toEqual(['AA', 'BB', 'rest'])
  expect(ring[2]).toEqual({ key: 'rest', value: 4, parts: { 1938: 3, 1939: 1 } })
  expect(total(ring)).toBe(59)
  const members = register({
    output,
    equipment: {},
    flags: {},
    inflicted: { CC: { EE: 9 } },
    lost: { EE: { CC: 9 } },
  })
  expect(members.map((d) => d.id)).toEqual(['AA', 'BB', 'CC', 'DD', 'EE'])
  expect(members.at(-1)).toEqual({ id: 'EE', years: {}, output: 0, inflicted: 0, lost: 9 })
  expect(members[2].inflicted).toBe(9)
})

test('the detail view disambiguates medium airframes and self-propelled guns', () => {
  const groups = rank({ air: { medium: 5, fighter: 12 }, tanks: { medium: 20, artillery: 0.001 } })
  expect(subtypes(groups[0]).map((r) => r.key)).toEqual(['medium', 'spg'])
  expect(subtypes(groups[1]).map((r) => r.key)).toEqual(['fighter', 'medium_air'])
  for (const group of groups) expect(total(subtypes(group))).toBeCloseTo(group.value, 8)
})

test('producer arcs stay within their subtype, including grouped countries and grouped equipment', () => {
  const [group] = rank({ air: { medium: 100, fighter: 900 } })
  const rows = subtypes(group, { medium: { EE: 100 }, fighter: { AA: 140, BB: 740, CC: 12, DD: 8 } })
  expect(rows[1]).toEqual({ key: 'medium_air', value: 100, parts: { EE: 100 } })
  expect(producerBands(rows[0].parts, group.value)).toEqual([
    { key: 'BB', amount: 740 },
    { key: 'AA', amount: 140 },
    { key: 'rest', amount: 20 },
  ])
  const gear = Object.fromEntries(Array.from({ length: 11 }, (_, i) => ['variant' + i, { AA: i, BB: 2 }]))
  const [general] = rank({ general: Object.fromEntries(Object.keys(gear).map((k, i) => [k, i + 2])) })
  const types = subtypes(general, gear)
  expect(types.at(-1)).toEqual({ key: 'rest', value: 9, parts: { AA: 3, BB: 6 } })
  expect(total(types)).toEqual(general.value)
})

test('front comparisons include closed tracks, subtract prior losses and mark estimates per side', () => {
  const row = (a: number, b: number, approx: number) => ({
    'F:A': { front_losses: a, estimated_losses: approx },
    'F:B': { front_losses: b, estimated_losses: 2 },
  })
  const film = {
    series: {
      fronts: {
        7: {
          points: [
            [2, 0, row(12, 17, 1)],
            [5, 0, row(32, 20, 6)],
            [11, 0, row(51, 46, 21)],
          ],
        },
      },
    },
  } as unknown as Replay
  const selected: [number, string][] = [[7, 'North']]
  expect(fronts(film, { ...scene, from: 3 }, selected)).toEqual([
    { name: 'North', values: [20, 3], estimated: [true, false] },
  ])
  expect(fronts(film, scene, selected)[0].values).toEqual([32, 20])
  expect(() => fronts(film, { ...scene, from: 8 }, selected)).toThrow('outside scene')
  expect(() => fronts(film, scene, [[41, 'Unknown']])).toThrow('outside scene')
})

function sampleYears(): Totals {
  const side = () => ({
    output: {},
    equipment: {},
    inflicted: {},
    lost: {},
    flags: {},
    production: {},
    casualties: {},
    aircraft: {},
    airGaps: [],
  })
  return { years: [1939, 1940], ends: [4, 9], partial: [1939], sides: { 'F:A': side(), 'F:B': side() } }
}

test('year ticks carry their own bounds without footnotes', () => {
  expect(outputYears(sampleYears(), '1939-02-01 00:00', '1941-01-01 00:00')).toEqual(['с 1 фев 1939', '1940'])
  expect(
    outputYears({ years: [1940, 1941], partial: [1941] }, '1940-01-01 00:00', '1941-04-02 00:00'),
  ).toEqual(['1940', 'до 2 апр 1941'])
  expect(outputYears({ years: [1940], partial: [1940] }, '1940-02-01 00:00', '1940-04-02 00:00')).toEqual([
    '1 фев – 2 апр 1940',
  ])
})

test('annual production and aircraft have fixed class order and distinguish a gap from zero', () => {
  const stats = sampleYears(),
    side = stats.sides['F:A']
  side.production = { tanks: { 1939: 0.03 }, general: { 1939: 11 }, air: { 1940: 7 } }
  const output = comparison(repo, scene, stats, 'production')
  expect(output.columns[0][0].bands).toEqual([
    { key: 'general', amount: 11, units: { value: null } },
    { key: 'tanks', amount: 0.03, units: { value: null } },
  ])
  expect(output.totals[0].value).toBeCloseTo(18.03)
  side.aircraft = { bomber: { 1940: 20 }, cas: { 1940: 5 } }
  side.aircraftIC = { bomber: { 1940: 780 }, cas: { 1940: 80 } }
  side.airGaps = [1940]
  stats.sides['F:B'].aircraft = null
  const air = comparison(repo, scene, stats, 'aircraft')
  expect(air.columns[0][0]).toEqual({ value: 0, lower: false, bands: [], units: { value: 0, lower: false } })
  expect(air.columns[1][0]).toEqual({
    value: 860,
    units: { value: 25, lower: true },
    lower: true,
    bands: [
      { key: 'cas', amount: 80, units: { value: 5, lower: true } },
      { key: 'bomber', amount: 780, units: { value: 20, lower: true } },
    ],
  })
  expect(air.totals).toEqual([
    { value: 860, lower: true, units: { value: 25, lower: true, estimated: false } },
    { value: null, lower: true },
  ])
})

test('personnel bands rank countries in each year without dropping small contributors', () => {
  const stats = sampleYears()
  stats.sides['F:B'].casualties = { AA: { 1939: 94, 1940: 2 }, BB: { 1939: 4, 1940: 3000 }, CC: { 1939: 2 } }
  const data = comparison(repo, scene, stats, 'casualties')
  expect(data.columns.map((pair) => pair[1].bands)).toEqual([
    [
      { key: 'AA', amount: 94 },
      { key: 'rest', amount: 6 },
    ],
    [
      { key: 'BB', amount: 3000 },
      { key: 'rest', amount: 2 },
    ],
  ])
  expect(data.totals[1]).toEqual({ value: 3102, lower: false })
})

test('ground loss bands subtract the cut baseline once, excluding causes and pre-cut losses', () => {
  const ledger: Record<string, number[]> = {
    ground: [52, 72, 82],
    infantry: [50, 54, 63],
    guns: [2, 18, 19],
    unpriced_ground: [7, 7, 8],
    battle: [30, 44, 54],
  }
  const film = {
    atIndex: (camp: string, key: string, i: number) => {
      const col = [0, 3, 8].indexOf(i)
      expect(col).toBeGreaterThanOrEqual(0)
      return camp === 'F:A' ? (ledger[key.slice(5, -3)]?.[col] ?? 0) : null
    },
  } as unknown as Replay
  const stats = sampleYears()
  const cost = comparison(film, scene, stats, 'equipment')
  expect(cost.columns[0][0]).toEqual({
    value: 20,
    bands: [
      { key: 'infantry', amount: 4 },
      { key: 'guns', amount: 16 },
    ],
    lower: false,
  })
  expect(cost.columns[1][0].value).toBe(10)
  expect(cost.totals).toEqual([
    { value: 30, lower: true },
    { value: null, lower: true },
  ])
  stats.ends[0] = null
  const sparse = comparison(film, scene, stats, 'equipment')
  expect(sparse.columns.map((pair) => pair[0].value)).toEqual([null, 30])
})

test('parallel insets have independent timelines and reserve each event exactly once', () => {
  const top = { track: 15, view }
  const lower = { event: 'sea-8-44-3', view, slot: 'bottom' as const }
  const t = schedule(repo, { ...scene, insets: [top, lower] })
  expect(insetAt(t, 7)?.cut.spec).toBe(top)
  expect(insetAt(t, 7, 'bottom')?.cut.spec).toBe(lower)
  expect(insetAt(t, 5, 'bottom')).toBeUndefined()
  expect(() => schedule(repo, { ...scene, insets: [top, { ...lower, slot: 'top' }] })).toThrow(/Overlapping/)
  expect(() => schedule(repo, { ...scene, events: [{ key: lower.event }], insets: [lower] })).toThrow(
    /Duplicate/,
  )
  expect(() =>
    schedule(repo, {
      ...scene,
      insets: [{ from: 4, to: 7, view, events: [{ key: lower.event }] }],
    }),
  ).toThrow(/begins after/)
})

test('two left theatre windows can run next to both chart slots and switch on the same save', () => {
  const upper = {
    view,
    from: 4,
    to: 5,
    slot: 'upperLeft' as const,
    clip: true,
    events: [{ key: 'sea-8-44-3', hold: 8 }],
  }
  const next = { view, from: 5, to: 9, slot: 'upperLeft' as const, clip: true }
  const lower = { view, from: 1, to: 9, slot: 'lowerLeft' as const, clip: true }
  const t = schedule(repo, {
    ...scene,
    pace: [[0.75, 9]],
    insets: [upper, next, lower, { track: 15, view }, { from: 1, to: 5, view, slot: 'bottom' }],
  })
  const during = t.second(4) + 1
  expect(insetAt(t, during, 'upperLeft')?.cut.spec).toBe(upper)
  expect(insetAt(t, during, 'lowerLeft')?.cut.spec).toBe(lower)
  expect(insetAt(t, during)?.opacity).toBe(1)
  expect(insetAt(t, during, 'bottom')?.opacity).toBe(1)
  expect(insetAt(t, t.second(5), 'upperLeft')?.cut.spec).toBe(next)
  expect(insetAt(t, 27, 'upperLeft')?.opacity).toBe(1)
  expect(insetAt(t, 27, 'lowerLeft')?.opacity).toBe(1)
  expect(() => schedule(repo, { ...scene, insets: [upper, { ...next, from: 4 }] })).toThrow(/Overlapping/)
  expect(() => schedule(repo, { ...scene, insets: [{ ...upper, from: 7, to: 8 }] })).toThrow(/outside/)
  expect(() => schedule(repo, { ...scene, insets: [{ ...upper, from: 1, to: 2 }] })).toThrow(/outside/)
})
