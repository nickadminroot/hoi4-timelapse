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

test('the warship subtotal excludes grants and convoys and preserves unknown hull costs', () => {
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

test('convoy pools and losses contribute once even when the warship ledger matches', () => {
  const data = navy()
  data.convoyStart = 80
  data.convoyOwned = { ...data.owned, units: 749, value: 3000, lower: false }
  data.convoyLost = { ...data.lost, units: 50, value: 200, lower: false }
  const { rows, totals } = fleetRows(data, ['destroyer', 'convoy'], true)
  expect(rows[1]).toMatchObject({
    start: 80,
    made: 719,
    total: 799,
    remaining: 749,
    sunk: 50,
    pricedIC: 3200,
  })
  expect(totals).toMatchObject({
    start: 100,
    made: 731,
    total: 831,
    remaining: 778,
    sunk: 57,
    pricedIC: 7620,
  })
  data.lost.classes = {}
  data.lost.classUnits = { destroyer: { units: 8 } }
  expect(fleetRows(data, ['destroyer', 'convoy'], false).totals).toMatchObject({
    lostIC: null,
    partialLostIC: true,
    pricedLostIC: 200,
  })
  data.convoyStart = null
  data.convoyOwned.value = null
  expect(fleetRows(data, ['convoy'], true).totals).toMatchObject({
    start: null,
    total: null,
    remaining: 749,
    pricedIC: 200,
    partialIC: true,
    partialLostIC: false,
  })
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

test('paired bars preserve observed live and sunk IC when hulls disappear between saves', () => {
  const data = navy()
  data.output.unitsLower = true
  data.owned.classes.destroyer = 4000
  data.lost.classes.destroyer = 1100
  data.output.classUnits!.carrier = { unitsLower: true }
  const { rows, totals } = fleetRows(data, ['destroyer', 'carrier', 'battleship'], false, true)
  expect(rows[0]).toMatchObject({ total: 32, extra: 5, sunk: 8, liveIC: 4000, lostIC: 1100 })
  expect(rows[1]).toMatchObject({ made: null, lower: true })
  expect(rows[2]).toMatchObject({ made: 0, total: 0, sunk: 0, liveIC: 0, lostIC: 0 })
  expect(totals).toMatchObject({ made: null, extra: 5, lower: true, liveIC: 4000, lostIC: 1100 })
  delete data.owned.classes.destroyer
  expect(fleetRows(data, ['destroyer'], false, true).totals.liveIC).toBeNull()
})

test('two fleets keep known IC on the same scale when one alliance has dissolved', () => {
  const data = navy()
  data.owned.classes.destroyer = 4000
  data.lost.classes.destroyer = 1100
  const intact = fleetRows(data, ['destroyer'], false)
  expect(intact.totals).toMatchObject({ pricedIC: 5100, partialIC: false })
  delete data.owned.classUnits
  data.owned.classes = {}
  for (const triple of [false, true]) {
    const { rows, totals } = fleetRows(data, ['destroyer'], false, triple)
    expect(rows[0]).toMatchObject({ remaining: null, liveIC: null, sunk: 8, lostIC: 1100 })
    expect(totals).toMatchObject({ pricedIC: 1100, partialIC: true, liveIC: null })
  }
})
