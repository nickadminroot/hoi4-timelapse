import { expect, test } from '@playwright/test'
import { annualBalance, balanceBands, stackValue } from '../movie/annualBalance'
import type { Side, Totals } from '../movie/finaleData'
import { leaseLegend } from '../movie/lendLeasePage'
import type { PageArt } from '../movie/pageArt'
import type { Replay } from '../src/data'
import type { Scene } from '../movie/scene'

const sides: Side[] = ['F:A', 'F:B']
const source = { from: 'F:A', to: 'F:B', frame: 2, year: 1940, source: 'diplomacy' }
function report() {
  const data = {
    years: [1940],
    ends: [3],
    lendLease: {
      significant: true,
      flows: [
        { ...source, group: 'tanks', type: 'medium', units: 2, ic: 20 },
        { ...source, group: 'air', type: 'fighter', units: 3, ic: 60 },
        { ...source, group: 'general', type: 'infantry', units: 8, ic: 4, source: 'origion' },
      ],
      losses: [
        { ...source, group: 'tanks', type: 'medium', units: 1, ic: 10 },
        // Losses may include the prior year's deliveries.
        { ...source, group: 'air', type: 'fighter', units: 4, ic: 80 },
        { ...source, group: 'general', type: 'infantry', units: 6, ic: 3 },
      ],
    },
    sides: Object.fromEntries(
      sides.map((side) => [
        side,
        {
          production: { tanks: { 1940: 100 }, air: { 1940: 200 }, general: { 1940: 50 } },
          productionTypes: {
            tanks: { medium: { 1940: 100 } },
            air: { fighter: { 1940: 200 } },
            general: { infantry: { 1940: 50 } },
          },
          units: {
            production: { tanks: { 1940: 10 }, air: { 1940: 10 }, general: { 1940: 100 } },
            productionTypes: {
              tanks: { medium: { 1940: 10 } },
              air: { fighter: { 1940: 10 } },
              general: { infantry: { 1940: 100 } },
            },
          },
          groundLosses: {
            tanks: { 1940: { value: 30, units: 3 } },
            general: { 1940: { value: 5, units: 10 } },
          },
          groundLossTypes: {
            tanks: { medium: { 1940: { value: 30, units: 3 } } },
            general: { infantry: { 1940: { value: 5, units: 10 } } },
          },
          airLossTypes: { fighter: { 1940: { value: 100, units: 5 } } },
          aircraft: { fighter: { 1940: 5 } },
          aircraftIC: { fighter: { 1940: 100 } },
          airGaps: [],
        },
      ]),
    ),
  } as unknown as Totals
  return data
}
for (const [metric, moved, units, lost, donorGain, donorDeficit] of [
  ['production', 84, 13, 93, 11, 20],
  ['tankProduction', 20, 2, 10, 10, 0],
  ['aircraftProduction', 60, 3, 80, 0, 20],
  ['equipmentProduction', 4, 8, 3, 1, 0],
] as const) {
  test(`${metric} splits receipts, owned losses and signed balance by donor`, () => {
    const stats = report()
    const original = structuredClone(stats)
    const chart = annualBalance({} as Replay, {} as Scene, stats, metric, sides)
    const [sender, receiver] = chart.columns[0],
      [own, debit] = chart.losses!.columns[0]
    expect(receiver.value! - sender.value!).toBe(2 * moved)
    expect(receiver.units!.value! - sender.units!.value!).toBe(2 * units)
    expect(receiver.bands.at(-1)?.donor).toBe('F:A')
    expect(sender.bands.some((b) => b.donor)).toBe(false)
    expect(own.value).toEqual(debit.value)
    if (metric !== 'production') expect(own.units!.value).toEqual(debit.units!.value)
    const colored = (bands: typeof receiver.bands) =>
      bands.filter((b) => b.donor === 'F:A').reduce((s, b) => s + b.amount, 0)
    expect(colored(receiver.bands)).toBe(moved)
    expect(colored(debit.bands)).toBe(lost)
    const { gain, deficit } = balanceBands(receiver, debit, metric)
    expect(colored(gain.bands)).toBe(donorGain)
    expect(colored(deficit.bands)).toBe(donorDeficit)
    expect(gain.value! - deficit.value!).toBe(receiver.value! - debit.value!)
    expect(stats).toEqual(original)
  })
}

test('lend-lease figures follow the route even on a wide sheet', () => {
  const chart = annualBalance({} as Replay, {} as Scene, report(), 'tankProduction', sides)
  const calls: [string, number, number, number, number, string][] = []
  const art = {
    c: { measureText: () => ({ width: 250 }) },
    names: { 'F:A': 'A', 'F:B': 'B' },
    accent: { 'F:A': 'blue' },
    bar: () => {},
    label: (...args: (typeof calls)[number]) => calls.push(args),
  } as unknown as PageArt
  leaseLegend(art, chart, 100, 250, 2500)
  expect(calls.at(-1)![1] - calls.at(-2)![1]).toBe(250 + 28)
  expect(calls.at(-1)![5]).toBe('left')
})

test('a transfer with only IC preserves known types, donor credit and the signed deficit', () => {
  const stats = report()
  stats.lendLease!.flows.push({
    ...stats.lendLease!.flows[0],
    group: 'unknown',
    type: 'unknown',
    units: null,
    ic: 17,
  })
  const chart = annualBalance({} as Replay, {} as Scene, stats, 'production', sides)
  const [sender, receiver] = chart.columns[0]
  expect(sender.value).toBe(249)
  expect(receiver.value).toBe(451)
  expect(sender.bands.map((b) => [b.key, b.amount, b.units?.value])).toEqual([
    ['general', 46, 92],
    ['air', 140, 7],
    ['tanks', 80, 8],
    ['unknown', -17, null],
  ])
  expect(receiver.bands).toContainEqual({ key: 'unknown', amount: 17, donor: 'F:A', units: { value: null } })
  expect(stackValue(sender)).toBe(266)
  const { gain, deficit, net } = balanceBands(sender, chart.losses!.columns[0][0], 'production')
  expect(deficit.bands).toEqual([{ key: 'unknown', amount: 17, units: { value: null } }])
  expect(gain.value! - deficit.value!).toBe(net)
  expect(net).toBe(114)
})

test('stock deliveries exceeding this year’s production leave other families intact', () => {
  const stats = report()
  stats.lendLease!.flows[0].ic = 120
  stats.lendLease!.flows[0].units = 12
  const chart = annualBalance({} as Replay, {} as Scene, stats, 'production', sides)
  const sender = chart.columns[0][0]
  expect(sender.bands.map((b) => b.amount)).toEqual([46, 140, -20])
  expect(stackValue(sender)).toBe(186)
  expect(sender.value).toBe(166)
})
