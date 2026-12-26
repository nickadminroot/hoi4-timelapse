import { expect, test } from '@playwright/test'
import { shipyards, navalSection } from '../movie/navalPage'
import type { NavalMetric, NavalData } from '../movie/navalData'
import { leftEdge, rightEdge, type PageArt } from '../movie/pageArt'
import { fmt } from '../src/data'

const metric = (fields: Partial<NavalMetric> = {}): NavalMetric => ({
  value: null,
  lower: true,
  estimated: true,
  countries: {},
  classes: {},
  byCountry: {},
  annual: {},
  ...fields,
})

function renderer() {
  const side: NavalData['F:A'] = {
    output: metric({
      value: 7500,
      units: 51,
      unitsEstimated: true,
      lower: false,
      countries: { B: 1500, A: 6000 },
      countryUnits: { A: { units: 1 }, B: { units: 50, unitsEstimated: true } },
      classes: { convoy: 1500, carrier: 6000 },
      classUnits: { carrier: { units: 1 }, convoy: { units: 50, unitsEstimated: true } },
    }),
    lost: metric({
      value: 713,
      units: 2,
      classes: { destroyer: 713 },
      classUnits: { destroyer: { units: 2 } },
    }),
    owned: metric({
      value: 2000,
      units: 7,
      classes: { destroyer: 2000 },
      classUnits: { destroyer: { units: 7 } },
    }),
    convoyLost: metric({ value: 630, units: 9 }),
    convoyOwned: metric({ value: 700, units: 10 }),
    refits: metric(),
    repairs: metric(),
  }
  const text: { label: string; x: number; y: number }[] = []
  const bars: { width: number; color: string }[] = []
  const label = (label: string, x: number, y: number) => text.push({ label, x, y })
  const art = {
    stats: { naval: { 'F:A': side, 'F:B': side } },
    accent: { 'F:A': 'red', 'F:B': 'blue' },
    layer: (alpha: number, _x: number, _y: number, draw: () => void) => {
      if (alpha > 0) draw()
    },
    label,
    headingText: label,
    country: (tag: string, _side: string, x: number, y: number) => label(tag, x, y),
    comparisonTitle: (_side: string, x: number, y: number, _align: string, n: string) => label(n, x, y),
    small: label,
    line() {},
    glyph() {},
    bar: (_x: number, _y: number, width: number, _height: number, color: string) =>
      bars.push({ width, color }),
  } as unknown as PageArt
  return { art, side, text, bars }
}

test('country rows and widths follow cost while numbers show completed vessels', () => {
  const { art, text, bars } = renderer()
  shipyards(art, 'F:A', Infinity)
  expect(text.filter((t) => t.x < leftEdge + 587 && t.y >= 463).map((t) => t.label)).toEqual([
    'A',
    '1',
    'B',
    '50',
  ])
  expect(bars.filter((b) => b.color === 'red').map((b) => b.width)).toEqual([530, 132.5])
  expect(text.map((t) => t.label)).toContain('51')
  expect(text.map((t) => t.label).join(' ')).not.toMatch(/\bIC\b/)
})

test('class panels in video and PNG use the same cost geometry and physical labels', () => {
  const { art, text, bars } = renderer()
  const section = navalSection(art)
  expect(section.panels).toHaveLength(3)
  section.panels![0]()
  const expected = text.splice(0),
    geometry = bars.splice(0)
  expect(expected.filter((t) => t.x === leftEdge && t.y > 283 && t.y < 880).map((t) => t.label)).toEqual([
    '1',
    '50',
  ])
  expect(geometry.filter((b) => b.color === 'red').map((b) => b.width)).toEqual([-420, -105])
  section.draw(6)
  expect(text.splice(0)).toEqual(expected)
  expect(bars.splice(0)).toEqual(geometry)
  section.panels![1]()
  section.panels![2]()
  expect(text.map((t) => t.label)).toEqual(expect.arrayContaining(['7', '10', '2', '9']))
  expect(text.map((t) => t.label)).not.toContain(fmt(713))
  expect(text.map((t) => t.label).join(' ')).not.toMatch(/\bIC\b/)
})

test('partial country remainder, missing classes and observed repairs keep distinct labels', () => {
  const { art, side, text } = renderer()
  for (let i = 0; i < 7; i++) {
    const tag = `C${i}`
    side.output.countries[tag] = 77 - i
    side.output.countryUnits![tag] = { units: i + 1 }
  }
  delete side.output.countryUnits!.C6
  shipyards(art, 'F:A', 6)
  expect(text.splice(0).map((t) => t.label)).toContain('6')
  side.repairs = metric({ value: 2500 })
  side.output.classUnits!.carrier = { units: 0 }
  delete side.output.classUnits!.convoy
  navalSection(art).panels![0]()
  expect(text.filter((t) => t.x === rightEdge && t.y > 283 && t.y < 880).map((t) => t.label)).toEqual([
    '0',
    '—',
  ])
  expect(text.map((t) => t.label)).toContain(`${fmt(25, 1)}%`)
})

test('ships with no price still show their physical count without a fictitious bar', () => {
  const { art, side, text, bars } = renderer()
  side.lost = metric({ units: 2, countryUnits: { U: { units: 2 } }, classUnits: { cruiser: { units: 2 } } })
  shipyards(art, 'F:A', Infinity)
  expect(text.filter((t) => t.x >= leftEdge + 1174 && t.y === 463).map((t) => t.label)).toEqual(['U', '2'])
  expect(bars.filter((b) => b.color === 'red')).toHaveLength(2)
  bars.length = 0
  text.length = 0
  navalSection(art).panels![2]()
  expect(text.filter((t) => t.y === 568).map((t) => t.label)).toContain('2')
  expect(bars).toEqual([])
})
