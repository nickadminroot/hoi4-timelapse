import { expect, test } from '@playwright/test'
import { campAt, camps, changes, groupFrame, groupReplay, type CampPlan } from '../src/camps'
import { DEFAULT_OPTIONS, type Frame, type Meta, type Replay, type Series, type Snapshot } from '../src/data'
import { localFlags, mapPalette } from '../movie/warMap'
import { fields, pigment } from '../src/style'

const [a, b] = camps
function recording(customNames?: Record<string, string>) {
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
  groupReplay(meta, series, plan, 'Альфа', customNames)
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
  expect(series.fronts[1].opponents).toEqual(['F:1', 'F:2'])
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

// Two camps, a separate three-way war (including a local alliance) and a neutral.
function localWar() {
  const { meta, plan, series } = recording()
  const codes = ['', 'AAA', 'CCC', 'XXX', 'YYY', 'ZZZ', 'WWW', 'NNN', 'F:3', ...camps]
  const index = Object.fromEntries(codes.map((code, i) => [code, i]))
  const provinces = codes.slice(1, 8).map((_, i) => [i + 1, 0, 0, 1, 0, 1, 0, 0, 'plains'])
  const pairs = [
    ['F:3', 'YYY'],
    ['YYY', 'ZZZ'],
    ['ZZZ', 'F:3'],
  ]
  for (const [i, [a, b]] of pairs.entries()) {
    series.fronts[i + 2] = { a, b, points: [[2, 10, { [a]: {}, [b]: {} }]] } as Series['fronts'][number]
  }
  const repo = {
    c: {},
    meta,
    series,
    plan,
    codes,
    index,
    atlas: {
      provinces,
      colors: { AAA: 0x666057, BBB: 0x7d0d18, XXX: 0xc8641f, YYY: 0xf2cd5e, ZZZ: 0xcc0000 },
      leaders: { 'F:3': [[1, 'XXX']] },
    },
    prov: [null, ...provinces],
  } as unknown as Replay
  const controller = codes.map((_, i) => i)
  const snapshot = (frame: number) => {
    const fight = Number(frame === 2 || frame === 3)
    const data = {
      frame,
      nations: {
        AAA: ['AAA', fight],
        CCC: ['CCC', Number(frame === 2)],
        NNN: ['NNN', 0],
        XXX: ['F:3', fight],
        WWW: ['F:3', fight],
        YYY: ['YYY', fight],
        ZZZ: ['ZZZ', Number(frame === 2)],
      },
      fronts: [],
      stacks: [],
    } as unknown as Frame
    return {
      data,
      localSides: groupFrame(data, meta, plan),
      controller,
      owner: controller,
    } as unknown as Snapshot
  }
  return { repo, snapshot }
}

test('independent opponents have stable map and legend colours only while fighting, in either direction', () => {
  const { repo, snapshot } = localWar()
  for (const theme of ['paper', 'neon'] as const) {
    for (const lens of ['fronts', 'alliances'] as const) {
      const colours = (i: number) => {
        const s = snapshot(i)
        const { shades, attrs } = fields(repo, s, { ...DEFAULT_OPTIONS, theme, lens }, { kind: 'summary' })
        expect(Object.keys(s.data.coalitions)).toEqual([...camps])
        if (s.localSides!.size) expect(attrs[3] >>> 16).toBe(repo.index['F:3'])
        for (const tag of ['AAA', 'CCC']) {
          const [camp, fighting] = s.data.nations[tag]
          expect(attrs[repo.index[tag]] >>> 16).toBe(repo.index[fighting ? camp : tag])
        }
        return Array.from(shades.slice(1), (c) => c & 0xffffff)
      }
      const peace = colours(1),
        war = colours(2)
      expect(war.slice(0, 5)).toEqual([0x666057, 0x7d0d18, 0xc8641f, 0xf2cd5e, 0xcc0000])
      expect(peace[0]).not.toBe(war[0])
      expect(peace[1]).not.toBe(war[1])
      expect(new Set(war).size).toBe(6)
      expect(war[5]).toBe(war[2])
      expect(colours(3)).toEqual(war.map((c, i) => (i === 1 || i === 4 ? peace[i] : c)))
      expect(colours(4)).toEqual(peace)
      expect(colours(2)).toEqual(war)
    }
  }
})

test('borrowing a game colour only affects the chosen camp, campaign and anchor', () => {
  const { repo, snapshot } = localWar()
  const s = snapshot(2)
  repo.atlas.colors.DDD = 0x1485ed
  repo.c.campColors = { CCC: { [b]: 'DDD' } }
  expect(pigment(repo, b, s)).toBe(0x7d0d18)
  repo.c.campColors.AAA = { [b]: 'DDD' }
  expect(pigment(repo, b, s)).toBe(0x1485ed)
  expect(pigment(repo, a, s)).toBe(0x666057)
  expect(pigment(repo, 'BBB', s)).toBe(0x7d0d18)
  expect(repo.meta.factions[b].leader).toBe('BBB')
  expect(pigment(repo, 'F:3', s)).toBe(0xc8641f)
  const { shades } = fields(repo, s, DEFAULT_OPTIONS, { kind: 'summary' })
  expect(shades[2] & 0xffffff).toBe(0x1485ed)
  repo.c.campColors.AAA[b] = 'missing'
  expect(pigment(repo, b, s)).toBe(0x7d0d18)
})

test('local flags in a two-camp film use one representative per visible alliance', () => {
  const { repo, snapshot } = localWar()
  const snap = snapshot(2)
  const legend = { [a]: 'A', [b]: 'B' }
  snap.data.fronts = [
    { a: 'F:3', b: 'YYY', edges: [[11, 3, 4]] },
    { a: 'ZZZ', b: 'YYY', edges: [[12, 5, 4]] },
  ] as Frame['fronts']
  const colors = mapPalette(repo.plan, legend, snap, (k, s) => pigment(repo, k, s))
  const flags = localFlags(repo.plan, legend, snap, (p) => p === 4)
  expect([...flags.values()]).toEqual(['XXX', 'YYY', 'ZZZ'])
  for (const [code, tag] of flags) expect(colors[code]).toBe(repo.atlas.colors[tag])
})

test('the studio keeps local fronts visible with a background colour and honours explicit inks', () => {
  const { repo, snapshot } = localWar()
  repo.c.campColors = { AAA: { [b]: 'YYY' } }
  const { shades } = fields(
    repo,
    snapshot(2),
    {
      ...DEFAULT_OPTIONS,
      lens: 'political',
      theme: 'paper',
      paperColors: { '*': 0xededed, YYY: 0x112233, [a]: 0x123456, [b]: 0xabcdef },
    },
    { kind: 'summary' },
  )
  expect(shades[1] & 0xffffff).toBe(0x123456)
  expect(shades[2] & 0xffffff).toBe(0xabcdef)
  expect(shades[3] & 0xffffff).toBe(pigment(repo, 'F:3'))
  expect(shades[4] & 0xffffff).toBe(0x112233)
  expect(shades[7] & 0xffffff).toBe(0xededed)
})

test('the studio leaves peaceful members neutral even with explicit camp and country inks', () => {
  const { repo, snapshot } = localWar()
  const options = {
    ...DEFAULT_OPTIONS,
    lens: 'political' as const,
    paperColors: { '*': 0xededed, CCC: 0x776655, [a]: 0x123456, [b]: 0xabcdef },
  }
  const colours = (i: number) => {
    const s = snapshot(i)
    expect(s.data.nations.AAA[0]).toBe(a)
    expect(s.data.nations.CCC[0]).toBe(b)
    const { shades } = fields(repo, s, options, { kind: 'summary' })
    return [shades[1] & 0xffffff, shades[2] & 0xffffff]
  }
  expect(colours(1)).toEqual([0xededed, 0xededed])
  expect(colours(2)).toEqual([0x123456, 0x776655])
  // Only the first country remains at war. No shared front is required.
  expect(colours(3)).toEqual([0x123456, 0xededed])
  expect(colours(4)).toEqual(colours(1))
})

test('peace does not suppress political colours or ordinary in-game alliances', () => {
  const { repo, snapshot } = localWar()
  const s = snapshot(1)
  const political = fields(repo, s, { ...DEFAULT_OPTIONS, lens: 'political' }, { kind: 'summary' })
  expect(political.shades[1] & 0xffffff).toBe(repo.atlas.colors.AAA)
  const game = { ...repo, plan: undefined } as unknown as Replay
  s.data.nations.AAA[0] = 'F:3'
  const alliances = fields(game, s, { ...DEFAULT_OPTIONS, lens: 'alliances' }, { kind: 'summary' })
  expect(alliances.shades[1] & 0xffffff).toBe(repo.atlas.colors.XXX)
})

test('camp labels only override the configured sides, without moving a member or changing the leader', () => {
  const { meta, series } = recording({ [a]: ' Север ', [b]: 'Юг' })
  const original = recording()
  expect(meta.factions[a]).toEqual({ ...original.meta.factions[a], name: 'Север' })
  expect(meta.factions[b]).toEqual({ ...original.meta.factions[b], name: 'Юг' })
  expect(series.values).toEqual(original.series.values)
  expect(recording({ [a]: '   ' }).meta.factions).toEqual(original.meta.factions)
})
