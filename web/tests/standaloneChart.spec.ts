import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

test.skip(!process.env.CHROMIUM && !process.env.REPLAY_URL, 'Requires local Chromium')
test.use({ launchOptions: { executablePath: process.env.CHROMIUM } })

for (const lang of ['ru', 'en']) {
  test(`offline chart localises names, notes and dates (${lang})`, async ({ page }, info) => {
    const en = lang === 'en'
    const csv = info.outputPath('stats.csv.gz')
    const html = info.outputPath('chart.html')
    const rows = [
      'frame,run,date,hours,delta_hours,scope,code,side,faction_name,soldiers,observed_casualties',
      '1,1,1936-02-03 12:00,0,0,side,F:7,F:7,faction_template_axis,1234,0',
      '1,1,1936-02-03 12:00,0,0,side,F:4,F:4,Custom name,5678,0',
    ]
    writeFileSync(csv, gzipSync(rows.join('\n')))
    const args = ['../parser/chart.py', csv, html, 'F:7', 'F:4']
    if (en) args.push('--language', 'en')
    execFileSync(process.env.PYTHON || 'python3', args)
    await page.goto(pathToFileURL(html).href)
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    await expect(page.locator('#left :checked')).toHaveText(en ? 'Axis' : 'Ось')
    await expect(page.locator('#right :checked')).toHaveText('Custom name')
    await expect(page.locator('#stamp')).toHaveText(en ? '1936-02-03 · 12:00' : '03.02.1936 · 12:00')
    const metric = page.getByRole('combobox', { name: en ? 'Metric' : 'Показатель' })
    await metric.selectOption('observed_casualties')
    await expect(page.locator('#note')).toContainText(en ? 'Increases in casualties' : 'прирост потерь')
    await expect(page.locator('#a')).toHaveText('0')
  })
}
