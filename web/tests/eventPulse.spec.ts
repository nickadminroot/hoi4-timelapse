import { expect, test } from '@playwright/test'
import type { Moment, Occurrence, Replay } from '../src/data'
import { battleDate, episodeKey, site, stage } from '../src/episodes'
import { eventHold, eventHours, eventPulse, placeEvent } from '../src/eventPulse'
import { cityBadge, episodeBadge, layoutBadge } from '../src/eventBadge'

test('one entrance, a persistent observation and a legible result without a second burst', () => {
  const at = (hours: number) =>
    eventPulse(hours / eventHours, eventHold - (hours - 120) / eventHours, (hours - 120) / eventHours)
  expect(at(0).radius).toBeGreaterThan(2 * at(8).radius)
  expect(at(4).radius).toBeLessThan(at(0).radius)
  expect(at(0).body).toBeGreaterThan(0.5)
  expect(at(12).text).toBe(1)
  expect(at(62).text).toBeLessThan(1)
  expect(at(72)).toMatchObject({ text: 0, body: 1, expand: 0, ring: 1 })
  for (let t = 8; t <= 204; t++) expect(at(t).radius).toBe(at(8).radius)
  expect(at(120).text).toBeGreaterThan(0.5)
  expect(at(180).text).toBe(1)
  expect(at(196).body).toBeLessThan(1)
  expect(at(204)).toMatchObject({ text: 0, body: 0, ring: 0 })
  expect(eventPulse(0.1, 2.5, -0.1)).toMatchObject({ text: 0, expand: 0 })
  expect(eventPulse(0, eventHold, 0).text).toBeGreaterThan(0.5)
  expect(eventPulse(10, Infinity, -Infinity)).toMatchObject({ text: 0, body: 1, ring: 1 })
})

const pocket = {
  frame: 1,
  province: 5,
  a: 'A',
  members: ['A', 'B'],
  episode: {
    type: 'pocket',
    end: 5,
    reason: 'escaped',
    out: 1,
    lost: 1,
    roster: [
      { id: 1, first: 1, until: 4, tag: 'A', status: 'lost' },
      { id: 2, first: 3, until: 5, tag: 'B', status: 'out' },
    ],
    samples: [
      { frame: 1, province: 5, people: 371, count: 1, ring: false },
      { frame: 3, province: 8, people: 592, count: 2, ring: true },
      { frame: 4, province: 6, people: 221, count: 1, ring: true },
    ],
  },
} as Occurrence
const repo = { clock: [0, 12, 72, 96, 120], meta: { frames: [{ run: 1 }] } } as Replay
const at = (i: number, clock: number, run = 1) =>
  stage(repo, { left: { i, stamp: { run } }, clock } as Moment, pocket)

test('the pin stays at the original site during advances, results, seeks and rewinds', () => {
  expect(site(pocket, 3)).toBe(8)
  expect(site(pocket, 4)).toBe(6)
  for (const hour of [0, 36, 72, 90, 96, 120, 200, 120, 72, 36, 96]) {
    const i = repo.clock.findLastIndex((t) => t <= hour)
    expect(at(i, hour)).toMatchObject({ province: 5, age: hour, finished: hour >= 120 })
  }
  expect(at(4, 120 + eventHours * eventHold)).toBeUndefined()
  expect(at(1, 36, 2)).toBeUndefined()
})

test('the observation follows the current garrison while the result includes all participants', () => {
  const badge = (i: number) => episodeBadge(pocket, at(i, repo.clock[i])!)
  expect(badge(0)).toMatchObject({
    title: 'Отрезаны по суше',
    icon: 'isolated',
    rows: [[{ flags: ['A'] }, '1 див.', { icon: 'soldier' }, '371']],
  })
  expect(badge(2)).toMatchObject({
    title: 'В окружении',
    icon: 'division',
    rows: [[{ flags: ['A', 'B'] }, '2 див.', { icon: 'soldier' }, '592']],
  })
  expect(badge(3).small).toEqual([{ flags: ['B'] }, '1 див.'])
  expect(badge(4)).toMatchObject({
    title: 'Вышло 1 из 2 див.',
    icon: 'escaped',
    rows: [[{ flags: ['A', 'B'] }, 'Потери ≈1 див.']],
  })
  expect(badge(1)).toEqual(badge(0))
})

test('a caption keeps the same edge next to the pin when the map pans and the heading folds', () => {
  const p = placeEvent({ x: 300, y: 300 }, { w: 120, h: 50 }, 1, 800, (b) => b.x > 300, 1)!
  const next = placeEvent({ x: 303, y: 301 }, { w: 90, h: 25 }, 1, 800, () => true, 1.04, p.placement)!
  expect(next.box.x - next.box.w / 2 - (p.box.x - p.box.w / 2)).toBe(3)
  expect(next.box.y - p.box.y).toBe(1)
})

test('extra flags cannot read as the thousands of a division count', () => {
  const ctx = {
    measureText: (s: string) => ({ width: s.length * 10 }),
  } as unknown as CanvasRenderingContext2D
  const live = at(0, 0)!
  live.parties = [['A', 'B', 'C', 'D', 'E']]
  live.values[0].value = '272'
  const badge = episodeBadge(pocket, live)
  for (const width of [800, 300]) {
    const label = layoutBadge(ctx, { x: 50, y: 200 }, badge, eventPulse(0, 10, -5), 1, width, () => true, 1)!
    expect(label.small).toBe(width === 300)
    expect(label.rows[0].cells.slice(3, 5).map((c) => c.cell)).toEqual(['(+2)', '272 див.'])
  }
})

test('a tight space keeps the flag and live division count even when the headline cannot fit', () => {
  const ctx = {
    measureText: (s: string) => ({ width: s.length * 10 }),
  } as unknown as CanvasRenderingContext2D
  const city = cityBadge('Город', 'B', 'Страна')
  expect(city.small).toEqual(['Город', '→', { flags: ['B'] }])
  const live = episodeBadge(pocket, at(0, 0)!)
  const place = layoutBadge(
    ctx,
    { x: 300, y: 300 },
    live,
    eventPulse(0, 10, -5),
    1,
    800,
    (b) => b.w < 120,
    1,
  )!
  expect(place.small).toBe(true)
  expect(place.rows[0].cells.map((c) => c.cell)).toEqual(live.small)
})

test('an instant overrun has its own marker, exact journal date and separate local estimate', () => {
  const e = {
    ...pocket,
    kind: 'overrun',
    episode: {
      type: 'overrun',
      end: 1,
      hours: 60799147,
      lost: 3,
      reason: 'overrun',
      samples: [{ frame: 1, province: 5 }],
      roster: [{ tank: true }, { tank: true }, { tank: false }],
      nearby: Array.from({ length: 4 }, () => ({ tank: true })),
    },
  } as Occurrence
  const show = (clock: number) => stage(repo, { left: { i: 0, stamp: { run: 1 } }, clock } as Moment, e)
  expect(battleDate(60799147)).toBe('1940-07-17 19:00')
  expect(episodeKey(e)).not.toBe(episodeKey(pocket))
  expect(episodeBadge(e, show(0)!)).toMatchObject({
    title: 'Уничтожение при отходе',
    icon: 'overrun',
    rows: [
      [{ flags: ['A', 'B'] }, { icon: 'lost' }, '3 див. (2 танк.)'],
      ['Всего в районе ≈ 7 див. (6 танк.)'],
    ],
  })
  expect(show(eventHold * eventHours)).toBeUndefined()
  expect(show(0)?.finished).toBe(true)
})

test('a journal match without an overrun keeps a separate estimate and stable link', () => {
  const e = {
    ...pocket,
    kind: 'loss',
    members: ['GER'],
    episode: {
      type: 'loss',
      reason: 'loss',
      hours: 60799147,
      end: 1,
      lost: 1,
      roster: [{ id: 8, tank: true }],
      nearby: [],
      samples: [{ frame: 1, province: 5 }],
    },
  } as Occurrence
  const v = stage(repo, { left: { i: 0, stamp: { run: 1 } }, clock: 0 } as Moment, e)!
  expect(episodeKey(e)).toBe(`loss-1-${e.province}-60799147-GER-8`)
  expect(episodeBadge(e, v)).toMatchObject({
    icon: 'lost',
    title: 'Вероятная гибель дивизий',
    rows: [[{ flags: ['GER'] }, { icon: 'lost' }, '≈ 1 див. (1 танк.)']],
  })
})
