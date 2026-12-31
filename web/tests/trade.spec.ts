import { expect, test } from '@playwright/test'
import { tradeRows, tradeSection, meanRate } from '../movie/tradePage'
import type { PageArt } from '../movie/pageArt'
import type { Side } from '../movie/finaleData'
import { balance, stack, shortageColor, shortageBands, worstShortage, type TradeHistory } from '../src/trade'

const codes: Side[] = ['F:M2', 'F:M1', 'F:M3', 'F:M4', 'F:M7']
function fixture() {
  const hours = [0, 12, 12, 36].map((h) => h + 6936 * 8760)
  const data: TradeHistory = {
    first: 1,
    hours,
    labels: {
      steel: { ru: 'Сталь', en: 'Steel' },
      rubber: { ru: 'Резина', en: 'Rubber' },
      oil: { ru: 'Нефть', en: 'Oil' },
    },
    sides: Object.fromEntries(
      codes.map((code) => [
        code,
        {
          lines: {
            steel: { used: [10, 20, 40, 41], missing: [0, 0, 8, 3] },
            rubber: { used: [5, 7, 21, 30], missing: [0, 3, 0, 0] },
          },
          trade: {
            steel: { sold: [2, null, 12, 4], bought: [0, 4, 4, 0] },
            rubber: { sold: [0, 0, 2, 0], bought: [0, 0, 8, 12] },
            oil: { sold: [0, 10, 0, 0], bought: [0, 0, 2, 0] },
          },
          factories: { sold: [2, 1, 2, 4], bought: [3, 1, 7, 3] },
        },
      ]),
    ),
  }
  const rects: number[][] = [],
    labels: { text: string; y: number }[] = [],
    colors: string[] = []
  const a = {
    stats: { trade: data },
    names: Object.fromEntries(codes.map((k, i) => [k, `Alliance ${i}`])),
    accent: {},
    repo: { meta: { frames: [{ date: '1936-01-01 00:00' }] } },
    c: {
      save() {},
      restore() {},
      clip() {},
      strokeStyle: '',
      beginPath() {},
      setLineDash() {},
      arc() {},
      fill() {},
      stroke(p?: Path2D) {
        if (p) colors.push(this.strokeStyle)
      },
      rect(...n: number[]) {
        rects.push(n)
      },
    },
    label(text: string, _: number, y: number) {
      labels.push({ text, y })
    },
    line() {},
    bar() {},
  } as unknown as PageArt
  return { data, a, rects, labels, colors }
}

test('income minus spending uses both observed legs and weights the save actually in force', () => {
  const { data } = fixture()
  const side = data.sides[codes[0]],
    raw = balance(side.trade.steel)
  expect(raw).toEqual([2, null, 8, 4])
  expect(meanRate(data.hours, raw)).toBe(6)
  expect(meanRate(data.hours, [null, null, null, 0])).toBeNull()
  const rows = tradeRows(data, codes[0])
  expect(rows.map((r) => r.name)).toEqual(['Резина', 'Сталь', 'Нефть'])
  expect(rows[0].used).toEqual([5, 7, 21, 30])
  expect(balance(rows[0].trade!)).toEqual([0, 0, -6, -12])
  expect(rows[2].used).toBeUndefined()
  expect(balance(side.factories!)).toEqual([-1, 0, -5, 1])
  const sales = stack(rows, 'sold'),
    purchases = stack(rows, 'bought')
  expect(sales.map((s) => s.color)).toEqual(rows.map((r) => r.color).reverse())
  expect(sales[0].values).toEqual([2, null, 14, 4])
  expect(sales[2].values).toEqual([0, null, 2, 0])
  expect(purchases[0].values).toEqual([0, -4, -14, -12])
  expect(purchases[2].values).toEqual([0, 0, -8, -12])
})

test('volume gates each resource before the largest percentage is chosen', () => {
  const lines = [
    { used: [0, 450, 900, 900, 990, 990, 100, 1, 0, 10], missing: [49, 50, 100, 100, 10, 10, 0, 0, 0, 0] },
    { used: [0, 0, 940, 400, 350, 0, 1, null, 0, 0], missing: [49, 1, 60, 100, 150, 400, 0, null, 0, 1] },
  ]
  expect(worstShortage(lines, 0)).toBe(0) // Two small shortages never combine to pass the gate.
  expect(worstShortage(lines, 1)).toBe(0.1) // Ignore 100% of one unit, keep 50 of 500.
  expect(worstShortage(lines, 3)).toBe(0.2) // Do not sum 10% and 20% or weight their shares.
  expect(worstShortage(lines, 8)).toBe(0)
  expect(shortageColor(1)).toEqual(shortageColor(0.3))
  expect(shortageBands(lines)).toEqual([
    { from: 1, to: 3, color: shortageColor(0.1) },
    { from: 3, to: 4, color: shortageColor(0.2) },
    { from: 4, to: 6, color: shortageColor(0.3) },
  ])
  expect(shortageBands([{ used: [901, 0], missing: [99, 0] }])).toEqual([])
})

test('one consumption plot, one trade stack and one factory balance per camp in both outputs', async () => {
  const original = globalThis.Path2D
  Reflect.set(
    globalThis,
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      rect() {}
    },
  )
  try {
    const { a, rects, labels, colors } = fixture()
    const section = tradeSection(a, codes.slice(0, 4))
    const pages = section.sheets!('Trade')
    expect(pages).toHaveLength(1)
    expect(pages[0].camps).toEqual(['Alliance 0', 'Alliance 1', 'Alliance 2', 'Alliance 3'])
    await pages[0].draw()
    // The last two rectangles clip the positive and negative fill of the same balance.
    expect(rects).toHaveLength(20)
    const sheet = rects.splice(0)
    for (let i = 0; i < 4; i++) {
      const [usage, trade, factories] = sheet.slice(5 * i)
      expect(usage[0]).toBe(trade[0])
      expect(usage[0]).toBe(factories[0])
      expect(usage[2]).toBe(trade[2])
      expect(usage[2]).toBe(factories[2])
      expect(usage[1] + usage[3]).toBeLessThan(trade[1])
      expect(trade[1] + trade[3]).toBeLessThan(factories[1])
      expect(new Set(colors.slice(i * 3, i * 3 + 3)).size).toBe(3)
    }
    expect(labels.some((l) => l.text === 'Баланс фабрик')).toBe(true)
    expect(labels.some((l) => l.text.includes('самолёт'))).toBe(false)
    labels.length = 0
    section.draw(9)
    expect(rects).toHaveLength(20)
    expect(new Set(rects.slice(0, 3).map((r) => r[2])).size).toBe(1)
    expect(labels.filter((l) => l.text === '−5')).toHaveLength(4)
    section.draw(20)
    expect(rects[20][2]).toBeGreaterThan(rects[0][2])
    expect(labels.filter((l) => l.text === '+1')).toHaveLength(4)
    expect(tradeSection(a, codes).sheets!('Trade').map((s) => s.camps?.length)).toEqual([4, 1])
    expect(tradeSection(a, codes.slice(0, 2)).sheets!('Trade')).toHaveLength(1)
  } finally {
    if (original) Reflect.set(globalThis, 'Path2D', original)
    else Reflect.deleteProperty(globalThis, 'Path2D')
  }
})
