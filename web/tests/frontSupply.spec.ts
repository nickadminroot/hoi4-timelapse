import { test, expect } from '@playwright/test'
import { empty, type Series } from '../src/data'
import { addSupply, supplyRatio } from '../src/supply'
import { frontDisplay, restoreDisplay, supplyText } from '../src/frontDisplay'
import { weeklyRows } from '../src/losses'

test('posting offsets keep zero, missing observations and clipping separate', () => {
  const n = { ...empty }
  const observations = [1, 100000, 2, 0, -1, 0]
  expect(supplyText(supplyRatio(n))).toBe('—')
  addSupply(n, observations, 1)
  expect(supplyRatio(n)).toBe(0)
  addSupply(n, [2, 200000], 100)
  expect(supplyText(supplyRatio(n))).toBe('≥50%')
  addSupply(n, observations, 2)
  expect(supplyRatio(n)).toBeNull()
  expect(supplyText(100)).toBe('100%')
})

test('migrate a saved default once and respect custom front layouts', () => {
  const s = { supply: [], frontKeys: weeklyRows } as unknown as Series
  const rows = ['field_artillery', 'tanks', 'planes', ...weeklyRows]
  expect(frontDisplay(s).rows).toContain('supply_ratio')
  expect(restoreDisplay(s, { version: 3, rows }).rows).toContain('supply_ratio')
  expect(restoreDisplay(s, { version: 4, rows }).rows).not.toContain('supply_ratio')
  expect(frontDisplay(s, { rows: [] }).rows).toEqual([])
})
