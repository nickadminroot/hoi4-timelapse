import { expect, test } from '@playwright/test'
import { campEconomySheets, economySection } from '../movie/economyPage'
import type { Side } from '../movie/finaleData'
import { PageArt } from '../movie/pageArt'
import { H, W } from '../movie/scene'
import type { Sheet } from '../movie/sheets'

class Path {
  points: number[] = []
  moveTo(_x: number, y: number) {
    this.points.push(y)
  }
  lineTo = this.moveTo
  rect() {}
}
const original = globalThis.Path2D
test.beforeAll(() => {
  Reflect.set(globalThis, 'Path2D', Path)
})
test.afterAll(() => {
  if (original) globalThis.Path2D = original
  else Reflect.deleteProperty(globalThis, 'Path2D')
})

const sides: Side[] = ['F:M12', 'F:M5', 'F:M2', 'F:M8', 'F:M7']
function economy(n: number) {
  const tag = `Country ${n}`
  const resource = (demand: number, supplied: number, mil: number | null = 1) => ({
    missing: [demand - supplied, 0],
    totals: { demand, supplied, missing: demand - supplied, mil, dock: null },
  })
  const resources = {
    steel: resource(100, 90 + n),
    rubber: n === 4 ? resource(100, 64) : resource(0, 0),
    energy: resource(500, 0, null),
  }
  const totals = { built: 100 + n, repaired: 200 + n, gain: 300 + n, use: 400 + n, shortMil: n, shortDock: n }
  return {
    built: [0, totals.built],
    buildRate: [0, n],
    repairRate: [0, n],
    fuel: [0, 500 + n],
    gain: [0, n],
    use: [0, n],
    shortMil: [0, n],
    shortDock: [0, n],
    totals,
    resources,
    flows: { steel: { produced: [1, 2], available: [2, 3] } },
    leaders: { construction: [tag], fuel: [tag], shortages: [tag] },
    countries: {
      [tag]: {
        totals,
        fuel: [0, 500 + n],
        resources: {
          ...resources,
          steel: resource(100, 80 + n),
          rubber: n === 4 ? resource(100, 37) : resource(0, 0),
        },
      },
    },
  }
}

// Record the same paths and labels that the sheet passes to the canvas, including
// translations of the lower country tables. No replay or browser is required.
function fixture() {
  const codes = [...sides, 'F:A', 'F:B']
  const labels: { text: string; x: number; y: number; color: string }[] = []
  const paths: { color: string; points: number[] }[] = []
  let dy = 0
  const offsets: number[] = []
  const c = new Proxy(
    {
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      save() {
        offsets.push(dy)
      },
      restore() {
        dy = offsets.pop()!
      },
      translate(_x: number, y: number) {
        dy += y
      },
      fillText(text: string, x: number, y: number) {
        labels.push({ text, x, y: y + dy, color: this.fillStyle })
      },
      stroke(path?: Path) {
        if (path) paths.push({ color: this.strokeStyle, points: path.points })
      },
    },
    { get: (obj, key) => Reflect.get(obj, key) ?? (() => {}) },
  )
  const art = Object.assign(Object.create(PageArt.prototype) as PageArt, {
    c,
    repo: { meta: { frames: [{ date: '1940-01-01 00:00' }, { date: '1940-01-03 00:00' }] } },
    names: Object.fromEntries(codes.map((side) => [side, `Camp ${side}`])),
    accent: Object.fromEntries(codes.map((side, i) => [side, `#12345${i}`])),
    stats: {
      economy: {
        first: 1,
        hours: [0, 48],
        flows: { steel: { ru: 'Сталь' } },
        resources: { steel: { ru: 'Сталь' }, rubber: { ru: 'Каучук' }, energy: { ru: 'Энергия' } },
        sides: Object.fromEntries(codes.map((side, i) => [side, economy(i + 1)])),
      },
    },
    country(tag: string, side: Side, x: number, y: number) {
      labels.push({ text: tag, x, y: y + dy, color: this.accent[side] })
    },
  })
  function render(sheet: Sheet) {
    paths.length = labels.length = 0
    sheet.draw()
    expect(labels.filter(({ x, y }) => !(x >= 0 && x <= sheet.width && y >= 0 && y <= sheet.height))).toEqual(
      [],
    )
    return labels.map(({ text }) => text)
  }
  return { art, paths, labels, render }
}

for (const metric of ['construction', 'fuel'] as const) {
  test(`${metric} draws each selected camp on all three plots and in its own country table`, () => {
    const { art, paths, labels, render } = fixture()
    const selected = sides.slice(0, 4).reverse()
    const sheets = campEconomySheets(art, selected, metric, 'Report')
    expect(sheets.map(({ key, title }) => [key, title])).toEqual([[metric, 'Report']])
    const texts = render(sheets[0])
    const colors = selected.map((side) => art.accent[side])
    expect(paths.map(({ color }) => color)).toEqual([...colors, ...colors, ...colors])
    expect(texts.filter((text) => text.startsWith('Country'))).toEqual([
      'Country 4',
      'Country 3',
      'Country 2',
      'Country 1',
    ])
    for (const side of selected) {
      const colored = labels.filter((label) => label.color === art.accent[side]).map((label) => label.text)
      expect(colored.filter((text) => text === art.names[side])).toHaveLength(2)
      const n = sides.indexOf(side) + 1
      expect(colored).toEqual(
        expect.arrayContaining(
          metric === 'construction' ? [`10${n}`, `20${n}`] : [`50${n}`, `30${n}`, `40${n}`],
        ),
      )
    }
  })
}

test('coverage includes inputs unique to the fourth camp and pairs each country with its own shortage', () => {
  const { art, paths, labels, render } = fixture()
  const sheets = campEconomySheets(art, sides, 'resources', 'Inputs')
  expect(sheets.map(({ key }) => key)).toEqual(['resources', 'resources-2'])
  const text = render(sheets[0])
  const colors = sides.slice(0, 4).map((side) => art.accent[side])
  expect(paths.map(({ color }) => color)).toEqual([...colors, ...colors])
  expect(text).toContain('Где не хватало ресурсов')
  expect(text).toContain('64%')
  expect(text.filter((s) => s === '—')).toHaveLength(3)
  for (let n = 1; n <= 4; n++) {
    const row = labels.find(({ text }) => text === `Country ${n}`)!
    const sameRow = labels.filter(({ y, x }) => y === row.y && x >= row.x).slice(0, 4)
    expect(sameRow.map(({ text }) => text)).toEqual([
      `Country ${n}`,
      n === 4 ? 'Каучук' : 'Сталь',
      n === 4 ? '37%' : `8${n}%`,
      String(n),
    ])
  }
  const first = paths[0].points
  const next = render(sheets[1])
  expect(next.filter((s) => s.startsWith('Country'))).toEqual(['Country 5'])
  expect(paths.map(({ color }) => color)).toEqual([art.accent[sides[4]], art.accent[sides[4]]])
  const last = paths[0].points
  expect(first[0] - first[1]).toBeCloseTo((last[0] - last[1]) / 5)
})

test('shortages in the last camp alone still show all seven ranked countries and their inputs', () => {
  const { art, labels, render } = fixture()
  const selected = sides.slice(0, 4)
  const data = art.stats.economy!
  for (const side of selected) data.sides[side].leaders.shortages = []
  const overview = campEconomySheets(art, selected, 'resources', 'Inputs')[0]
  expect(render(overview)).not.toContain('Где не хватало ресурсов')
  const last = data.sides[selected[3]]
  const tags = Array.from({ length: 7 }, (_, i) => `C${i}`)
  for (const tag of tags) last.countries[tag] = last.countries['Country 4']
  last.leaders.shortages = tags
  const text = render(campEconomySheets(art, selected, 'resources', 'Inputs')[0])
  expect(text.filter((s) => tags.includes(s))).toEqual(tags)
  expect(text.filter((s) => s === 'Каучук')).toHaveLength(8)
  const rows = labels.filter(({ text }) => tags.includes(text))
  expect(new Set(rows.map(({ y }) => y)).size).toBe(tags.length)
})

test('paired reports keep their original film duration, layout and two additional resource sheets', () => {
  const { art, render } = fixture()
  const fuel = economySection(art, 'fuel')
  expect(fuel.seconds).toBe(13)
  const sheet = fuel.sheets!('Fuel')[0]
  expect(sheet).toMatchObject({ key: 'fuel', width: W, height: H })
  expect(render(sheet).filter((s) => s.startsWith('Country'))).toEqual(['Country 6', 'Country 7'])
  const resources = economySection(art, 'resources').sheets!('Inputs')
  expect(resources.map((s) => s.key)).toEqual(['resources', 'resource-deficits', 'resource-amounts'])
  expect(resources[0].height).toBe(2 * H)
  expect(render(resources[0])).toContain('Где не хватало ресурсов')
})

test('three alliances share the film frame for construction, fuel, coverage, shortages and resources', () => {
  const { art, labels } = fixture()
  const selected = sides.slice(0, 3)
  for (const key of ['construction', 'fuel', 'resources'] as const) {
    const film = economySection(art, key, selected)
    expect(film.seconds).toBe(key === 'resources' ? 40 : 13)
    for (let time = 9; time < film.seconds; time += 9) {
      labels.length = 0
      film.draw(time)
      const values = labels.map((row) => row.text)
      for (const side of selected) expect(values).toContain(art.names[side])
      expect(values).not.toContain(art.names[sides[3]])
      expect(labels.filter(({ x, y }) => x < 0 || x > W || y < 0 || y > H)).toEqual([])
    }
  }
})
