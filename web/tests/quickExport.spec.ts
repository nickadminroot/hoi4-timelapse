import { expect, test, type Page } from '@playwright/test'
import { playable, type Campaign, type Job } from '../src/data'
import { languages, type Language } from '../src/i18n'
import { makeDiagnostic } from '../src/i18n/diagnostics'

const campaign = {
  id: 'campaign',
  title: 'Мультиплеер · Европа',
  source: '/recordings/Europe',
  game: '/games/HOI4',
  mods: [],
  land: 'both',
  scale: 1,
  featured: 1,
  count: 12,
  start: '1939-09-01 00:00',
  end: '1941-07-01 00:00',
  version: '1',
  fingerprint: 'profile',
  layers: [],
  events: 70,
  fields: 20,
  fronts: 8,
  runs: 2,
} satisfies Campaign
const exporting: Job = {
  id: campaign.id,
  title: campaign.title,
  action: 'images',
  status: 'running',
  stage: 'Подготовка отчёта',
  done: 0,
  total: 0,
  started: 1,
}

test('image export leaves the imported campaign playable', () => {
  expect(playable(campaign, exporting)).toBe(true)
  expect(playable({ ...campaign, archived: true }, exporting)).toBe(false)
  expect(playable(campaign, { ...exporting, action: 'archive' })).toBe(false)
})

test('export diagnostics localize known errors and preserve renderer details', () => {
  const en = makeDiagnostic('en')
  expect(en('Для отчёта нужны два сохранения на разные даты одной ветки')).toBe(
    languages.en.messages.server.reportSaves,
  )
  expect(en('Не удалось сохранить отчёт PNG. См. журнал плеера')).toBe(languages.en.messages.server.reportLog)
  expect(en('Не удалось сохранить отчёт PNG. Error: /tmp/Отчёт')).toBe(
    'Could not save the PNG report. Error: /tmp/Отчёт',
  )
})

// Exercise the player dialog and its production CSS without a replay server or a local library.
const files = new Map<string, string | Uint8Array>()
async function openLibrary(page: Page, language: Language) {
  const campaigns = [
    ...Array.from({ length: 4 }, (_, i) => ({
      ...campaign,
      id: `old${i}`,
      title: `Archive ${i}`,
      archived: true,
    })),
    campaign,
  ]
  const server = { job: null as Job | null, requests: [] as unknown[], reject: false }
  await page.route('https://chronos.test/**', (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname === '/api/library') return route.fulfill({ json: { campaigns, job: server.job } })
    if (pathname === '/api/images' && request.method() === 'POST') {
      server.requests.push(request.postDataJSON())
      if (server.reject)
        return route.fulfill({ status: 409, json: { error: 'Библиотека уже выполняет другую задачу' } })
      server.job = exporting
      return route.fulfill({ status: 202, json: { id: campaign.id } })
    }
    const body = files.get(pathname === '/' ? '/index.html' : pathname)
    if (!body) return route.fulfill({ status: 404 })
    const contentType =
      pathname === '/'
        ? 'text/html'
        : pathname.endsWith('.js')
          ? 'text/javascript'
          : pathname.endsWith('.css')
            ? 'text/css'
            : 'font/woff2'
    return route.fulfill({ contentType, body: typeof body === 'string' ? body : Buffer.from(body) })
  })
  // A bookmark to an archived campaign opens the library without loading a player.
  await page.goto(`https://chronos.test/?lang=${language}#id=old0`)
  await expect(page.getByRole('dialog')).toBeVisible()
  return server
}

test.use({
  launchOptions: { executablePath: process.env.CHROMIUM },
  permissions: ['clipboard-read', 'clipboard-write'],
})

test.describe('quick PNG export from the library', () => {
  test.skip(!process.env.CHROMIUM && !process.env.REPLAY_URL, 'Requires local Chromium')
  test.beforeAll(async () => {
    const { build } = await import('vite')
    const result = await build({ configFile: false, logLevel: 'error', build: { write: false } })
    for (const file of (Array.isArray(result) ? result[0] : result).output) {
      files.set('/' + file.fileName, file.type === 'chunk' ? file.code : file.source)
    }
  })

  for (const language of ['ru', 'en'] as const) {
    test(`one click exports PNGs, reports progress and copies the result folder (${language})`, async ({
      page,
    }) => {
      const msg = languages[language].messages
      if (language === 'ru') await page.setViewportSize({ width: 320, height: 700 })
      const server = await openLibrary(page, language)
      const button = page.getByRole('button', { name: msg.quickExport, exact: true })
      const status = page.getByRole('status')
      await expect(button).toHaveCount(1)
      await expect(button).toHaveAttribute(
        'title',
        language === 'ru' ? /PNG без видео/ : /PNG report without video/,
      )
      await button.click()
      await expect.poll(() => server.requests).toEqual([{ id: campaign.id, language }])
      await expect(status).toBeInViewport()
      await expect(status).toContainText(msg.server.preparingReport)
      await expect(button).toBeDisabled()
      await expect(page.getByRole('button', { name: msg.watch, exact: true })).toBeEnabled()
      server.job = { ...exporting, stage: 'Сохранение PNG', done: 7 }
      await expect(status).toContainText(msg.server.savingPng)
      await expect(status).toContainText('7 PNG')
      await expect(status.getByRole('progressbar')).toBeVisible()
      await expect(status.getByRole('progressbar')).not.toHaveAttribute('value')
      await page.reload()
      await expect(status).toContainText('7 PNG')
      await expect(button).toBeDisabled()
      await expect(page.getByRole('button', { name: msg.watch, exact: true })).toBeEnabled()

      const output = '/tmp/Мои отчёты/' + 'Европа'.repeat(18)
      server.job = { ...exporting, status: 'done', stage: 'Готово', done: 43, total: 43, output }
      await expect(status).toContainText(msg.server.ready)
      await expect(status).toContainText('43 PNG')
      await expect(status.getByRole('progressbar')).toHaveCount(0)
      await expect(status.getByRole('link')).toHaveCount(0)
      await expect(status.getByText(output, { exact: true })).toBeVisible()
      await expect(button).toBeEnabled()
      await page.setViewportSize({ width: 320, height: 700 })
      await page.evaluate(() => document.fonts.ready)
      const overflow = await page
        .locator('.dlibrary, .lib-list, .lib-entry, .lib-status, .lib-actions, .lib-output')
        .evaluateAll((items) =>
          items.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.className),
        )
      expect(overflow).toEqual([])
      await status.getByRole('button', { name: msg.copyFolderPath }).click()
      await expect(status).toContainText(msg.folderPathCopied)
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(output)
      // Local HTTP and restricted browsers may not expose the clipboard API.
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
      await status.getByRole('button', { name: msg.copyFolderPath }).click()
      await expect(status).toContainText(msg.browserBlockedCopying)
      await expect(status.getByText(output, { exact: true })).toHaveCSS('user-select', 'all')
      expect(server.requests).toHaveLength(1)
    })
  }

  test('launch failures and job errors appear in the status and allow retry', async ({ page }) => {
    const msg = languages.en.messages
    const server = await openLibrary(page, 'en')
    const button = page.getByRole('button', { name: msg.quickExport })
    const status = page.getByRole('status')
    server.reject = true
    await button.click()
    await expect(status).toContainText(msg.server.libraryBusy)
    await expect(button).toBeEnabled()
    server.reject = false
    await button.click()
    await expect.poll(() => server.requests.length).toBe(2)
    server.job = { ...exporting, status: 'error', stage: 'Не удалось сохранить отчёт PNG. Disk full' }
    await expect(status).toContainText('Could not save the PNG report. Disk full')
    await expect(status.getByRole('progressbar')).toHaveCount(0)
    await expect(button).toBeEnabled()
  })
})
