import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { campCodes, campFactions, camps, changes, groupFrame, groupReplay, type CampPlan } from '../src/camps'
import { DEFAULT_OPTIONS, type Frame, type Meta, type Replay, type Series, type Snapshot } from '../src/data'
import { localFlags, mapPalette } from '../movie/warMap'
import { initialChart } from '../src/player'
import { fields, pigment } from '../src/style'

const names: Record<string, string> = {
  AAA: 'Альфа',
  BBB: 'Бета',
  CCC: 'Гамма',
  DDD: 'Дельта',
  EEE: 'Эпсилон',
  XXX: 'Икс',
}
const leaders = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE']
const groups = leaders.map((leader, i) => ({ code: `F:M${i + 1}`, leader }))
const [a, b, c, d, e] = groups.map(({ code }) => code)
const colors = { AAA: 0x665544, BBB: 0xa02010, CCC: 0x38bbed, DDD: 0x9a55ee, EEE: 0x225588, ALT: 0x183664 }

// A three-way war and an independent pair. XXX switches sides, then a new
// run starts with a different membership. F:7 is an alias for a real faction.
function recording() {
  const plan: CampPlan = {
    anchor: 'multi',
    groups,
    actors: Object.keys(names),
    conflicts: [],
    spans: {
      ...Object.fromEntries(groups.map(({ leader, code }) => [leader, [[1, 4, code]]])),
      'F:7': [[1, 4, b]],
      XXX: [
        [1, 1, a],
        [2, 3, c],
        [4, 4, e],
      ],
    },
    navy: { [e]: { 2: [7, 8, 9] } },
  }
  const meta = {
    tags: [...plan.actors, 'F:7'],
    frames: [1, 1, 1, 2].map((run, i) => ({
      frame: i + 1,
      date: `1940-01-0${i + 1} 00:00`,
      hours: i * 24,
      run,
    })),
    factions: { 'F:7': { name: 'Союз', color: 0x123456 } },
    events: [{ frame: 1, kind: 'front_born', a: 'F:7', b: 'CCC' }],
  } as unknown as Meta
  const series = {
    postings: [],
    fields: ['soldiers', 'required', 'fill', 'est_mil_ic', 'observed_casualties', 'stability', 'ships_sunk'],
    values: {
      ...Object.fromEntries(
        leaders.map((tag, i) => [tag, Array(4).fill([10 * (i + 1), 50, 0, 0, 0, 80, 0])]),
      ),
      XXX: [
        [40, 50, 80, 60, 5, 70, 3],
        [30, 50, 60, 100, 9, 65, 3],
        [20, 50, 40, 112, 12, 60, 3],
        [10, 50, 20, 3, 1, 60, 0],
      ],
      'F:7': [],
    },
    fronts: {
      1: {
        a: 'F:7',
        b: 'XXX',
        points: [
          [1, 10, { 'F:7': {}, XXX: {} }],
          [2, 10, { 'F:7': {}, XXX: {} }],
        ],
      },
    },
  } as unknown as Series
  return { plan, meta, series }
}

test('the initial chart focuses on the report groups without dropping other series', () => {
  const { plan, meta, series } = recording()
  groupReplay(meta, series, plan, (tag) => names[tag])
  const repo = { plan, series, fields: { soldiers: 0 } } as Replay
  const all = campCodes(plan)
  expect(initialChart(repo).codes).toEqual(all)
  plan.comparison = [d, b, e, a]
  expect(initialChart(repo).codes).toEqual([d, b, e, a])
  expect(series.values[c][0]?.[0]).toBeGreaterThan(0)
  expect(campCodes(plan)).toEqual(all)
  plan.comparison = [a, 'F:M99']
  expect(initialChart(repo).codes).toEqual(all)
})

test('four chart series leave a war between two other camps visible in the film', () => {
  const { plan, meta, series } = recording()
  const f = 'F:M6'
  plan.groups = [...groups, { code: f, leader: 'XXX' }]
  plan.spans.XXX = [[1, 4, f]]
  plan.comparison = [a, b, c, d]
  const legend = { [a]: 'A', [b]: 'B', [c]: 'C', [d]: 'D' }
  groupReplay(meta, series, plan, (tag) => names[tag])
  const codes = ['', ...meta.tags]
  const provinces = plan.actors.map((_, i) => [i + 1, 0, 0, 1, 0, 1, 0, 0, 'plains'])
  const repo = {
    c: {},
    meta,
    plan,
    codes,
    index: Object.fromEntries(codes.map((tag, i) => [tag, i])),
    atlas: { provinces, colors: { ...colors, XXX: 0xfedcba } },
    prov: [null, ...provinces],
  } as unknown as Replay
  const controller = codes.map((_, i) => i)
  for (const frame of [1, 2, 3, 2]) {
    const war = frame === 2
    const data = {
      frame,
      nations: Object.fromEntries(plan.actors.map((tag) => [tag, [tag, Number(war)]])),
      fronts: war
        ? [
            { id: 1, a: 'EEE', b: 'XXX', totals: {}, edges: [[87, 5, 6]] },
            { id: 2, a: 'AAA', b: 'EEE', totals: {}, edges: [[88, 1, 5]] },
          ]
        : [],
      stacks: [],
    } as unknown as Frame
    data.nations.EEE[4] = 'ALT'
    const localSides = groupFrame(data, meta, plan)
    expect(localSides.size).toBe(0)
    const snap = { data, localSides, controller, owner: controller } as unknown as Snapshot
    const paperColors = mapPalette(plan, legend, snap, (k, s) => (k === a ? 0x123456 : pigment(repo, k, s)))
    const options = { ...DEFAULT_OPTIONS, lens: 'political' as const, theme: 'paper' as const, paperColors }
    const { shades } = fields(repo, snap, options, { kind: 'summary' })
    expect([1, 5, 6].map((i) => shades[i] & 0xffffff)).toEqual(
      war ? [0x123456, colors.ALT, 0xfedcba] : Array(3).fill(paperColors['*']),
    )
    const flags = (id: number) => [...localFlags(plan, legend, snap, (p) => p === id)]
    expect(flags(6)).toEqual(war ? [[e, 'EEE'], [f, 'XXX']] : [])
    expect(flags(1)).toEqual(war ? [[e, 'EEE']] : [])
    expect(flags(87)).toEqual([]) // Edge index, not a province
    expect(Object.keys(legend)).toEqual(plan.comparison)
  }
})

test('five ordered camps preserve production, dated losses and branch boundaries across a switch', () => {
  const { plan, meta, series } = recording()
  groupReplay(meta, series, plan, (tag) => names[tag])
  expect(campCodes(plan)).toEqual([a, b, c, d, e])
  expect(meta.tags.slice(-5)).toEqual(campCodes(plan))
  expect(campCodes(plan).map((code) => meta.factions[code].name)).toEqual([
    'Альфа и союзники',
    'Бета',
    'Гамма и союзники',
    'Дельта',
    'Эпсилон и союзники',
  ])
  expect(changes(plan, meta)).toEqual([{ tag: 'XXX', frame: 2, from: a, side: c }])
  expect(meta.events.map(({ frame, a, b }) => [frame, a, b])).toEqual([
    [1, b, 'CCC'],
    [2, 'XXX', c],
  ])
  expect(series.fronts[1].points.map(([, , totals]) => Object.keys(totals))).toEqual([
    [b, a],
    [b, c],
  ])
  expect(series.values['F:7']).toBeUndefined()
  expect(series.values[a][1]).toEqual([10, 50, 20, 100, 5, null, 0])
  expect(series.values[c][1]).toEqual([60, 100, 60, 0, 4, null, 0])
  expect(series.values[c][2]).toEqual([50, 100, 50, 12, 7, null, 0])
  expect(series.values[e][1]).toEqual([50, 50, 100, 0, 0, null, 8])
  expect(series.values[e][3]).toEqual([60, 100, 60, 3, 1, null, 0])
  expect(series.values[a][3]?.[3]).toBe(0)
})

test('campaign labels follow stable multi-camp codes in the preview and replay', () => {
  const { plan, meta, series } = recording()
  const saved = { [a]: ' Север ', [b]: '   ', [c]: 'Восток', 'F:B': 'Другой режим' }
  const country = (tag: string) => names[tag]
  const preview = campFactions(plan, series, country, saved)
  groupReplay(meta, series, plan, country, saved)
  expect(campCodes(plan).map((code) => meta.factions[code].name)).toEqual([
    'Север',
    'Бета',
    'Восток',
    'Дельта',
    'Эпсилон и союзники',
  ])
  for (const code of campCodes(plan)) expect(meta.factions[code]).toEqual(preview[code])
  expect(meta.factions[c].leader).toBe('CCC')
})

test('all fronts, stacks and map colours follow the same camps in both seek directions', () => {
  const { plan, meta, series } = recording()
  groupReplay(meta, series, plan, (tag) => names[tag])
  const codes = ['', ...meta.tags],
    index = Object.fromEntries(codes.map((t, i) => [t, i]))
  const provinces = plan.actors.map((_, i) => [i + 1, 0, 0, 1, 0, 1, 0, 0, 'plains'])
  const repo = {
    c: {},
    meta,
    plan,
    codes,
    index,
    atlas: { provinces, colors },
    prov: [null, ...provinces],
  } as unknown as Replay
  for (const frame of [2, 1, 3, 2]) {
    const pairs = [
      ['AAA', 'F:7'],
      ['F:7', 'CCC'],
      ['CCC', 'AAA'],
      ['DDD', 'EEE'],
    ]
    const data = {
      frame,
      nations: Object.fromEntries([...plan.actors].reverse().map((tag) => [tag, [tag, 1]])),
      fronts: pairs.map(([a, b], id) => ({
        id: id + 1,
        a,
        b,
        totals: { [a]: {}, [b]: {} },
        sections: [{ side: b }],
      })),
      stacks: [
        [6, 'XXX', 'XXX', 0],
        [5, 'EEE', 'EEE', 4],
      ],
    } as unknown as Frame
    data.nations.CCC[4] = frame === 2 ? 'ALT' : ''
    const localSides = groupFrame(data, meta, plan)
    const controller = codes.map((_, i) => i)
    const s = { data, localSides, controller, owner: controller } as unknown as Snapshot
    expect(Object.keys(data.coalitions)).toEqual(campCodes(plan))
    expect(data.fronts.map((f) => [f.a, f.b])).toEqual([
      [a, b],
      [b, c],
      [c, a],
      [d, e],
    ])
    expect(data.fronts[3].sections?.[0].side).toBe(e)
    expect(Object.keys(data.fronts[3].totals)).toEqual([d, e])
    const side = frame === 1 ? a : c
    expect(data.stacks.map((u) => u[2])).toEqual([side, e])
    for (const lens of ['fronts', 'alliances'] as const) {
      const { shades, attrs } = fields(repo, s, { ...DEFAULT_OPTIONS, lens }, { kind: 'summary' })
      expect(attrs[6] >>> 16).toBe(index[side])
      const ink = frame === 2 ? colors.ALT : colors.CCC
      expect(Array.from(shades.slice(1), (x) => x & 0xffffff)).toEqual([
        colors.AAA,
        colors.BBB,
        ink,
        colors.DDD,
        colors.EEE,
        side === a ? colors.AAA : ink,
      ])
    }
    repo.c.campColors = { multi: { [e]: 'BBB' } }
    expect(pigment(repo, e, s)).toBe(colors.BBB)
    expect(pigment(repo, 'EEE', s)).toBe(colors.EEE)
    delete repo.c.campColors
  }
  repo.atlas.colors = {}
  expect(pigment(repo, d)).toBe(pigment(repo, 'DDD'))
})

test('a camp beyond a signed byte has gaps until its own run starts', () => {
  const { plan, meta, series } = recording()
  const many = Array.from({ length: 130 }, (_, i) => ({ code: `F:M${i + 1}`, leader: `T${i}` }))
  plan.groups = many
  plan.actors = many.map(({ leader }) => leader)
  for (const { code, leader } of many) {
    plan.spans[leader] = [[1, 4, code]]
    series.values[leader] = Array(4).fill([42])
  }
  plan.spans.T129 = [[4, 4, 'F:M130']]
  groupReplay(meta, series, plan, (tag) => tag)
  expect(series.values['F:M130'].slice(0, 3)).toEqual([null, null, null])
  expect(series.values['F:M130'][3]?.[0]).toBe(42)
})

test('legacy plans retain their A and B codes, labels and opposition', () => {
  const legacy = recording()
  const pair: CampPlan = {
    anchor: 'AAA',
    actors: ['AAA', 'BBB'],
    conflicts: [],
    spans: { AAA: [[1, 4, 'F:A']], BBB: [[1, 4, 'F:B']] },
  }
  groupReplay(legacy.meta, legacy.series, pair, 'Альфа')
  expect(campCodes(pair)).toBe(camps)
  expect(legacy.meta.factions['F:A'].name).toBe('Альфа и союзники')
  expect(legacy.meta.factions['F:B'].leader).toBe('BBB')
  expect(legacy.series.values['F:B'][1]?.[0]).toBe(20)
})

// Bundle just the real dialog with React. Both the recording and the API
// below are local to the test, including the write that precedes a reload.
test.use({ launchOptions: { executablePath: process.env.CHROMIUM } })
test.describe('camp settings', () => {
  test.skip(!process.env.CHROMIUM && !process.env.REPLAY_URL, 'Requires local Chromium')
  test('preview, switch modes and save the selection on a narrow screen', async ({ page }) => {
    const { build } = await import('vite')
    const entry = resolve('tests/camp-settings.fixture.tsx')
    const bundle = await build({
      configFile: false,
      logLevel: 'error',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'mount-camp-settings',
          resolveId: (id) => (id === entry ? id : null),
          load(id) {
            if (id === entry)
              return `
              import { createRoot } from 'react-dom/client'
              import { CampSettings } from '../src/CampSettings'
              export { Replay } from '../src/data'
              export function mount(p) {
                createRoot(document.querySelector('.dialog')).render(<CampSettings p={p} />)
              }`
          },
        },
      ],
      build: { write: false, lib: { entry, formats: ['iife'], name: 'settings' } },
    })
    const code = (Array.isArray(bundle) ? bundle[0] : bundle).output.find((o) => o.type === 'chunk')!.code
    const { plan, meta, series } = recording()
    const pair = {
      anchor: 'AAA',
      actors: plan.actors,
      conflicts: [],
      spans: { AAA: [[1, 4, 'F:A']], BBB: [[1, 4, 'F:B']] },
    }
    const posted: unknown[] = []
    await page.route('http://camps.test/**', (route) => {
      const request = route.request(),
        url = new URL(request.url())
      if (url.pathname === '/api/test/camps')
        return route.fulfill({ json: url.searchParams.get('anchor') === 'multi' ? plan : pair })
      if (url.pathname === '/api/camps') {
        posted.push(request.postDataJSON())
        return route.fulfill({ json: {} })
      }
      return route.fulfill({ contentType: 'text/html', body: '<div class="dialog d-camps"></div>' })
    })
    const mount = async () => {
      await page.addStyleTag({ path: resolve('src/base.css') })
      await page.addStyleTag({ path: resolve('src/dialogs.css') })
      await page.addScriptTag({ content: code })
      await page.evaluate(
        ({ plan, meta, series, names, colors }) => {
          const { Replay, mount } = (window as any).settings
          const initial = {
            frame: 2,
            nations: Object.fromEntries(plan.actors.map((tag) => [tag, [tag, 1]])),
            areas: [],
            changes: [],
            fronts: [],
            stacks: [],
            wars: [],
            coalitions: {},
          }
          const active = location.hash.includes('camps=multi') ? plan : undefined
          const repo = new Replay(
            { id: 'test' },
            meta,
            { colors, provinces: [] },
            { countries: names, cities: {}, factions: {} },
            series,
            {},
            {},
            initial,
            [],
            active,
          )
          if (active) document.body.dataset.group = repo.name('F:M3')
          mount({
            repo,
            closest: 1,
            s: repo.at(24).left,
            params: () => ({ id: 'test', frame: 2, filter: 'F:7', sel: 'c-F:7' }),
            jump: (frame: number) => {
              document.body.dataset.jump = String(frame)
            },
            popup: () => {},
          })
        },
        { plan, meta, series, names, colors },
      )
    }
    await page.goto('http://camps.test/')
    await mount()
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('Два лагеря').click()
    await expect(page.getByLabel('Опорная страна')).toHaveValue('AAA')
    await button('Несколько лагерей').click()
    await expect(page.locator('.camp-roster h3')).toHaveCount(5)
    await expect(page.locator('.camp-roster h3 span')).toHaveText([
      'Альфа',
      'Бета',
      'Гамма и союзники',
      'Дельта',
      'Эпсилон',
    ])
    await expect(page.getByLabel('Опорная страна')).toHaveCount(0)
    await page.setViewportSize({ width: 340, height: 650 })
    const noOverflow = () =>
      page
        .locator('.d-body, .camp-roster, .camp-transfer')
        .evaluateAll((elements) => elements.every((el) => el.scrollWidth <= el.clientWidth + 1))
    expect(await noOverflow()).toBe(true)
    await page.locator('.camp-roster section').last().scrollIntoViewIfNeeded()
    await expect(page.locator('.camp-roster section').last()).toBeInViewport()
    await button('Переходы · 1').click()
    const change = page.locator('.camp-changes button')
    await expect(change).toBeDisabled()
    await expect(change).toContainText('Альфа и союзники')
    await expect(change).toContainText('Гамма и союзники')
    expect(await noOverflow()).toBe(true)
    await button('Два лагеря').click()
    await expect(page.getByLabel('Опорная страна')).toHaveValue('AAA')
    await button('Несколько лагерей').click()
    await Promise.all([page.waitForEvent('load'), button('Применить').click()])
    expect(posted).toEqual([{ id: 'test', anchor: 'multi' }])
    await expect(page).toHaveURL('http://camps.test/#id=test&frame=2&camps=multi')
    await mount()
    await expect(button('Несколько лагерей')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('body')).toHaveAttribute('data-group', 'Гамма и союзники')
    await button('Переходы · 1').click()
    await change.click()
    await expect(page.locator('body')).toHaveAttribute('data-jump', '2')
    await button('Игровые альянсы').click()
    await Promise.all([page.waitForEvent('load'), button('Применить').click()])
    expect(posted[1]).toEqual({ id: 'test', anchor: '' })
    await expect(page).toHaveURL(/camps=off/)

    await page.goto('http://camps.test/?lang=en')
    await mount()
    let attempts = 0
    await page.route('**/api/test/camps?anchor=multi', (route) =>
      ++attempts === 1
        ? route.fulfill({ status: 503, json: {} })
        : route.fulfill({ json: { ...plan, groups: [], actors: [], spans: {} } }),
    )
    await button('Multiple camps').click()
    await button('Retry').click()
    await expect(page.locator('.empty-result')).toHaveText('This recording has no wars between countries.')
    await expect(button('Apply')).toBeDisabled()
  })
})

test('a delayed entry starts at zero production and retains only new casualties', () => {
  const { plan, meta, series } = recording()
  plan.entries = { XXX: 2 }
  plan.spans.XXX = [[2, 3, c]]
  groupReplay(meta, series, plan, (tag) => names[tag])
  expect(changes(plan, meta)).toEqual([{ tag: 'XXX', frame: 2, from: '', side: c }])
  expect(series.values[c][0]).toEqual([30, 50, 60, 0, 0, null, 0])
  expect(series.values[c][1]).toEqual([60, 100, 60, 0, 4, null, 0])
  expect(series.values[c][2]).toEqual([50, 100, 50, 12, 7, null, 0])
})
