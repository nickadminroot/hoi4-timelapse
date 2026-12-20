import { expect, test } from '@playwright/test'
import { contacts } from '../src/contacts'
import type { Front } from '../src/data'

const front = (track: number, ...ids: number[]) => ({ track, edges: ids.map((id) => [id, 3, 4]) }) as Front
const ids = (rows: Front[]) => rows.flatMap((f) => f.edges.map((e) => e[0]))

test('unmoved front stays at full opacity throughout playback', () => {
  const before = front(7, 4, 11, 12)
  const { fixed, leaving, arriving } = contacts([before], [front(7, 4, 11, 12)])
  expect(fixed[0]).toBe(before)
  expect([...leaving, ...arriving]).toEqual([])
})
test('front split and simultaneous territorial changes do not flash stationary parts', () => {
  const { fixed, leaving, arriving } = contacts(
    [front(1, 4, 5, 6), front(2, 7)],
    [front(1, 4, 8), front(3, 6, 7)],
  )
  expect(ids(fixed)).toEqual([4, 6, 7])
  expect(ids(leaving)).toEqual([5])
  expect(ids(arriving)).toEqual([8])
})
