import { expect, test } from '@playwright/test'
import type { Moment, Occurrence, Replay } from '../src/data'
import { eventCaption, stage } from '../src/episodes'
import { eventHold, eventHours, eventPulse, placeEvent } from '../src/eventPulse'

test('the spokes converge before the caption, then fade without a second burst', () => {
  const at = (time: number) => eventPulse(time, eventHold - time, time)
  expect(at(0).radius).toBeGreaterThan(2 * at(0.15).radius)
  expect(at(0.07).radius).toBeLessThan(at(0).radius)
  expect(at(0.35).text).toBe(0)
  expect(at(0.5).text).toBeGreaterThan(0)
  expect(at(0.5).text).toBeLessThan(1)
  expect(at(0.72).text).toBe(1)
  expect(at(2.1).text).toBeLessThan(1)
  expect(at(eventHold).text).toBe(0)
  expect(at(eventHold).ring).toBe(0)
  expect(eventPulse(4, 9, -7)).toMatchObject({ text: 0, ring: 1, reserve: false })
  expect(eventPulse(0.5, 2.5, -0.1).text).toBe(0)
  expect(eventPulse(1.1, 1.9, 0.5).text).toBe(1)
})

test('the position follows sparse observations on the replay clock, including after seeking back', () => {
  const e = {
    frame: 1,
    province: 5,
    a: 'A',
    episode: {
      type: 'pocket',
      end: 4,
      reason: 'escaped',
      out: 2,
      roster: [],
      samples: [
        { frame: 1, province: 5, people: 371, count: 1, ring: false },
        { frame: 3, province: 8, people: 592, count: 2, ring: true },
      ],
    },
  } as Occurrence
  const r = { clock: [0, 12, 72, 120], meta: { frames: [{ run: 1 }] } } as Replay
  const at = (i: number, clock: number, run = 1) =>
    stage(r, { left: { i, stamp: { run } }, clock } as Moment, e)
  const midway = at(1, 36)!
  expect(midway).toMatchObject({ t: 0.5, province: 5, next: 8, age: 36 })
  expect(at(3, 120)?.finished).toBe(true)
  expect(at(3, 120 + eventHours * eventHold)).toBeUndefined()
  expect(at(1, 36)).toEqual(midway)
  expect(at(1, 36, 2)).toBeUndefined()
  expect(eventCaption(e.episode!, 1)).toContain('Отрезаны по суше')
  expect(eventCaption(e.episode!, 4)).toContain('Вышло 2 див.')
})

test('a caption stays beside the moving site when an adjacent front figure leaves', () => {
  const ctx = { measureText: () => ({ width: 120 }) } as unknown as CanvasRenderingContext2D
  const lines = ['Морской бой']
  const p = placeEvent(ctx, { x: 300, y: 300 }, lines, 1, 800, (b) => b.x > 300, 1)!
  const next = placeEvent(ctx, { x: 303, y: 301 }, lines, 1, 800, () => true, 1.04, p.placement)!
  expect(next.box.x - p.box.x).toBe(3)
  expect(next.box.y - p.box.y).toBe(1)
})
