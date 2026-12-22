import { expect, test } from '@playwright/test'
import type { Replay, Moment, Occurrence } from '../src/data'
import { episodeBadge } from '../src/eventBadge'
import { episodeKey, stage } from '../src/episodes'
import { incidents, incidentBadge } from '../movie/events'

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
      samples: [
        { frame: 2, province, count: [33, 17], lost: [0, 2, 0] },
        { frame: 3, province, count: [35, 17], lost: [1, 4, 0] },
      ],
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
const moment = (i: number, clock = i) => ({ left: { i, stamp: { run: 1 } }, clock }) as Moment

test('the studio keeps both flags, separates participants from losses and honours the result hold', () => {
  const read = (i: number, clock = i) =>
    incidentBadge(repo, moment(i, clock), b, { ...spec, sides: ['Запад', 'Восток'] })!.badge
  expect(read(1).title).toBe('')
  expect(read(1).rows).toEqual([
    ['Запад / Восток'],
    [{ flags: ['A'] }, '33', { icon: 'ship' }, '17', { flags: ['B'] }],
    [{ icon: 'sunk' }, 'Потоплено 0 : 2'],
  ])
  expect(read(2).rows[1][1]).toBe('35')
  expect(read(2).rows[2]).toContain('Потоплено 1 : 4')
  expect(read(3).rows[1]).toEqual(read(2).rows[1])
  expect(read(3).title).toBe('')
  expect(read(3, 300).rows[2]).toEqual([{ icon: 'sunk' }, 'Потоплено 1 : 7'])
})

test('the naval result itself replaces the heading, with or without confirmed sinkings', () => {
  const result = stage(repo, moment(3), b)!
  if (!('losses' in result)) throw Error('Expected a naval battle')
  const live = episodeBadge(b, stage(repo, moment(2), b)!)
  expect(live.title).toBe('Морской бой')
  expect(episodeBadge(b, result)).toMatchObject({
    title: '',
    rows: [live.rows[0], [{ icon: 'sunk' }, 'Потоплено 1 : 7']],
  })
  expect(episodeBadge(b, { ...result, losses: [0, 0, 0] })).toMatchObject({
    title: '',
    rows: [live.rows[0], ['Без потоплений']],
  })
})

test('reports without a combat roster reveal only confirmed losses up to this date', () => {
  const e = {
    ...b,
    episode: {
      ...b.episode,
      samples: [],
      sunk: [
        { frame: 2, side: 1 },
        { frame: 3, side: 2 },
        { frame: 4, side: 0 },
      ],
      lost: [1, 1, 1],
    },
  } as Occurrence
  const read = (i: number) => incidentBadge(repo, moment(i), e, spec)!.badge
  expect(read(1).rows).toEqual([[{ flags: ['A'] }, '0', { icon: 'sunk' }, '1', { flags: ['B'] }]])
  expect(read(2).rows[1]).toContain('Ещё 1 без указания стороны')
  expect(read(3).rows[0][1]).toBe('1')
  expect(read(3).title).toContain('Потоплено кораблей')
})

test('the film pin remains fixed after the division centre moves and through the final caption', () => {
  const e = {
    frame: 2,
    province: 14,
    a: 'A',
    episode: {
      type: 'pocket',
      end: 4,
      reason: 'destroyed',
      lost: 1,
      roster: [],
      samples: [
        { frame: 2, province: 14, ring: true, count: 1, people: 10 },
        { frame: 3, province: 27, ring: true, count: 1, people: 9 },
      ],
    },
  } as Occurrence
  for (const i of [1, 2, 3, 2, 1]) expect(incidentBadge(repo, moment(i), e, spec)?.id).toBe(14)
})
