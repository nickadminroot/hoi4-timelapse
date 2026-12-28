import { expect, test } from '@playwright/test'
import { drawRoster, rosterPages, type Roster } from '../movie/roster'
import { column, insetSlots } from '../movie/scene'

const entry = { tag: 'AAA', name: 'Страна', player: 'Player', generals: ['One', 'Two'] }
const page: Roster = { start: 1, end: 7, countries: [entry] }
const inset = { start: 7, until: 9, spec: { slot: 'upperLeft' as const } }

test('credits reserve space next to the sidebar and clear before a theatre appears', () => {
  const [credits] = rosterPages([page], 9, [inset])
  const { x, w } = credits.box
  expect(x - w / 2).toBeGreaterThan(column.x + column.width)
  expect(x + w / 2).toBeLessThan(insetSlots.upperLeft.x + insetSlots.upperLeft.width)
  expect(() => rosterPages([{ ...page, end: 7.1 }], 9, [inset])).toThrow(/overlaps/)
  const lower = { ...inset, start: 0, spec: { slot: 'lowerLeft' as const } }
  expect(rosterPages([page], 9, [lower])).toHaveLength(1)
  expect(() => rosterPages([{ ...page, countries: Array(4).fill(entry) }], 9, [lower])).toThrow(/overlaps/)
  expect(() => rosterPages([{ ...page, countries: Array(8).fill(entry) }], 9, [])).toThrow(/Split/)
})

test('credits reject invalid intervals, blank names, missing roles and overlapping pages', () => {
  for (const [start, end] of [
    [-1, 1],
    [2, 2],
    [2, 10],
    [NaN, 2],
  ])
    expect(() => rosterPages([{ ...page, start, end }], 9, [])).toThrow(/timing/)
  expect(() => rosterPages([page, page], 9, [])).toThrow(/timing/)
  expect(() => rosterPages([{ ...page, countries: [] }], 9, [])).toThrow(/Empty/)
  for (const invalid of [{ name: ' ' }, { player: 'A\nB' }, { generals: [''] }])
    expect(() => rosterPages([{ ...page, countries: [{ ...entry, ...invalid }] }], 9, [])).toThrow(/entry/)
})

test('each country gets its own flag, main player and attributed generals', () => {
  const second = { tag: 'BBB', name: 'Другая', player: 'Player2', generals: ['Three'] }
  const [credits] = rosterPages([{ ...page, countries: [entry, second] }], 9, [])
  const lines: string[] = [],
    flags: string[] = []
  const ctx = new Proxy(
    { globalAlpha: 1 },
    {
      get: (target, key) =>
        key === 'fillText' ? (s: string) => lines.push(s) : (Reflect.get(target, key) ?? (() => {})),
    },
  ) as unknown as CanvasRenderingContext2D
  drawRoster(ctx, credits, 2, (tag) => {
    flags.push(tag)
    return undefined
  })
  expect(flags).toEqual(['AAA', 'BBB'])
  expect(lines).toEqual([
    'Страна',
    'Player',
    'ГЕНЕРАЛЫ',
    'One',
    'Two',
    'Другая',
    'Player2',
    'ГЕНЕРАЛ',
    'Three',
  ])
})
