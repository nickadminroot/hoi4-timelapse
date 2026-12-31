import { expect, test } from '@playwright/test'
import {
  blend,
  DEFAULT_OPTIONS,
  type FactoryConversion,
  type Moment,
  type Options,
  type Snapshot,
} from '../src/data'
import { drawIndustry } from '../src/industry'
import type { Mark, Overlay } from '../src/overlay'
import type { Ground } from '../src/renderer'

// The capital is on a small mainland. A larger overseas territory with the
// same controller is deliberately in view, well to the right of the capital.
function map(width = 210, height = 130, move = false, neighbour = false) {
  const w = 640,
    h = 320
  const cam = { x: w / 2, y: h / 2, scale: 1 }
  const ids = new Uint16Array(w * h).fill(neighbour ? 3 : 0)
  for (let i = 0; i < ids.length; i++) {
    const x = i % w,
      y = Math.floor(i / w)
    if (Math.abs(x - 160) <= width / 2 && Math.abs(y - 160) <= height / 2) ids[i] = 1
    if (Math.abs(x - 480) < 150 && Math.abs(y - 160) < 140) ids[i] = 2
  }
  const counts: Record<string, (number | null)[]> = {
    civilian: [85, 90],
    military: [12, 13],
    dockyards: [1, 3],
    capacity_civ: [30, 40],
    capacity_mil: [15, 45],
    capacity_dock: [0, 8],
    damaged_civ: [null, null],
    damaged_mil: [null, null],
    damaged_dock: [null, null],
  }
  const snapshots = [1, move ? 2 : 1].map((capital, i) => ({
    capitals: new Map([[capital, 'AAA']]),
    i,
    stamp: { run: 1 },
    controller: [0, 1, 1, 2],
    owner: [0, 1, 1, 2],
    data: { nations: { AAA: ['F:A'] } },
  })) as unknown as Snapshot[]
  const [left, right] = snapshots
  const ground = {
    frames: new Map(snapshots.map((s, i) => [s, { shades: Array(3).fill(i ? 0x7298dc : 0xf2eece) }])),
  } as unknown as Ground
  const conversions: FactoryConversion[] = []
  const points = new Map<string, { x: number; y: number }>()
  const marks: Mark[] = [],
    icons: string[] = [],
    text: string[] = [],
    inks: string[] = []
  const ctx = {
    save() {},
    restore() {},
    getTransform: () => ({ a: 1 }),
    measureText: (s: string) => ({ width: 10 * s.length }),
  }
  const view = {
    w,
    h,
    cam,
    marks,
    ctx,
    repo: {
      conversions,
      meta: { frames: snapshots.map((s) => s.stamp) },
      clock: [0, 24],
      raster: { w, h, ids },
      prov: [0, 1, 1, 1].map((land) => [0, 0, 0, 0, 0, land]),
      codes: ['', 'AAA', 'BBB'],
      index: { AAA: 1, BBB: 2 },
      atIndex: (_: string, key: string, i: number) => counts[key][i],
      value: (m: Moment, _: string, key: string) => blend(counts[key][0], counts[key][1], m.t),
    },
    project: (id: number) => ({
      x: ((id === 1 ? 160 : 480) - cam.x) * cam.scale + w / 2,
      y: 160,
    }),
    contains: (x: number) => x > 0 && x < w,
    fits: (b: Mark, gap: number) =>
      !marks.some(
        (m) => Math.abs(m.x - b.x) < (m.w + b.w) / 2 + gap && Math.abs(m.y - b.y) < (m.h + b.h) / 2 + gap,
      ),
    icon: (key: string, x: number, y: number, _size: number, ink: string) => {
      points.set(key, { x, y })
      icons.push(key)
      inks.push(ink)
    },
    text: (s: string, x: number, y: number, _font: string, ink: string) => {
      points.set(s, { x, y })
      text.push(s)
      inks.push(ink)
    },
  } as unknown as Overlay
  function paint(t = 0, options: Partial<Options> = {}, pad?: Mark) {
    points.clear()
    marks.length = icons.length = text.length = inks.length = 0
    if (pad) marks.push(pad)
    drawIndustry(view, ground, { left, right, t, clock: t }, { ...DEFAULT_OPTIONS, ...options })
    return marks.find((m) => m.type === 'industry' && m.tag === 'AAA')
  }
  function convert(n: number) {
    conversions.length = 0
    if (n) conversions.push({ tag: 'AAA', points: [[1, n]], end: 2 })
  }
  return { paint, cam, counts, left, right, icons, text, inks, convert, marks, points }
}

test('zoom reveals a total, then the three factory types by the capital, never in a larger colony', () => {
  const { paint, cam, icons, text } = map(76, 40)
  cam.scale = 0.5
  expect(paint()).toBeUndefined()
  cam.scale = 1
  expect(paint()).toMatchObject({ x: 160, tag: 'AAA', mode: 'total' })
  expect(icons).toEqual(['industry'])
  expect(text).toEqual(['45'])
  expect(paint()?.stats?.map((s) => s.exact)).toEqual(['30', '15', '0'])
  cam.x = 160
  cam.scale = 2
  expect(paint()).toMatchObject({ mode: 'column' })
  cam.scale = 3
  expect(paint()).toMatchObject({ mode: 'row' })
  expect(icons).toEqual(['civilianFactory', 'armsFactory', 'dockyard'])
  cam.x = 480
  expect(paint()).toBeUndefined()
})

test('a narrow peninsula keeps the breakdown over water, with its centre on land', () => {
  const { paint, icons, text } = map(42, 130)
  const label = paint()!
  expect(label).toMatchObject({ x: 160, mode: 'column', w: 48 })
  expect(icons).toEqual(['civilianFactory', 'armsFactory', 'dockyard'])
  expect(text).toEqual(['30', '15', '0'])
  // The same overhang on both sides would take too much neighbouring land.
  expect(map(42, 130, false, true).paint()).toBeUndefined()
})

test('a row can cross a land border by its edges, but falls back to a total for deeper incursions', () => {
  expect(map(158, 40, false, true).paint()).toMatchObject({ x: 160, mode: 'row', w: 166 })
  expect(map(150, 40, false, true).paint()).toMatchObject({ mode: 'total' })
})

test('industry keeps a nine-pixel gap even when a blended total gains a digit', () => {
  const { paint, counts, text } = map(76, 40)
  counts.capacity_civ = [78, 98]
  const start = paint()!
  expect(start.w).toBe(48)
  const other = { ...start, tag: 'BBB', x: start.x + 29 + 24 + 9 }
  expect(paint(0.25, {}, other)?.w).toBe(58)
  expect(text).toEqual(['108'])
  other.x--
  const shifted = paint(0.25, {}, other)!
  expect(other.x - shifted.x).toBeGreaterThanOrEqual((other.w + shifted.w) / 2 + 9)
  expect(text).toEqual(['108'])
  expect(paint(0, {}, other)).toEqual(start)
})

test('figures and icons use black on paper and white on blue, including when seeking backwards', () => {
  const { paint, inks, text } = map()
  const start = paint()
  expect(inks).toEqual(Array(6).fill('#000'))
  paint(0.5)
  expect(text).toEqual(['35', '30', '4'])
  paint(1)
  expect(text).toEqual(['40', '45', '8'])
  expect(inks).toEqual(Array(6).fill('#fff'))
  expect(paint()).toEqual(start)
  expect(inks).toEqual(Array(6).fill('#000'))
})

test('figures sidestep events and fronts, then return to the same anchor', () => {
  const { paint, icons } = map()
  const first = paint()!
  for (const type of ['front', 'event']) {
    const block = { x: first.x, y: first.y, w: 20, h: 20, type }
    const second = paint(0, {}, block)!
    expect(second).toMatchObject({ mode: 'row', tag: 'AAA' })
    expect(icons).toHaveLength(3)
    expect(Math.abs(second.y - block.y)).toBeGreaterThanOrEqual((second.h + block.h) / 2 + 9)
    expect(paint(0, {}, { ...block, w: 350, h: 250 })).toBeUndefined()
    expect(icons).toHaveLength(0)
    expect(paint(0, {}, block)).toEqual(second)
    expect(paint()).toEqual(first)
  }
})

test('the label follows a transfer of the capital without travelling across the water', () => {
  const { paint } = map(210, 130, true)
  expect(paint(0.25)?.x).toBe(160)
  expect(paint(0.75)?.x).toBe(480)
  expect(paint(0)?.x).toBe(160)
})

test('honour layer and side filters and do not substitute zero for missing capacity estimates', () => {
  const { paint } = map()
  expect(paint(0, { industry: false })).toBeUndefined()
  expect(paint(0, { filter: 'F:B' })).toBeUndefined()
  expect(paint(0, { filter: 'F:A' })?.tag).toBe('AAA')
  const missing = map()
  missing.counts.capacity_mil[0] = null
  expect(missing.paint()).toBeUndefined()
  const exiled = map()
  exiled.left.capitals.clear()
  expect(exiled.paint()).toBeUndefined()
})

test('the compact total equals the displayed capacities, independent of local buildings', () => {
  const { paint, counts, text } = map(76, 40)
  counts.capacity_civ = [35, 36]
  counts.capacity_mil = [28, 29]
  counts.capacity_dock = [10, 10]
  expect(paint(0.5)?.stats?.map((s) => s.exact)).toEqual(['36', '29', '10'])
  expect(text).toEqual(['75'])
})

test('one industry row puts the conversion count above a right arrow between the two factories', () => {
  const { paint, convert, icons, text, points, marks } = map(270, 140)
  const original = paint()
  convert(1)
  const start = paint()!
  expect(start).toMatchObject({ mode: 'row', arrow: true })
  expect(marks).toHaveLength(1)
  expect(icons).toEqual(['civilianFactory', 'conversionRight', 'armsFactory', 'dockyard'])
  const arrow = points.get('conversionRight')!
  expect(arrow.x).toBeGreaterThan(points.get('30')!.x)
  expect(arrow.x).toBeLessThan(points.get('armsFactory')!.x)
  expect(points.get('1')!.x).toBe(arrow.x)
  expect(points.get('1')!.y).toBeLessThan(arrow.y)
  convert(170)
  expect(paint()).toEqual(start)
  expect(text).toEqual(['30', '170', '15', '0'])
  expect(points.get('conversionRight')).toEqual(arrow)
  expect(paint(0, {}, { ...start, type: 'event' })).toMatchObject({ arrow: true, mode: 'row' })
  expect(marks).toHaveLength(2)
  convert(0)
  expect(paint()).toEqual(original)
  expect(text).toEqual(['30', '15', '0'])
})

test('one industry column puts the count beside a down arrow between the two factories', () => {
  const { paint, convert, icons, text, points, marks } = map(70, 128)
  convert(18)
  const column = paint()!
  expect(column).toMatchObject({ mode: 'column', arrow: true })
  expect(icons).toEqual(['civilianFactory', 'conversionDown', 'armsFactory', 'dockyard'])
  expect(text).toEqual(['30', '18', '15', '0'])
  const arrow = points.get('conversionDown')!
  expect(arrow.x).toBe(points.get('civilianFactory')!.x)
  expect(arrow.y).toBeGreaterThan(points.get('civilianFactory')!.y)
  expect(arrow.y).toBeLessThan(points.get('armsFactory')!.y)
  expect(points.get('18')!.x).toBeGreaterThan(arrow.x)
  expect(Math.abs(points.get('18')!.y - arrow.y)).toBeLessThan(1)
  expect(marks).toHaveLength(1)
  expect(paint(0, { industry: false })).toBeUndefined()
  expect(marks).toHaveLength(0)
})

test('tight spaces keep the figures, a total or no label without a detached arrow', () => {
  const small = map(74, 74, false, true)
  small.convert(12)
  expect(small.paint()).toMatchObject({ mode: 'column', arrow: false })
  expect(small.text).toEqual(['30', '15', '0'])
  const tiny = map(76, 40)
  tiny.convert(10)
  const sum = tiny.paint()!
  expect(sum).toMatchObject({ mode: 'total', arrow: false })
  expect(tiny.icons).toEqual(['industry'])
  expect(tiny.marks).toHaveLength(1)
  expect(tiny.paint(0, {}, { ...sum, type: 'event', tag: 'BBB', w: 400, h: 200 })).toBeUndefined()
  expect(tiny.icons).toEqual([])
  expect(tiny.marks).toHaveLength(1)
})

test('a small island can use a narrow column when all four values are single digits', () => {
  const { paint, convert, counts, text } = map(38, 108)
  counts.capacity_civ = [8, 8]
  counts.capacity_mil = [2, 2]
  convert(1)
  expect(paint()).toMatchObject({ mode: 'column', arrow: true, w: 38 })
  expect(text).toEqual(['8', '1', '2', '0'])
})

test('damage stays beside the inclusive figures, including during conversion and interpolation', () => {
  const { paint, convert, counts, text, points, inks, icons } = map(360, 140)
  counts.damaged_civ = [2, 8]
  counts.damaged_mil = [3, 11]
  counts.damaged_dock = [0, 4]
  convert(5)
  const start = paint()!
  expect(start).toMatchObject({ mode: 'row', arrow: true })
  expect(text).toEqual(['30', '2', '5', '15', '3', '0'])
  expect(points.get('2')!.x).toBeGreaterThan(points.get('30')!.x)
  expect(points.get('2')!.x).toBeLessThan(points.get('conversionRight')!.x)
  expect(icons.filter((name) => name === 'damaged')).toHaveLength(2)
  const dark = inks[3]
  expect(dark).not.toBe(inks[1])
  expect(paint(0.5)!.w).toBeGreaterThan(start.w)
  expect(text).toEqual(['35', '5', '5', '30', '7', '4', '2'])
  paint(1)
  expect(inks[3]).not.toBe(dark)
  expect(inks[3]).not.toBe(inks[1])
  expect(paint()).toEqual(start)
})

test('compact damage equals the sum of the rounded subsets and keeps the full tooltip', () => {
  const { paint, counts, text, cam, points } = map(100, 40)
  counts.damaged_civ = [1.7, 1.7]
  counts.damaged_mil = [2.7, 2.7]
  counts.damaged_dock = [0, 0]
  const label = paint()!
  expect(label).toMatchObject({ mode: 'total', w: 80 })
  expect(text).toEqual(['45', '5'])
  expect(label.stats?.map((s) => [s.key, s.exact])).toEqual([
    ['capacity_civ', '30'],
    ['damaged_civ', '2'],
    ['capacity_mil', '15'],
    ['damaged_mil', '3'],
    ['capacity_dock', '0'],
  ])
  cam.x = 160
  cam.scale = 2
  expect(paint()).toMatchObject({ mode: 'column' })
  expect(text).toEqual(['30', '2', '15', '3', '0'])
  expect(points.get('2')!.y).toBe(points.get('30')!.y)
  expect(points.get('3')!.y).toBe(points.get('15')!.y)
  counts.damaged_mil = [null, null]
  cam.scale = 1
  expect(paint()).toMatchObject({ mode: 'total', w: 48 })
  expect(text).toEqual(['45'])
})

test('older imports interpolate sparse damage only against matching saved capacities', () => {
  const { left, right, paint, text } = map(270, 130)
  left.legacyDamage = {}
  right.legacyDamage = { AAA: [40, 45, 8, 6, 14, 2] }
  paint(0.5)
  expect(text).toEqual(['35', '3', '30', '7', '4', '1'])
  right.legacyDamage.AAA[1] = 55
  paint(1)
  expect(text).toEqual(['40', '45', '8'])
})
