import { expect, test, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

// Opt in to exercising the two indexed reference archives. No game files are
// distributed with the project and these tests never create or alter imports.
const base = process.env.REPLAY_URL
const host = `${base}/#id=1936-1941&frame=841`
test.skip(!base, 'Point REPLAY_URL at a server with both local reference campaigns')
test.use({
  viewport: { width: 1440, height: 900 },
  launchOptions: { executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader'] },
})
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const frame = (p: Page, n: number) =>
  expect(p.getByRole('slider', { name: 'Шкала времени' })).toHaveAttribute('aria-valuenow', String(n))
const errors = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page: p }) => {
  const list: string[] = []
  errors.set(p, list)
  p.on('pageerror', (err) => list.push(String(err)))
  p.on('response', (r) => {
    if (!r.ok() && r.status() !== 304) list.push(r.url() + ': ' + r.status())
  })
  await p.goto(host)
  await frame(p, 841)
  await expect(p.locator('.gpu-error')).toHaveCount(0)
})
test.afterEach(async ({ page: p }) => {
  expect(errors.get(p)).toEqual([])
})

test('June 20: front, technology, synchronized graph, ratio and CSV', async ({ page: p }) => {
  await expect(p.locator('.b-heading')).toContainText('Восточный фронт')
  await expect(p.locator('.b-total')).toHaveText(['3 650 336', '2 236 681'])
  await p.locator('summary').filter({ hasText: 'Вооружение по типам' }).click()
  const light = p.locator('.b-gear').filter({ hasText: 'Лёгкие танки' })
  await expect(light.locator('.num').first()).toHaveText('1 789')
  await light.dblclick()
  const first = p.locator('.plot-row:not(.plot-labels) b').first()
  await expect(first).toHaveText('1 789')
  const csv = p.waitForEvent('download')
  await button(p, 'Экспортировать все сейвы в CSV').click()
  const rows = (await readFile(await (await csv).path(), 'utf8')).split('\r\n')
  expect(rows.length).toBe(855)
  expect(rows[841]).toContain('1941-06-20')
  expect(rows[841].split(',')[6]).toBe('1789')
  await p.getByLabel('Расчёт', { exact: true }).selectOption('index')
  await button(p, 'Поставить A на ближайший сейв (Shift + клик)').click()
  await expect(first).toHaveText('100')
  await button(p, 'По странам').click()
  await p.locator('.metrics input').fill('выработка')
  await p.getByText('Военная выработка', { exact: true }).first().click()
  await button(p, 'Добавить страну или альянс').click()
  await p.locator('.actoritems button').filter({ hasText: 'Германия' }).click()
  await expect(p.locator('.plot-row:not(.plot-labels)')).toHaveCount(3)
  await button(p, 'Показать карту рядом с графиком').click()
  await expect(p.locator('.world')).toBeVisible()
  await p.locator('.plot-box .graph').click({ position: { x: 8, y: 60 } })
  await frame(p, 1)
  await expect(p.locator('.readout')).toContainText('1936')
  await p.keyboard.press('Escape')
  await expect(p.locator('.note-frame')).toContainText('Фронт ещё не сформирован')
})

test('exact source, date lookup, bookmarks, next and previous through interpolated time', async ({
  page: p,
}) => {
  await p.keyboard.press('g')
  const sha = (await p.locator('.sum').innerText()).trim()
  await p.keyboard.press('Escape')
  const downloaded = p.waitForEvent('download')
  await p.locator('.transport .download').click()
  const file = await downloaded
  expect(file.suggestedFilename()).toMatch(/\.hoi4$/)
  expect(
    createHash('sha256')
      .update(await readFile(await file.path()))
      .digest('hex'),
  ).toBe(sha)
  await p.keyboard.press('b')
  await p.locator('.d-note input').fill('К началу кампании')
  await p.keyboard.press('Enter')
  await p.keyboard.press('g')
  await p.locator('.d-filter input').fill('№186')
  await expect(p.locator('.save-info button')).toContainText('186')
  await p.keyboard.press('Enter')
  await frame(p, 186)
  await p.keyboard.press('b')
  await p.locator('.d-book button').first().click()
  await frame(p, 841)
  await button(p, 'Скорость воспроизведения').click()
  await p.locator('.speedlist button').first().click()
  await p.keyboard.press('Space')
  await expect(p.locator('.live')).toContainText('841 → 842')
  await p.keyboard.press('Space')
  await p.keyboard.press('ArrowLeft')
  await frame(p, 841)
  await expect(p.locator('.live')).toHaveCount(0)
  await p.keyboard.press('ArrowRight')
  await frame(p, 842)
  await expect(p.locator('.download').first()).toHaveAttribute('href', /\/save\/842$/)
})

test('change cutoff and preserve air strength, settings URL and movable map', async ({ page: p }) => {
  const air = p.locator('.b-compare').nth(3),
    airText = await air.innerText()
  await button(p, 'Настройки плеера').click()
  await p.locator('input[type=number]').fill('150')
  await button(p, 'Применить').click()
  await p.keyboard.press('Escape')
  await expect(p.locator('.b-total').first()).not.toHaveText('3 650 336')
  await expect(air).toHaveText(airText, { useInnerText: true })
  await p.keyboard.press('t')
  await expect(p.locator('.world')).toHaveClass(/ispaper/)
  await p.keyboard.press('f')
  await expect(p.locator('.timeline')).toHaveCount(0)
  await p.keyboard.press('Escape')
  await button(p, 'Линза карты').click()
  await expect(p.locator('.lensgrid button')).toHaveCount(12)
  await p.locator('.lensgrid button').nth(1).click()
  await expect(p).toHaveURL(/km=150/)
  await p.reload()
  await expect(p.locator('.b-radius')).toContainText('150 км')
  await expect(p.locator('.world')).toHaveClass(/ispaper/)
  await p.keyboard.press('Slash')
  await p.locator('.d-filter input').fill('Минск')
  await p.keyboard.press('Enter')
  await expect(p.locator('.b-heading')).toContainText('Минск')
  await expect(p.locator('.b-occupy').first()).toContainText('Контроль')
  await expect(p).toHaveURL(/sel=p-/)
})

test('switch to a second campaign after navigating events and graph', async ({ page: p }) => {
  await p.keyboard.press('3')
  await button(p, 'Предыдущее событие').click()
  await expect(p.locator('.seekline')).not.toHaveAttribute('aria-valuenow', '841')
  await p.keyboard.press('2')
  await expect(p.locator('.plot-table')).toBeVisible()
  await p.locator('.current').click()
  await p.locator('.lib-entry').filter({ hasText: 'Испания и Китай' }).getByText('Смотреть').click()
  await frame(p, 269)
  await expect(p.locator('.seekline')).toHaveAttribute('aria-valuemax', '269')
  await expect(p.locator('.current')).toContainText('Испания и Китай')
  await expect(p.locator('.b-heading')).not.toContainText('Восточный фронт')
  await expect(p.locator('.plot-table')).toHaveCount(0)
  await expect
    .poll(() => p.evaluate(() => Number(new URLSearchParams(location.hash.slice(1)).get('x'))))
    .toBeGreaterThan(3900)
  await p.keyboard.press('Home')
  await frame(p, 1)
  await p.keyboard.press('End')
  await frame(p, 269)
  await expect(p).toHaveURL(/id=1936-1937/)
})

test('local scope and country reports load, unit route returns to map', async ({ page: p }) => {
  await p.keyboard.press('4')
  await expect(p.locator('.co-cards')).toBeVisible()
  await expect(p.locator('.r-scope')).toContainText('На фронте')
  await p.locator('.r-scope .action').click()
  await expect(p.locator('.co-cards')).toBeVisible()
  await p.locator('.r-list button').filter({ hasText: 'Германия' }).first().click()
  const tabs = p.locator('.r-tabs button')
  await expect(tabs).toHaveCount(7)
  for (const tab of ['Авиация', 'Экономика', 'Склады', 'Потери', 'Бои', 'Страна', 'Состав']) {
    await tabs.filter({ hasText: tab }).click()
    await expect(p.locator('.r-body [role=status]')).toHaveCount(0)
    await expect(p.locator('.r-body [role=alert]')).toHaveCount(0)
    await expect.poll(async () => (await p.locator('.r-body').innerText()).length).toBeGreaterThan(105)
  }
  await p.locator('.co-tabs button').filter({ hasText: 'Дивизии' }).click()
  await p.locator('.co-unit-row').first().click()
  await button(p, 'История части').first().click()
  await expect(p.locator('.route-panel')).toContainText('поз.')
  await p.keyboard.press('Escape')
  await expect(p.locator('.route-panel')).toHaveCount(0)
})

test('changing the map statistic preserves totals and survives a reload in Chronicle', async ({
  page: p,
}) => {
  await button(p, 'Настроить слои').click()
  const counter = p.getByLabel('Число на фронте')
  await counter.selectOption('medium_tanks')
  await expect(p.locator('.contact-key')).toHaveText('Средние танки')
  await counter.selectOption('cas')
  await button(p, 'Настроить слои').click()
  await p.keyboard.press('t')
  await expect(p.locator('.atlas-date')).toContainText('Штурмовики')
  await expect(p).toHaveURL(/counter=cas/)
  await p.reload()
  await frame(p, 841)
  await expect(p.locator('.world')).toHaveClass(/ispaper/)
  await expect(p.locator('.atlas-date')).toContainText('Штурмовики')
  await expect(p.locator('.b-total')).toHaveText(['3 650 336', '2 236 681'])
})
