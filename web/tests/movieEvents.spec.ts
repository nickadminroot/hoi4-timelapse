import { expect, test } from '@playwright/test'
import type { Replay, Moment, Occurrence } from '../src/data'
import { episodeBadge } from '../src/eventBadge'
import { episodeKey, stage } from '../src/episodes'
import { freeCaption, incidents, incidentBadge, withPockets } from '../movie/events'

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

test('a pocket correction keeps the naval journal intact and honours the last known flag', () => {
  const e = {
    frame: 2,
    province: 14,
    a: 'A',
    members: ['A', 'B'],
    episode: {
      type: 'pocket',
      end: 2,
      reason: 'destroyed',
      lost: 1,
      out: 1,
      roster: [
        { id: 1, first: 1, until: 2, status: 'out', tag: 'A' },
        { id: 2, first: 1, until: 2, status: 'lost', tag: 'B' },
      ],
      samples: [{ frame: 2, province: 14, ring: false, count: 0, people: 0 }],
    },
  } as Occurrence
  const old = { ...e, members: ['A'] }
  const before = [a, old, b]
  expect(withPockets(before, [e])).toEqual([a, b, e])
  expect(before[1].members).toEqual(['A'])
  expect(() => withPockets(before, [e, e])).toThrow(/supplement/)
  expect(() => withPockets(before, [b])).toThrow(/supplement/)
  const result = incidentBadge(repo, moment(1), e, { key: episodeKey(e) }, { samples: {}, lost: 1 })!
  expect(result.badge.title).toBe('Вероятное отсечение')
  expect(result.badge.rows).toEqual([
    [{ flags: ['B'] }, 'Потери ≈1 (1 танк.) див.'],
    [{ icon: 'escaped' }, 'Вышло 1 див.'],
  ])
})

test('a crowded caption searches the edges of occupied positions before giving up', () => {
  const point = { x: 150, y: 140 },
    bounds = { w: 300, h: 290 }
  const box = freeCaption(
    point,
    { w: 150, h: 55 },
    bounds,
    [{ ...point, w: 260, h: 74 }],
    (b) => Math.abs(b.y - point.y) > 65 && b.y > 0 && b.y < bounds.h,
  )
  expect(box?.x).toBe(150)
  expect(Math.abs(box!.y - point.y)).toBeGreaterThan(65)
  expect(freeCaption(point, bounds, bounds, [], () => false)).toBeUndefined()
})

test('the studio shows tank subsets at the observation and each outcome without spoiling the result', () => {
  const e = {
    frame: 2,
    province: 14,
    a: 'A',
    episode: {
      type: 'pocket',
      end: 4,
      reason: 'escaped',
      lost: 2,
      out: 1,
      unknown: 0,
      roster: [
        { id: 1, tag: 'A', first: 2, until: 3, status: 'lost' },
        { id: 2, tag: 'A', first: 2, until: 4, status: 'lost' },
        { id: 3, tag: 'A', first: 3, until: 4, status: 'out' },
      ],
      samples: [
        { frame: 2, province: 14, ring: true, count: 2, people: 42 },
        { frame: 3, province: 14, ring: true, count: 2, people: 37 },
      ],
    },
  } as Occurrence
  const armor = { samples: { 2: 1, 3: 0 }, lost: 1, out: 1 }
  const read = (i: number) => incidentBadge(repo, moment(i), e, { key: episodeKey(e) }, armor)!.badge
  expect(read(1).rows).toEqual([[{ flags: ['A'] }, '2 (1 танк.) див.', { icon: 'soldier' }, '42']])
  expect(read(1).small).toEqual([{ flags: ['A'] }, '2 (1 танк.) див.'])
  expect(read(2).rows[0][1]).toBe('2 див.')
  expect(read(3)).toMatchObject({
    title: 'Вышло 1 (1 танк.) из 3 (2 танк.) див.',
    rows: [[{ flags: ['A'] }, 'Потери ≈2 (1 танк.) див.']],
    small: [{ flags: ['A'] }, { icon: 'lost' }, '≈2 (1 танк.)', { icon: 'escaped' }, '1 (1 танк.)'],
  })
  expect(read(4)).toEqual(read(3))
  expect(read(2).small).toEqual([{ flags: ['A'] }, '2 див.'])
  expect(incidentBadge(repo, moment(1), e, spec)!.badge.rows[0][1]).toBe('2 див.')
})

test('an unresolved pocket reports only losses already observed and keeps the surviving force visible', () => {
  const e = {
    frame: 2,
    province: 14,
    a: 'A',
    episode: {
      type: 'pocket',
      end: null,
      lost: 2,
      roster: [
        { id: 1, tag: 'A', first: 2, until: 3, status: 'lost' },
        { id: 2, tag: 'A', first: 2, until: 4, status: 'lost' },
        { id: 3, tag: 'A', first: 2, until: null, status: 'inside' },
      ],
      samples: [2, 3, 4].map((frame) => ({ frame, province: 14, ring: true, count: 5 - frame, people: 20 })),
    },
  } as Occurrence
  const read = (i: number) =>
    incidentBadge(repo, moment(i), e, spec, { samples: {}, lostAt: [4] })!.badge.rows
  expect(read(1)).toHaveLength(1)
  expect(read(2)[1]).toEqual([{ icon: 'lost' }, 'Потери ≈1 див.'])
  expect(read(3)).toEqual([
    [{ flags: ['A'] }, '1 див.', { icon: 'soldier' }, '20'],
    [{ icon: 'lost' }, 'Потери ≈2 (1 танк.) див.'],
  ])
  expect(read(1)).toHaveLength(1)
})

test('journal markers use the combat clock across a long gap and never cross a rollback', () => {
  const e = {
    frame: 2,
    province: 3,
    members: ['A'],
    episode: {
      type: 'loss',
      hours: 110,
      end: 2,
      lost: 1,
      samples: [],
      roster: [{ id: 1 }],
      nearby: [],
    },
  } as Occurrence
  const r = {
    clock: [0, 720],
    meta: {
      frames: [
        { run: 1, hours: 100 },
        { run: 1, hours: 820 },
      ],
      events: [e],
    },
  } as Replay
  const key = episodeKey(e)
  const cut = { from: 1, to: 2, seconds: 72, events: [{ key }] }
  expect(stage(r, moment(0, 9), e)).toBeUndefined()
  expect(stage(r, moment(0, 10), e)).toMatchObject({
    finished: true,
    closing: 0,
  })
  expect(stage(r, moment(1, 720), e)).toBeUndefined()
  expect(stage(r, moment(1, 720), e, 84, true)).toMatchObject({
    finished: true,
    closing: 0,
  })
  expect(incidents(r, cut, (t) => t * 720)[0].start).toBeCloseTo(1)
  expect(
    incidents(r, { ...cut, events: [{ key, resultLeadHours: 100 }] }, (t) => t * 720)[0].start,
  ).toBeCloseTo(62)
  r.meta.frames[0].hours = 110
  expect(incidents(r, cut, (t) => t * 720)[0].start).toBe(0)
  r.meta.frames[0].run = 0
  expect(stage(r, moment(0, 10), e)).toBeUndefined()
})
