import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { languages } from '../src/i18n'
import type { Finale } from '../movie/finale'

// Use the same canvas renderer as the offline studio, without loading an archive.
test.skip(!process.env.CHROMIUM && !process.env.REPLAY_URL, 'Requires local Chromium')
test.use({ launchOptions: { executablePath: process.env.CHROMIUM } })
for (const [lang, { messages }] of Object.entries(languages)) {
  test(`finale keeps one title, a bare total and no marginal captions (${lang})`, async ({ page }) => {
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
      const empty = { flags: {}, inflicted: {}, lost: {}, aircraft: {}, casualties: {}, airGaps: [] }
      const side = {
        ...empty,
        output: { AA: { 1940: 357 } },
        equipment: { air: { fighter: 357 } },
        production: { air: { 1940: 357 } },
      }
      const { Finale } = (window as any).report
      const movie: Finale = new Finale(
        c,
        {
          labels: { countries: { AA: 'Alba' } },
          nationalFlag: () => null,
          meta: { frames: [{ date: '1940-01-01 00:00' }, { date: '1941-01-01 00:00' }] },
        },
        {
          scene: { from: 1, to: 2, legend: { 'F:A': 'West', 'F:B': 'East' } },
          finale: [{ side: 'F:A' }, { compare: 'production' }],
        },
        { years: [1940], ends: [2], partial: [], sides: { 'F:A': side, 'F:B': side } },
        new Map(),
        canvas,
        (key: string) => (key === 'F:A' ? '#73734c' : '#6791da'),
      )
      const strings: { label: string; x: number; y: number }[] = []
      c.fillText = (label, x, y) => {
        strings.push({ label, x, y })
      }
      function frame(chapter: number, t: number) {
        movie.chapter(chapter)
        movie.draw(t)
        return strings.splice(0)
      }
      const pages = [4, 13, 18, 29, 44, 53, 60].map((t) => frame(0, t / 63))
      const chart = frame(1, 0.8)
      // Inspect an unobscured point in the same equipment band on each side.
      const colors = [845, 1075].map((x) => Array.from(c.getImageData(x, 420, 1, 1).data))
      return { pages, chart, colors }
    })
    const { pages, chart, colors } = frames
    for (const page of [...pages, chart]) {
      expect(page.filter(({ x, y }) => y > 970 || (y < 200 && x > 1000))).toEqual([])
    }
    const details = pages[3]
    expect(
      details.filter(({ label }) => label.toLowerCase().includes(messages.aircraft.toLowerCase())),
    ).toHaveLength(1)
    expect(details.filter(({ x, y }) => x < 800 && y > 230).map(({ label }) => label)).toEqual(['357', 'IC'])
    expect(pages[6].map((t) => t.label)).toContain('Alba')
    expect(chart.map((t) => t.label)).toContain('1940')
    expect(colors[0][2]).toBeLessThan(colors[0][1])
    expect(colors[1][2]).toBeGreaterThan(colors[1][1])
  })
}
