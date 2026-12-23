import { expect, test } from '@playwright/test'
import { api, playable, type Campaign, type Job } from '../src/data'

test('archiving takes only the selected entry offline', () => {
  const entry = { id: 'a' } as Campaign
  const job = { id: 'a', status: 'running' } as Job
  expect(playable(entry, job)).toBe(false)
  expect(playable({ ...entry, id: 'b' }, job)).toBe(true)
  expect(playable({ ...entry, archived: true })).toBe(false)
  expect(playable(entry, { ...job, status: 'error' })).toBe(true)
})

test('a restored campaign uses fresh responses with the same bookmark id', () => {
  const c = { id: 'a', revision: 'r2', camps: 'GER' } as Campaign
  expect(api(c, 'meta')).toBe('/api/a/meta?rev=r2')
  expect(api(c, 'forces/1?code=USA')).toBe('/api/a/forces/1?code=USA&camps=GER&rev=r2')
})
