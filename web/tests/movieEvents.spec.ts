import { expect, test } from '@playwright/test'
import type { Replay, Moment, Occurrence } from '../src/data'
import { episodeKey } from '../src/episodes'
import { incidents, incidentText } from '../movie/events'

const battle = (province: number) =>
  ({
    frame: 2,
    province,
    episode: {
      type: 'naval',
      number: 17,
      end: 4,
      parties: [['A'], ['B']],
      lost: [1, 7, 0],
      samples: [{ frame: 2, count: [33, 17], lost: [0, 2, 0] }],
    },
  }) as Occurrence
const a = battle(14),
  b = battle(27)
const repo = {
  meta: { events: [a, b], frames: Array(5).fill({ run: 1, date: '1941-06-22 00:00' }) },
  clock: [0, 1, 2, 3, 4],
} as unknown as Replay
const spec = { key: episodeKey(b)!, hold: 3 }
test('simultaneous battles with a reused naval number keep distinct positions and respect pacing', () => {
  const [entry] = incidents(repo, { from: 1, to: 5, seconds: 12, events: [spec] }, (t) => 4 * t * t)
  expect(entry.e).toBe(b)
  expect(entry.start).toBeCloseTo(6)
  expect(entry.until).toBeCloseTo(12 * Math.sqrt(0.75) + 3)
  expect(episodeKey(a)).not.toBe(episodeKey(b))
  expect(() =>
    incidents(repo, { from: 1, to: 5, seconds: 12, events: [{ key: 'sea-17' }] }, (t) => t * 4),
  ).toThrow()
})
test('do not reveal final losses during combat or infer missing ships', () => {
  const read = (i: number) => incidentText(repo, { left: { i } } as Moment, b, spec, { A: 'A', B: 'B' })
  expect(read(1).lines[2]).toContain('0 : 2')
  expect(read(1).lines[2]).not.toContain('1 : 7')
  expect(read(3).lines[2]).toContain('1 : 7')
  expect(read(3).lines[2]).toContain('22 июн')
})
