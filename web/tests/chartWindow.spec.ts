import { expect, test } from '@playwright/test'
import { chartAxis, chartIndex, chartLines, chartScale, chartWindow, valueTicks } from '../src/chartWindow'

function data(clock: number[], runs?: number[]) {
  return { clock, meta: { frames: clock.map((_, i) => ({ run: runs?.[i] ?? 1 })) } }
}

test('relative is the default, and clips both ends before fitting every visible series', () => {
  const repo = data([0, 240, 480, 4200, 4800, 5000])
  const rows = [{ values: [1e8, 120, 80, 130, 230, 1e9] }, { values: [null, null, 90, 65, 80, 0] }]
  const scale = chartScale()
  expect(scale).toEqual({ mode: 'relative', days: 180 })
  const range = chartWindow(repo.clock, rows, scale, 4680)
  expect(range).toEqual({ a: 360, b: 4680, first: 2, last: 3 })
  const { lines, lo, hi } = chartLines(repo, rows, scale, range)
  expect(lines[0].segments).toEqual([
    [
      [360, 100],
      [480, 80],
      [4200, 130],
      [4680, 210],
    ],
  ])
  expect(lines[1].segments).toEqual([
    [
      [480, 90],
      [4200, 65],
      [4680, 77],
    ],
  ])
  expect(lo).toBeLessThan(65)
  expect(lo).toBeGreaterThan(45)
  expect(hi).toBeGreaterThan(210)
  expect(hi).toBeLessThan(230)
  expect(chartIndex(repo.clock, range, 4680)).toBe(3)
  expect(chartIndex(repo.clock, range, 360)).toBe(2)
})

test('the moving window, scales and pointer positions stay continuous through a departing peak', () => {
  const repo = data([0, 24, 48, 72, 96, 120])
  const rows = [{ values: [25, 87, 30, 38, 47, 32] }]
  const scale = chartScale({ days: 2 })
  function view(now: number) {
    const range = chartWindow(repo.clock, rows, scale, now)
    const { lines, lo, hi } = chartLines(repo, rows, scale, range)
    const { x, time } = chartAxis(range, 0, 400)
    expect(time(x(now - 11))).toBeCloseTo(now - 11)
    expect(x(now)).toBeCloseTo(388)
    expect(x(now - 48)).toBeCloseTo(12)
    expect(time(0)).toBe(range.a)
    expect(time(400)).toBe(now)
    for (const [t, value] of lines[0].segments.flat()) {
      expect(t).toBeGreaterThanOrEqual(range.a)
      expect(t).toBeLessThanOrEqual(now)
      expect(value).toBeGreaterThan(lo)
      expect(value).toBeLessThan(hi)
    }
    return { lo, hi, x: x(48) }
  }
  const start = view(60)
  let prev = start
  for (let i = 1; i <= 144; i++) {
    const next = view(60 + i / 4)
    expect(next.x).toBeCloseTo(prev.x - 376 / 192)
    expect(Math.abs(next.hi - prev.hi)).toBeLessThan(1)
    expect(Math.abs(next.lo - prev.lo)).toBeLessThan(1)
    prev = next
  }
  expect(view(60)).toEqual(start)
})

test('a new front fills the relative view while absolute starts at the campaign origin and includes zero', () => {
  const repo = data([0, 24, 48, 72, 96])
  const rows = [{ values: [null, null, 1250, 1275, 9999] }]
  expect(chartWindow(repo.clock, rows, chartScale(), 72).a).toBe(48)
  const scale = chartScale({ mode: 'absolute', days: 1 })
  const range = chartWindow(repo.clock, rows, scale, 72)
  expect(range).toEqual({ a: 0, b: 72, first: 0, last: 3 })
  const model = chartLines(repo, rows, scale, range)
  expect(model.lo).toBe(0)
  expect(model.hi).toBeLessThan(1500)
  expect(model.lines[0].segments).toEqual([
    [
      [48, 1250],
      [72, 1275],
    ],
  ])
  const debt = chartLines(repo, [{ values: [null, -5, -2, -4, 6] }], scale, range)
  expect(debt.hi).toBe(0)
  expect(debt.lo).toBeLessThan(-5)
  const delta = chartLines(repo, [{ values: [0, -5, 2, 4, 6] }], scale, range)
  expect(delta.lo).toBeLessThan(-5)
  expect(delta.hi).toBeGreaterThan(4)
  expect(valueTicks(delta.lo, delta.hi, 3).map((t) => t.label)).toContain('0')
})

test('a custom window entirely between two sparse saves still shows the correct segment', () => {
  const repo = data([0, 960])
  const rows = [{ values: [10, 50] }]
  const scale = chartScale({ days: 3 })
  const range = chartWindow(repo.clock, rows, scale, 750)
  expect(chartIndex(repo.clock, range, 730)).toBeUndefined()
  expect(chartLines(repo, rows, scale, range).lines[0].segments).toEqual([
    [
      [678, 38.25],
      [750, 41.25],
    ],
  ])
})

test('a gap or a different run breaks the line, including at a clipped edge', () => {
  const repo = data([0, 24, 48, 72, 96, 120], [1, 1, 2, 2, 2, 2])
  const rows = [{ values: [100, 110, 400, null, 450, 490] }]
  const scale = chartScale()
  const view = (now: number, days = scale.days) =>
    chartLines(repo, rows, scale, chartWindow(repo.clock, rows, chartScale({ days }), now))
  expect(view(36).lines[0].end).toBe(110)
  expect(view(96).marks).toEqual([48])
  expect(view(96).lines[0].segments).toEqual([
    [
      [0, 100],
      [24, 110],
    ],
    [[48, 400]],
    [[96, 450]],
  ])
  expect(view(60, 1).lines[0].segments).toEqual([
    [
      [48, 400],
      [60, 400],
    ],
  ])
  expect(view(108, 1).lines[0].segments).toEqual([
    [
      [96, 450],
      [108, 470],
    ],
  ])
})

test('empty, constant and single-save views never yield collapsed or ambiguous axes', () => {
  const repo = data([0])
  const scale = chartScale({ days: -1 })
  expect(scale.days).toBe(180)
  const range = chartWindow(repo.clock, [], scale, 0)
  expect(chartLines(repo, [], scale, range).none).toBe(true)
  for (const v of [0, -20, 1, 0.000011, 123456789, 1e11]) {
    const { lo, hi, none } = chartLines(repo, [{ values: [v] }], scale, range)
    expect(none).toBe(false)
    expect(lo).toBeLessThan(v)
    expect(hi).toBeGreaterThan(v)
    const labels = valueTicks(lo, hi, 5).map((t) => t.label)
    expect(labels.length).toBeGreaterThan(1)
    expect(new Set(labels).size).toBe(labels.length)
  }
})
