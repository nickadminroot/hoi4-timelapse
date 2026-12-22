import { expect, test } from '@playwright/test'
import { Advance } from '../src/advance'
import { activeReports, battleLight, momentum } from '../src/flow'
import { alignBanks } from '../src/rivers'
import { captures, recentCaptures } from '../src/captures'
import { cityBadge } from '../src/eventBadge'
import type { Replay, Snapshot, Moment, Province } from '../src/data'

const province = (id: number) => [id, 10, 10, 1, 0, 1, 0, 0, 'plains'] as Province

test('a continuing column targets the next crossing and flanks leave an escape route', () => {
  const w = 27,
    h = 18
  // A advances east through 2. Only the top part of the next bank (3)
  // continues to change hands. The deep middle of the line stays behind.
  const ids = Uint16Array.from({ length: w * h }, (_, p) =>
    p % w < 5 ? 1 : p % w < 20 ? 2 : p < 6 * w ? 3 : 4,
  )
  const snapshots = [
    [0, 1, 2, 2, 2],
    [0, 1, 1, 2, 2],
    [0, 1, 1, 1, 2],
  ].map(
    (a, i) =>
      ({
        i,
        stamp: { run: 1 },
        controller: Uint32Array.from(a),
        data: { wars: [['A', 'B']] },
      }) as unknown as Snapshot,
  )
  const repo = {
    raster: { w, h, ids },
    meta: { frames: snapshots.map((s) => s.stamp) },
    codes: ['', 'A', 'B'],
    index: { A: 1, B: 2 },
    clock: [0, 24, 48],
    at: (n: number) => ({ left: snapshots[n / 24] }),
    prov: Array.from({ length: 5 }, (_, i) => province(i)),
  } as unknown as Replay
  const wave = new Advance(ids, w, h)
  const solve = () => {
    wave.update(snapshots[0].controller, snapshots[1].controller, undefined, momentum(repo, snapshots[0]))
    return wave.pixels.slice()
  }
  const a = solve()
  const line = (x: number) => Array.from({ length: h }, (_, i) => a[w * i + x])
  const tip = line(19)
  expect(tip.indexOf(Math.min(...tip))).toBeLessThan(6)
  expect(tip[2] + 34).toBeLessThan(tip[11])
  for (let i = 0; i < a.length; i++)
    if (ids[i] === 2) {
      expect(a[i]).toBeGreaterThan(0)
      if (i % w !== 19)
        expect([i - 1, i + 1, i + w, i - w].some((q) => ids[q] === 2 && a[q] >= a[i])).toBe(true)
    }
  snapshots[2].stamp.run = 2
  expect(solve()[2 * w + 19]).toBeGreaterThan(a[2 * w + 19])
  snapshots[2].stamp.run = 1
  expect(solve()).toEqual(a)
})

test('combat light fades across short saves, rewinds, stops at a rollback and ignores stale data', () => {
  const rows = [
    [],
    [[1, 6]],
    [
      [1, 7],
      [2, 9],
    ],
    [[3, 12]],
    [[4, 17]],
  ]
  const frames = [1, 1, 1, 1, 2].map((run) => ({ run })),
    snap = (i: number) => ({ i, stamp: frames[i] }) as Snapshot
  const repo = {
    clock: [0, 6, 10, 13, 17],
    meta: { frames },
    clashesAt: (n: number) => rows[n],
  } as unknown as Replay
  const marks = activeReports(repo, snap(2), snap(3)),
    colors = new Uint8Array(6).fill(200)
  battleLight(marks, 9, colors)
  expect(colors[2]).toEqual(255)
  expect(colors[1]).toBeGreaterThan(colors[3])
  expect(colors[4] + colors[5]).toEqual(0)
  const before = colors.slice()
  battleLight(marks, 36, colors)
  expect(colors.some(Boolean)).toBe(false)
  battleLight(marks, 9, colors)
  expect(colors).toEqual(before)
})

test('a river follows the shared spline along a bank without turning at a transverse crossing', () => {
  const w = 30,
    h = 20,
    ids = Uint16Array.from({ length: w * h }, (_, i) => (i % w < 15 ? 1 : 2))
  const repo = { raster: { w, h, ids }, prov: [0, 1, 2].map(province) } as unknown as Replay
  const bank = Array.from({ length: 16 }, (_, i) => [14.5, i + 2.5]).flat()
  const crossing = Array.from({ length: 16 }, (_, i) => [7.5 + i, 10.5]).flat(),
    fixed = crossing.slice()
  alignBanks(repo, bank)
  alignBanks(repo, crossing)
  expect(crossing).toEqual(fixed)
  expect(bank[0]).toBe(14.5)
  for (let i = 6; i < bank.length - 6; i += 2) expect(bank[i]).toBeCloseTo(15, 2)
})

test('city events require a recorded hostile change at a named major VP in the same run', () => {
  const frames = [1, 1, 1, 2].map((run) => ({ run }))
  const snaps = [
    [0, 1, 1, 1],
    [0, 2, 3, 2],
    [0, 2, 3, 2],
    [0, 1, 1, 1],
  ].map(
    (row, i) =>
      ({
        i,
        stamp: frames[i],
        data: { wars: [['A', 'B']], nations: {} },
        controller: Uint32Array.from(row),
      }) as unknown as Snapshot,
  )
  const repo = {
    clock: [0, 24, 48, 49],
    codes: ['', 'A', 'B', 'C'],
    index: { A: 1, B: 2, C: 3 },
    cities: [1, 2, 3],
    labels: { vp: [0, 50, 30, 1] },
    name: (x: string) => x,
    city: () => 'Port',
    meta: { frames },
    at: (n: number) => ({ left: snaps[n / 24] }),
  } as unknown as Replay
  expect(captures(repo, snaps[0], snaps[1])).toEqual([1])
  expect(captures(repo, snaps[2], snaps[3])).toEqual([])
  const m = { left: snaps[2], clock: 48 } as Moment
  const [{ id, tag }] = recentCaptures(repo, m, 'B')
  expect(cityBadge(repo.city(id), tag, repo.name(tag)).rows[0]).toEqual(['Port', '→', { flags: ['B'] }, 'B'])
  expect(recentCaptures(repo, m, 'C')).toEqual([])
})
