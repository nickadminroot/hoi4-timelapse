import { expect, test } from '@playwright/test'
import { type Series, type Track, empty, readCount, frontIdentities } from '../src/data'
import { advantage, frontDisplay, frontNumber, maxRows } from '../src/frontDisplay'

const archive = {
  groundKeys: ['organisation', 'line_battalions', 'mobile_battalions', 'hardness_sum', 'soft_attack'],
  frontKeys: ['front_losses', 'reported_losses', 'estimated_losses', 'org_damage', 'air_org_damage', 'planes_lost'],
} as Series

test('compact front defaults, saved order, explicit empty list, older archives', () => {
  expect(frontDisplay(archive)).toEqual({
    primary: 'soldiers',
    rows: ['field_artillery', 'tanks', 'planes', 'org_damage', 'air_org_damage'],
    chart: 'front_losses',
  })
  expect(frontDisplay({} as Series)).toEqual({
    primary: 'soldiers',
    rows: ['field_artillery', 'tanks', 'planes'],
    chart: 'soldiers',
  })
  expect(
    frontDisplay(archive, {
      primary: 'hardness',
      rows: ['fill', 'hardness', 'wrong', 'planes_lost', 'fill', 'length'],
      chart: 'org_damage',
    }),
  ).toEqual({ primary: 'hardness', rows: ['fill', 'planes_lost'], chart: 'org_damage' })
  expect(frontDisplay(archive, { primary: 'length', rows: [], chart: 'wrong' })).toEqual({
    primary: 'soldiers',
    rows: [],
    chart: 'front_losses',
  })
  expect(
    frontDisplay(archive, {
      rows: [
        'divisions',
        'required',
        'fill',
        'tanks',
        'planes',
        'wings',
        'field_artillery',
        'organisation',
        'mobile_share',
        'hardness',
        'soft_attack',
        'reported_losses',
      ],
    }).rows,
  ).toHaveLength(maxRows)
})

test('only the loss split reverses, equal zero and missing observations remain distinct', () => {
  expect(advantage('tanks', 30, 10)).toBe(0.75)
  for (const k of ['front_losses', 'estimated_losses', 'reported_losses', 'loss_per_battle', 'planes_lost']) {
    expect(advantage(k, 30, 10)).toBe(0.25)
    expect(advantage(k, 0, 0)).toBe(0.5)
    expect(advantage(k, null, 0)).toBeNull()
    expect(advantage(k, 0, 10)).toBe(1)
  }
  expect(frontNumber('front_losses', 100, true)).toBe('≈100')
  expect(frontNumber('front_losses', 100, false)).toBe('100')
  expect(frontNumber('reported_losses', 10, true)).toBe('10')
  expect(frontNumber('hardness', 25)).toBe('≈25%')
  expect(frontNumber('org_damage', null)).toBe('—')
})

test('stock and combat history have different missing-value semantics', () => {
  expect(readCount(empty, 'organisation', archive)).toBe(0)
  expect(readCount(empty, 'planes_lost', archive)).toBeNull()
  expect(readCount(empty, 'hardness', archive)).toBeNull()
  const army = { ...empty, line_battalions: 8, hardness_sum: 1, mobile_battalions: 4 }
  expect(readCount(army, 'hardness', archive)).toBe(12.5)
  expect(readCount(army, 'mobile_share', archive)).toBe(50)
})

test('follow a renamed side across a reversal without merging opponents, branches or nonconsecutive tracks', () => {
  const track = (...pairs: string[][]): Track => ({
    a: 'A',
    b: 'B',
    points: pairs.map(([a, b], i) => [i + 1, 15, { [a]: empty, [b]: empty }]),
  })
  const same = [{ run: 1 }, { run: 1 }, { run: 1 }],
    A = ['A', 'B'],
    B = ['B', 'C']
  const t = track(A, B, ['D', 'B'])
  const groups = frontIdentities(t, same)
  expect(groups.get('A')).toEqual(['A', 'C', 'D'])
  expect(groups.get('A')).toBe(groups.get('D'))
  expect(groups.get('B')).toEqual(['B'])
  expect(frontIdentities(track(A, B, ['C', 'A']), same).get('A')).toEqual(['A'])
  expect(frontIdentities(track(A, ['C', 'D']), same).get('A')).toEqual(['A'])
  expect(frontIdentities(track(A, B), [same[0], { run: 2 }]).get('A')).toEqual(['A'])
  t.points.splice(1, 1)
  expect(frontIdentities(t, same).get('A')).toEqual(['A'])
})
