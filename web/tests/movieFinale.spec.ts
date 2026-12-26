import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { languages } from '../src/i18n'
import type { Finale } from '../movie/finale'

// Use the same canvas renderer as the offline studio, without loading an archive.
test.skip(!process.env.CHROMIUM && !process.env.REPLAY_URL, 'Requires local Chromium')
test.use({ launchOptions: { executablePath: process.env.CHROMIUM } })
for (const [lang, { messages }] of Object.entries(languages)) {
  test(`finale displays dated IC overviews, equipment quantities and front totals (${lang})`, async ({
    page,
  }) => {
    const { build } = await import('vite')
    const bundle = await build({
      configFile: false,
      logLevel: 'error',
      build: { write: false, lib: { entry: resolve('movie/finale.ts'), formats: ['iife'], name: 'report' } },
    })
    const code = (Array.isArray(bundle) ? bundle[0] : bundle).output.find((o) => o.type === 'chunk')!.code
    await page.route('http://studio.test/**', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<canvas width="1920" height="1080"></canvas>' }),
    )
    await page.goto(`http://studio.test/?lang=${lang}`)
    await page.addScriptTag({ content: code })
    const frames = await page.evaluate(() => {
      const canvas = document.querySelector('canvas')!,
        c = canvas.getContext('2d')!
      const flagA = document.createElement('canvas'),
        flagB = document.createElement('canvas')
      const flags = new Map([
        ['AA', flagA],
        ['BB', flagB],
      ])
      const side = {
        deliveries: [
          [1, 'AA', 'air', 'fighter', 250, 10, 0],
          [1, 'BB', 'air', 'fighter', 100, 2, 0],
          [1, 'AA', 'air', 'cas', 7, 1, 0],
        ],
        battles: [
          [1, 'inflicted', 'AA', 'BB', 100],
          [1, 'lost', 'AA', 'BB', 50],
        ],
        units: {
          output: { AA: { 1940: 11 }, BB: { 1940: 2 } },
          equipment: { air: { fighter: 12, cas: 1 } },
          production: { air: { 1940: 13 } },
        },
        flags: {},
        inflicted: { AA: { BB: 100 } },
        lost: { AA: { BB: 50 } },
        aircraft: {},
        casualties: {},
        airGaps: [],
        output: { AA: { 1940: 257 }, BB: { 1940: 100 } },
        equipment: { air: { fighter: 350, cas: 7 } },
        producers: { air: { fighter: { AA: 250, BB: 100 }, cas: { AA: 7 } } },
        production: { air: { 1940: 357 } },
      }
      const { Finale } = (window as any).report
      const f = (n: number) => ({
        soldiers: n === 13 ? 300 : 100,
        tanks: n === 13 ? 2 : 8,
        planes: 0,
        field_artillery: 7,
        org_damage: n === 13 ? 60 : 10,
        str_damage: n === 13 ? 10 : 20,
        week_casualties: n === 13 ? 15 : 5,
        week_ground_ic: n + 2,
        week_aircraft: 11,
        week_air_ic: 0,
        front_losses: n,
        loss_ground_ic: n * 2,
        loss_aircraft: n * 3,
        loss_air_ic: n * 30,
        front_battles: 4,
      })
      // A native 4K source must fill exactly one logical canvas at the
      // dissolve. Check the front map at the same density below.
      function mapAt2x(w: number, h: number) {
        const map = document.createElement('canvas')
        map.width = w * 2
        map.height = h * 2
        const corner = map.getContext('2d')!
        corner.fillStyle = '#782345'
        corner.fillRect(map.width - 20, map.height - 20, 20, 20)
        return map
      }
      const supply = {
        industryYears: [
          { year: 1940, hours: 8760, civ: { AA: 63, BB: 33 }, mil: { AA: 113, BB: 42 }, dock: { BB: 8 } },
        ],
        resources: {
          rubber: {
            missing: [555, 0],
            supplied: [0, 50],
            demand: [555, 50],
            totals: { demand: 555, supplied: 0 },
            peak: { index: 0, tag: 'BB', amount: 436 },
          },
        },
        balances: { oil: { missing: [0, 0], peak: null } },
        flows: { rubber: { produced: [125, 85], available: [-130, 470] } },
        shortDock: [0, 0],
        shortMil: [0, 8],
        leaders: { shortages: [] },
        countries: {},
      }
      const movie: Finale = new Finale(
        c,
        {
          labels: { countries: { AA: 'Alba', BB: 'Bora' } },
          nationalFlag: (code: string) => code,
          date: () => '1941-01-01 00:00',
          clock: [0, 24],
          series: { fronts: { 3: { points: [[2, 5, { 'F:A': f(13), 'F:B': f(19) }]] } } },
          meta: {
            frames: [
              { hours: 6940 * 8760, date: '1940-01-01 00:00' },
              { hours: 6941 * 8760, date: '1941-01-01 00:00' },
            ],
          },
        },
        {
          scene: { from: 1, to: 2, legend: { 'F:A': 'West', 'F:B': 'East' } },
          finale: [
            { side: 'F:A' },
            { compare: 'production' },
            { compare: 'frontHistory' },
            { compare: 'industry', title: 'Capacity' },
            { compare: 'resources', title: 'Inputs' },
          ],
        },
        {
          economy: {
            first: 1,
            hours: [6940 * 8760, 6941 * 8760],
            resources: { rubber: { ru: 'Резина', en: 'Rubber' } },
            balances: { oil: { ru: 'Нефть', en: 'Oil' } },
            flows: { rubber: { ru: 'Резина', en: 'Rubber' } },
            sides: { 'F:A': supply, 'F:B': supply },
          },
          frontCounts: { 3: { 2: { 'F:A': [120, 17, 11], 'F:B': [75, 72, 13] } } },
          frontStock: { 3: { 2: { 'F:A': [99, 0, 13, 0, 40, 0, 0, 0], 'F:B': [11, 0, 2, 0, 8, 0, 0, 0] } } },
          years: [1940],
          ends: [2],
          partial: [],
          sides: { 'F:A': side, 'F:B': side },
        },
        flags,
        mapAt2x(1920, 1080),
        (key: string) => (key === 'F:A' ? '#73734c' : '#6791da'),
      )
      movie.chapter(0)
      movie.draw(0)
      const lastCorner = Array.from(c.getImageData(1918, 1078, 1, 1).data)
      const strings: { label: string; x: number; y: number }[] = []
      c.fillText = (label, x, y) => {
        strings.push({ label, x, y })
      }
      const marks: string[] = []
      let paths = 0
      const fill = c.fill.bind(c)
      c.fill = ((path?: Path2D) => {
        if (path instanceof Path2D) {
          paths++
          fill(path, 'evenodd')
        } else fill()
      }) as typeof c.fill
      const draw = c.drawImage.bind(c)
      c.drawImage = (image: CanvasImageSource) => {
        if (image === flagA || image === flagB) marks.push(image === flagA ? 'AA' : 'BB')
      }
      function frame(chapter: number, t: number) {
        marks.length = paths = 0
        movie.chapter(chapter)
        movie.draw(t)
        return strings.splice(0)
      }
      const pages = [6.6, 14, 19, 36, 45, 55, 60].map((t) => frame(0, t / 63))
      frame(0, 20.9 / 63)
      const opening = [...marks]
      frame(0, 30 / 63)
      const producers = [...marks]
      const icons = paths
      const chart = frame(1, 0.21)
      // Inspect an unobscured point in the same equipment band on each side.
      const colors = [908, 1012].map((x) => Array.from(c.getImageData(x, 420, 1, 1).data))
      movie.chapter(2)
      c.drawImage = draw
      movie.draw(0.9, {
        page: movie.frontAt(0.9)!,
        map: mapAt2x(670, 388),
        title: 'North',
        sides: [
          { name: 'West', color: '#73504a', flags: [] },
          { name: 'East', color: '#0680b4', flags: [] },
        ],
      })
      const frontCorner = Array.from(c.getImageData(76 + 668, 113 + 386, 1, 1).data)
      const history = strings.splice(0)
      // The left army loses three times as many people. Its 75% share of the troops
      // and 25% of the inverse loss bar should put the centres on opposite sides.
      const splits = [249, 605].map((y) => Array.from(c.getImageData(1329, y, 1, 1).data))
      const industry = frame(3, 0.8).map((s) => s.label)
      const sheets = () =>
        movie.sheets(() => {
          throw Error('unexpected front')
        })
      const [bars] = sheets()
      bars.draw()
      const annual = strings.splice(0).map((s) => s.label)
      const supplies = frame(4, 21 / 31).map((s) => s.label)
      const volume = frame(4, 30 / 31).map((s) => s.label)
      const resources = sheets()
      resources[1].draw()
      const graph = strings.splice(0).map((s) => s.label)
      resources[2].draw()
      const quantity = strings.splice(0).map((s) => s.label)
      movie.chapter(1)
      // The final alliance only appears beyond this branch. Preserve the
      // order of the three participating camps, even without a report plan.
      const codes = ['F:M3', 'F:M2', 'F:M1', 'F:M4']
      const multi: Finale = new Finale(
        c,
        {
          meta: { frames: [{ date: '1940-01-01 00:00' }, { date: '1941-01-01 00:00' }] },
          plan: {
            actors: ['AA', 'BB', 'CC', 'DD'],
            groups: codes.map((code) => ({ code })),
            spans: {
              AA: [[1, 2, codes[0]]],
              BB: [[1, 2, codes[1]]],
              CC: [[2, 3, codes[2]]],
              DD: [[3, 4, codes[3]]],
            },
          },
        },
        {
          scene: { from: 1, to: 2, legend: Object.fromEntries(codes.map((code) => [code, code])) },
          finale: [{ compare: 'production', category: 'all' }],
        },
        {
          years: [1940],
          partial: [],
          ends: [2],
          sides: Object.fromEntries([...codes].reverse().map((code) => [code, side])),
        },
        flags,
        mapAt2x(1920, 1080),
        () => '#123456',
      )
      multi.chapter(0)
      multi.draw(0.85)
      const comparison = strings.splice(0)
      return {
        comparison,
        volume,
        quantity,
        industry,
        annual,
        supplies,
        graph,
        keys: [bars.key, ...resources.map((s) => s.key)],
        lastCorner,
        frontCorner,
        pages,
        chart,
        colors,
        producers,
        opening,
        icons,
        history,
        splits,
        reset: movie.frontAt(0.5) == null,
      }
    })
    const { pages, chart, colors } = frames
    expect(frames.reset).toBe(true)
    expect(frames.lastCorner).toEqual([120, 35, 69, 255])
    expect(frames.frontCorner).toEqual(frames.lastCorner)
    const entries = frames.history.map((s) => s.label)
    expect(entries).toEqual(
      expect.arrayContaining([
        'North',
        messages.finale.strength,
        messages.finale.inflictedDamage,
        messages.finale.toOrg,
        messages.finale.toStrength,
        messages.finale.recentLosses,
        messages.finale.frontLosses,
        messages.companiesGuns,
        messages.tanks,
        messages.lossesManpower,
        '75%',
        '25%',
        '×5',
        '×6',
        '×2',
        '×9',
        '99',
        '11',
        messages.manpower,
        messages.aircraft,
        messages.aircraft + ' · ' + messages.lossesUnits,
        messages.finale.ongoing,
      ]),
    )
    const ground = lang === 'ru' ? 'Техника · IC' : 'Equipment · IC'
    expect(frames.history.filter((s) => s.label === ground).map((s) => s.y)).toEqual([282, 638, 819])
    const weekly = frames.history.filter((s) => s.y === 646 && /^\d/.test(s.label) && s.x > 800)
    expect(weekly.map((s) => s.label)).toEqual(['15', '21'])
    const issued = frames.history.filter((s) => s.y === 283 && /^\d/.test(s.label))
    expect(issued.map(({ label }) => label)).toEqual(['99', '11'])
    expect(frames.keys).toEqual(['industry', 'resources', 'resource-deficits', 'resource-amounts'])
    for (const list of [frames.industry, frames.annual]) {
      expect(list).toEqual(expect.arrayContaining(['1940', '96', '155', '8']))
      expect(list.join(' ')).not.toMatch(/К КОНЦУ ПАРТИИ|AT THE END/)
    }
    for (const list of [frames.supplies, frames.graph]) {
      expect(list).toEqual(
        expect.arrayContaining([lang === 'ru' ? 'Резина' : 'Rubber', '555', '436', 'Bora']),
      )
      expect(list.some((s) => s.startsWith(lang === 'ru' ? 'Нефть' : 'Oil'))).toBeTruthy()
    }
    for (const list of [frames.volume, frames.quantity]) {
      expect(list.filter((label) => label === (lang === 'ru' ? 'Резина' : 'Rubber'))).toHaveLength(1)
      expect(list.filter((label) => label === '125')).toHaveLength(3)
      expect(list).not.toContain('470')
      expect(list).not.toContain('-130')
    }
    const [troops, losses] = frames.splits
    expect(troops[0]).toBeGreaterThan(troops[2])
    expect(losses[0]).toBeLessThan(losses[2])
    expect(entries.filter((t) => t === '∶')).toHaveLength(3)
    // Every chart keeps its own side on the same edge even if the lead changes.
    const sums = frames.history.filter((s) => s.y === 819 && /^\d/.test(s.label)).sort((a, b) => a.x - b.x)
    expect(sums.map((s) => s.label)).toEqual(['13', '19', '26', '38', '39', '57'])
    expect(entries.filter((t) => t.includes('1941'))).toHaveLength(1)
    // Overall production is denominated in IC. Only equipment breakdowns
    // use delivered pieces, even when both counts are available.
    for (const page of pages.slice(0, 6)) {
      expect(page.some(({ x, y }) => y > 970 && y < 1030)).toBeFalsy()
      expect(page.some(({ x, y }) => y < 200 && x > 1600)).toBeTruthy()
      expect(page.some(({ x, label }) => x > 1240 && label.endsWith('%'))).toBeFalsy()
      expect(page.some(({ x, label }) => x < 1210 && label.endsWith('%'))).toBeTruthy()
      const i = pages.indexOf(page)
      expect(page.some(({ x, label }) => x < 1240 && label === 'IC')).toBe(i < 2)
      expect(page.some(({ x, label }) => x > 1240 && label.endsWith(', IC'))).toBe(
        i === 0 || i === 2 || i === 3,
      )
    }
    for (const page of pages.slice(0, 2)) {
      const labels = page.map(({ label }) => label)
      expect(labels).toEqual(expect.arrayContaining(['357', '257', '100', 'IC']))
      expect(labels).not.toContain(lang === 'en' ? 'units' : 'шт.')
      expect(labels).not.toContain('13')
    }
    // The annual page uses the full width beside the ring for stacked
    // columns, with each total and its date centred on the same bar.
    const year = pages[1].find(({ label }) => label === '1940')!
    expect(year.y).toBeGreaterThan(850)
    expect(pages[1].some(({ x, y, label }) => x === year.x && y < 346 && label === '357')).toBe(true)
    for (const page of pages.slice(2, 4)) {
      const heading = page.find(({ x, y }) => x === 1530 && y === 279)!
      expect(heading.label).toBe(lang === 'en' ? 'OUTPUT BY TYPE, IC' : 'ВЫРАБОТКА ПО ТИПАМ, IC')
    }
    const details = pages[3]
    expect(
      details.filter(({ label }) => label.toLowerCase().includes(messages.aircraft.toLowerCase())),
    ).toHaveLength(1)
    expect(
      details.filter(({ x, y }) => x === 383 && Math.abs(y - 642) < 100).map(({ label }) => label),
    ).toEqual(['13', lang === 'en' ? 'units' : 'шт.'])
    expect(frames.producers).toEqual(expect.arrayContaining(['AA', 'BB']))
    expect(frames.icons).toBeGreaterThanOrEqual(3)
    expect(pages[6].map((t) => t.label)).toContain('Alba')
    expect(chart.map((t) => t.label)).toContain('1940')
    for (const rows of [chart, frames.comparison]) {
      expect(rows.filter(({ label }) => label.includes(lang === 'ru' ? 'шт.' : 'units'))).toHaveLength(1)
    }
    expect(frames.comparison.filter(({ label }) => label.startsWith('F:')).map(({ label }) => label)).toEqual(
      ['F:M3', 'F:M2', 'F:M1'],
    )
    const centers = frames.comparison.filter(({ label }) => label === '357').map(({ x }) => x)
    expect(centers).toHaveLength(3)
    expect(centers[1]).toEqual(960)
    expect(centers[2] - centers[1]).toBeCloseTo(centers[1] - centers[0])
    expect(chart.map((t) => t.label).join(' ')).not.toMatch(/[≈≤≥%]/)
    expect(colors[0][2]).toBeLessThan(colors[0][1])
    expect(colors[1][2]).toBeGreaterThan(colors[1][1])
  })
}
