import { expect, test } from '@playwright/test'
import { fleetRows } from '../movie/navalPage'
import type { NavalData } from '../movie/navalData'
import type { Side } from '../movie/finaleData'

function navy() {
  return {
    output: { classes: {}, classUnits: { destroyer: { units: 12 }, convoy: { units: 719 } } },
    lost: { classes: {}, classUnits: { destroyer: { units: 8 } } },
    owned: { classes: {}, classUnits: { destroyer: { units: 29 } } },
    fleet: {
      matched: true,
      arrivals: { AA: 5 },
      classes: {
        destroyer: { start: 20, sunk: 7, extra: 5, liveIC: 3520, lostIC: 900 },
        carrier: { start: 1, sunk: 0, extra: 0, liveIC: null, lostIC: 0 },
      },
    },
  } as unknown as NavalData[Side]
}

test('the fleet sum covers opening and built hulls, without grants, convoys or lost unpriced ships counted as zero IC', () => {
  const { rows, totals } = fleetRows(navy(), ['destroyer', 'carrier', 'battleship'], true)
  expect(rows[0]).toMatchObject({
    start: 20,
    made: 12,
    total: 32,
    sunk: 7,
    remaining: 29,
    liveIC: 3520,
    lostIC: 900,
  })
  expect(rows[1]).toMatchObject({ start: 1, made: 0, total: 1, sunk: 0, liveIC: null })
  expect(rows[2]).toMatchObject({ start: 0, made: 0, total: 0, sunk: 0, liveIC: 0 })
  expect(totals).toMatchObject({ start: 21, made: 12, total: 33, sunk: 7, liveIC: null, lostIC: 900 })
})

test('an unmatched journal uses all confirmed sinkings and preserves incomplete counts', () => {
  const data = navy()
  data.output.classUnits!.destroyer.unitsLower = true
  expect(fleetRows(data, ['destroyer'], false).totals).toMatchObject({
    total: 32,
    lower: true,
    sunk: 8,
    lostIC: null,
  })
  delete data.fleet
  delete data.output.classUnits
  expect(fleetRows(data, ['destroyer'], false).totals).toMatchObject({
    start: null,
    made: null,
    total: null,
    sunk: 8,
  })
})
