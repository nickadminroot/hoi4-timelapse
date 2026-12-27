import { expect, test } from '@playwright/test'
import type { Pocket } from '../src/episodes'
import { divisionCount, lossText, pocketLosses, type PocketUnits } from '../movie/pocketLosses'

const ep: Pocket = {
  type: 'pocket',
  reason: 'escaped',
  end: 3,
  lost: 1,
  out: 1,
  unknown: 0,
  roster: [
    { id: 1, tag: 'A', first: 1, until: 3, status: 'lost' },
    { id: 2, tag: 'B', first: 1, until: 3, status: 'out' },
  ],
  samples: [{ frame: 1, province: 2, people: 100, count: 2, lost: 0, ring: true }],
}
const data: PocketUnits = {
  1: { 1: { tank: true, drop: { people: 8, ic: 15 } }, 2: { tank: true, drop: { people: 0, ic: 0 } } },
  2: { 1: { tank: true, lost: { people: 42, ic: 45 } }, 2: { tank: false, drop: { people: 15, ic: 10 } } },
}

test('only tank divisions at observation and at destruction, no zero parentheses', () => {
  expect(divisionCount(1, 1)).toBe('1 дивизия (1 танковая)')
  expect(divisionCount(4, 2)).toBe('4 дивизии (2 танковые)')
  expect(divisionCount(11, 5)).toBe('11 дивизий (5 танковых)')
  expect(divisionCount(21, 0)).toBe('21 дивизия')
  expect(divisionCount(22, 11)).toBe('22 дивизии (11 танковых)')
  const full = pocketLosses(data, ep, ep.roster, 1, 1, 3, 1, false)
  expect(full).toMatchObject({ tanks: 2, lostTanks: 1, people: 65, ic: 70 })
  expect(lossText(full)).toContain('65 чел.')
  expect(lossText(full)).toContain('70 IC')
})

test('a clip omits future losses, inferred wipeouts use previous save, missing costs stay unknown', () => {
  expect(pocketLosses(data, ep, ep.roster, 2, 1, 2, 0, false)).toMatchObject({
    tanks: 1,
    lostTanks: 0,
    people: 8,
    ic: 15,
  })
  const inferred = pocketLosses(data, ep, ep.roster, 3, 3, 3, 1, true)
  expect(inferred).toMatchObject({ tanks: 1, lostTanks: 1, people: 42, ic: 45 })
  const missing = pocketLosses({}, ep, ep.roster, 3, 3, 3, 1, true)
  expect(missing).toMatchObject({ people: null, ic: null })
  expect(lossText(missing)).toBe('Потери неизвестны')
  const partial = pocketLosses(
    { ...data, 2: { ...data[2], 1: { tank: true, lost: { people: 42, ic: null } } } },
    ep,
    ep.roster,
    1,
    1,
    3,
    1,
    false,
  )
  expect(lossText(partial)).toContain('≥25 IC')
})
