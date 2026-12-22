import { test, expect } from '@playwright/test'
import type { Raster, Province, Snapshot, Replay, Moment } from '../src/data'
import { anchors, controlNet, provinceAt, weights } from '../src/contours'
import { channels } from '../src/rivers'
import { timeline, phaseTime, handover, arrivalCurve, arrival, momentum } from '../src/flow'

const raster = (w: number, h: number) => ({ w, h, ids: new Uint16Array(w * h), rivers: null, height: null })
const province = (id: number, x: number, y: number, land = 1) =>
  [id, x, y, 0, 0, land, 0, 0, 'plains'] as Province

test('coasts and province selection use a smooth partition of unity across every knot', () => {
  for (let i = 0; i <= 100; i++) {
    const w = weights(i / 100)
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10)
    expect(Math.min(...w)).toBeGreaterThanOrEqual(0)
    const other = weights(1 - i / 100).reverse()
    if (w.some((n, i) => Math.abs(n - other[i]) > 1e-12)) throw Error('asymmetric kernel')
  }
  expect(weights(0).slice(0, -1)).toEqual(weights(1).slice(1))
  const r = raster(14, 8),
    p = [province(0, 3, 3, 0), province(1, 14, 3), province(2, 6, 4), province(3, 4, 5)]
  for (let y = 1; y <= 6; y++) for (const x of [12, 13, 0, 1]) r.ids[14 * y + x] = 1
  r.ids[4 * 14 + 6] = 2
  const net = controlNet(r, p)
  for (const x of [0, 14, 28, -0.25]) expect(provinceAt(r, p, net, x, 4)).toBe(1)
  expect(provinceAt(r, p, net, 6.5, 4.5)).toBe(2)
  expect(provinceAt(r, p, net, 6.5, 2.5)).toBe(0)
  expect(provinceAt(r, p, net, 0, -0.1)).toBe(-1)
  expect(anchors(r, p)[3]).toBe(-1)
})

test('ordinary provinces have no individually weighted dots, even when their centroids are outside', () => {
  const r = raster(48, 12),
    p = [province(0, 0, 0, 0)]
  for (let i = 1; i <= 6; i++) p.push(province(i, 0, 0))
  for (let i = 0; i < r.ids.length; i++) r.ids[i] = 1 + Math.floor((i % 48) / 8)
  const net = controlNet(r, p)
  expect(net.some((v, i) => i % 4 === 3 && v !== 0)).toBe(false)
  const inside = anchors(r, p)
  for (let id = 1; id < p.length; id++) expect(r.ids[inside[id]]).toBe(id)
})

test('river links at a Y junction and across the date line are drawn exactly once', () => {
  const r: Raster = { ...raster(10, 9), rivers: new Uint8Array(90).fill(255) }
  for (const i of [0, 9, 11, 13, 22, 32, 42, 52, 62]) r.rivers![i] = 5
  const paths: number[][] = []
  channels(r, (line) => paths.push(line))
  const pairs = new Set<string>()
  for (const path of paths)
    for (let i = 2; i < path.length; i += 2) {
      const index = (j: number) => ((Math.floor(path[j]) + 10) % 10) + 10 * Math.floor(path[j + 1])
      expect(Math.abs(path[i] - path[i - 2])).toBeLessThanOrEqual(1)
      const key = [index(i), index(i - 2)].sort().join('/')
      expect(pairs.has(key)).toBeFalsy()
      pairs.add(key)
    }
  expect(pairs.size).toBe(8)
})

test('crossing phases meet at the save with equal velocity for irregular intervals', () => {
  const a = [8, 18, 61],
    b = [18, 61, 7],
    dt = 0.0001
  expect(phaseTime(a, 1)).toEqual([2, 1, -0])
  expect(phaseTime(b, 0)).toEqual([1, 0, -1])
  for (let k = 0; k < 2; k++) {
    const before = phaseTime(a, 1 - dt / 18)[k + 1],
      after = phaseTime(b, dt / 61)[k]
    expect((1 - k - before) / dt).toBeCloseTo((after - 1 + k) / dt, 5)
  }
})

test('interpolation sees neighbouring saves but stops at a fork and at a peace settlement', () => {
  const frames = [1, 2, 2, 3].map(
    (run, i) => ({ i, stamp: { run }, data: { wars: [['A', 'B']] } }) as unknown as Snapshot,
  )
  const repo = {
    meta: { frames: frames.map((s) => s.stamp) },
    clock: [0, 1, 2, 3],
    at: (n: number) => ({ left: frames[n] }),
    codes: ['', 'A', 'B', 'C'],
    index: { A: 1, B: 2, C: 3 },
  } as unknown as Replay
  const t = timeline(repo, { left: frames[1], right: frames[1] } as Moment)
  expect(t.map((s) => s.i)).toEqual([1, 1, 2, 2])
  const administrative = handover(repo, frames[1])
  expect(administrative(1, 2)).toBeFalsy()
  expect(administrative(2, 1)).toBeFalsy()
  expect(administrative(2, 3)).toBeTruthy()
})

test('two gains beyond either neighbour affect only the same local push', () => {
  const frames = Array.from(
    { length: 8 },
    (_, i) =>
      ({
        i,
        stamp: { run: 1 },
        data: { wars: [['A', 'B']] },
        controller: Uint32Array.of(0, i < 1 ? 1 : 2, i < 7 ? 1 : 2, i < 5 ? 2 : 1),
      }) as unknown as Snapshot,
  )
  const repo = {
    meta: { frames: frames.map((s) => s.stamp) },
    clock: frames.map((s) => s.i),
    at: (n: number) => ({ left: frames[n] }),
    codes: ['', 'A', 'B'],
    index: { A: 1, B: 2 },
    raster: { w: 600 },
    prov: [null, [1, 598, 4], [2, 0, 4], [3, 1, 4]],
  } as unknown as Replay
  expect(momentum(repo, frames[2])(1, 2, 596, 0, 8, 8)).toEqual([0.28, 0])
  expect(momentum(repo, frames[4])(1, 2, 596, 0, 8, 8)).toEqual([0, 0.28])
  expect(momentum(repo, frames[4])(1, 2, 180, 0, 8, 8)).toEqual([0, 0])
  frames[7].stamp.run = 2
  expect(momentum(repo, frames[4])(1, 2, 596, 0, 8, 8)).toEqual([0, 0])
})

test('isolated attacks accelerate, continuous pushes cross the join, variation is stable and bounded', () => {
  const single = arrivalCurve(0, 0),
    through = arrivalCurve(1, 1)
  expect(single[64]).toBeGreaterThan(0.31)
  expect(single[192]).toBeLessThan(0.69)
  expect(through[0]).toBeLessThan(0)
  expect(through[256]).toBeGreaterThan(1)
  for (const depth of [5, 50, 321])
    for (const table of [single, through]) {
      let prev = -1
      for (let x = 0; x <= depth; x++) {
        const t = arrival(table, x / depth, x, 4, 512, depth)
        if (!(t > prev)) throw Error('Advance reversed')
        expect(t).toBeCloseTo(arrival(table, x / depth, 512 + x, 4, 512, depth), 10)
        prev = t
      }
    }
})

test('Chronicle keeps the same base tint for urban land and its surroundings', async () => {
  const { fields } = await import('../src/style')
  const prov = [province(0, 0, 0), province(1, 3, 0)]
  prov[0][8] = 'forest'
  prov[1][8] = 'urban'
  const repo = { codes: ['', 'A'], index: { A: 1 }, prov, atlas: { provinces: prov } } as unknown as Replay
  const snapshot = {
    data: { nations: {} },
    controller: Uint32Array.of(1, 1),
    owner: Uint32Array.of(1, 1),
  } as unknown as Snapshot
  const { shades } = fields(
    repo,
    snapshot,
    {
      theme: 'paper',
      relief: true,
      lens: 'political',
      paperColors: { A: 0xe6ba87 },
    } as import('../src/data').Options,
    { kind: 'summary' },
  )
  expect(shades[0]).toBe(shades[1])
})

test('an alliance inherits the current leader’s exact game colour, including cosmetics and black', async () => {
  const { pigment } = await import('../src/style')
  const factions: Record<string, { name: string; color: number }> = {
    'F:2': { name: 'faction_template_allies', color: 0xa05b6c },
    'F:8': { name: '123', color: 0xa05b6c },
  }
  const repo = {
    meta: { factions },
    atlas: {
      colors: { A: 0x665057, B: 0x665058, special: 0x000000 },
      leaders: {
        'F:2': [
          [1, 'A'],
          [3, 'B'],
        ],
      },
    },
  } as unknown as Replay
  const at = (frame: number, cosmetic = '') =>
    ({ data: { frame, nations: { B: ['F:2', 1, 0, 0, cosmetic] } } }) as unknown as Snapshot
  expect(pigment(repo, 'F:2', at(2))).toBe(0x665057)
  expect(pigment(repo, 'F:2', at(3))).toBe(0x665058)
  expect(pigment(repo, 'F:2', at(4, 'special'))).toBe(0)
  expect(pigment(repo, 'F:2', at(1))).toBe(0x665057)
  expect(pigment(repo, 'F:8')).toBe(0xa05b6c)
})

test('river pen changes keep a single continuous path across the seam', () => {
  const r = raster(11, 3)
  r.rivers = new Uint8Array(33).fill(255)
  for (const [i, k] of [3, 4, 6, 7, 10, 11].entries()) r.rivers[11 + ((i + 8) % 11)] = k
  const lines: number[][] = []
  channels(r, (line, widths) => {
    lines.push(line)
    expect(widths.sort()).toEqual([0, 0, 1, 1, 2, 2])
  })
  expect(lines).toHaveLength(1)
  expect(lines[0]).toHaveLength(12)
  for (let k = 2; k < 12; k += 2) expect(Math.abs(lines[0][k] - lines[0][k - 2])).toBe(1)
})
