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

test('click a pocket on the map at an intermediate date, rewind and inspect the outcome', async ({
  page: p,
}) => {
  await expect(p.locator('.b-heading')).toContainText('Восточный фронт')
  await p.mouse.move(672, 410)
  await expect(p.locator('.map-hint .event-parties')).toContainText('СССР')
  await expect(p.locator('.map-hint .event-parties .flag')).toHaveCount(1)
  await expect(p.locator('.map-hint .event-detail')).toContainText('9 див.')
  await p.mouse.click(672, 410)
  const current = p.locator('.chronicle-entry.on')
  await expect(current).toContainText('Станиславов')
  await frame(p, 841)
  const counters = current.locator('.episode-counts b')
  await expect(counters).toHaveText(['9 див.', '108 952', '≈1'])
  await expect(current.locator('.episode-bar button')).toHaveCount(10)
  await current.locator('.episode-ends button').first().click()
  await frame(p, 839)
  await expect(counters).toHaveText(['10 див.', '121 732', '0'])
  await current.locator('.episode-bar button').last().click()
  await frame(p, 848)
  await expect(counters).toHaveText(['2 див.', '20 314', '≈8'])
  await current.locator('.episode-ends button').last().click()
  await frame(p, 849)
  await expect(current.locator('.episode-result')).toContainText('Котёл ликвидирован')
  await expect(counters).toHaveText(['10 див.', '0', '≈10'])
  await current.getByText('Судьба дивизий', { exact: false }).click()
  await expect(current.locator('.episode-unit')).toHaveCount(10)
})

test('major sea battle has a single record with reinforcements, total losses and a link to each wreck', async ({
  page: p,
}) => {
  await p.keyboard.press('3')
  await button(p, 'Морские бои').click()
  const current = p.locator('.chronicle-entry.on')
  await p.locator('.j-line').filter({ hasText: 'Восток Северного моря' }).first().click()
  await frame(p, 229)
  await expect(current).toContainText('Бой №15962')
  await expect(current.locator('.episode-counts b')).toHaveText(['6 : 10', '8 ч', '0 : 0'])
  await current.locator('.episode-ends button').last().click()
  await frame(p, 234)
  await expect(current.locator('.episode-counts b')).toHaveText(['6 : 10', '31 : 10', '2 : 2'])
  await current.locator('summary').filter({ hasText: 'Потопленные' }).click()
  await expect(current.locator('.episode-unit')).toHaveCount(4)
  await current.locator('.episode-unit').filter({ hasText: 'HMS Somali' }).click()
  await expect(current).toContainText('Бой №15962')
  await p.locator('.j-line').filter({ hasText: 'Жёлтое море' }).first().click()
  await frame(p, 34)
  await expect(current).toContainText('Начальные силы неизвестны')
  await expect(current.locator('.episode-counts b')).toHaveText(['—', '—', '1 : 11'])
})

test('a breakthrough stays selected across a reload, export and return to the map', async ({ page: p }) => {
  await p.goto(`${base}/#id=1936-1941&frame=572&episode=ring-565-5079`)
  await p.reload()
  await frame(p, 572)
  const row = p.locator('.chronicle-entry.on')
  await expect(row.locator('.episode-result')).toContainText('Кольцо прорвано')
  await expect(row.locator('.episode-counts b')).toHaveText(['2 див.', '2', '0'])
  await expect(row.locator('a')).toHaveAttribute('href', /572/)
  await row.locator('.episode-bar button').first().click()
  await frame(p, 565)
  await expect(row.locator('a')).toHaveAttribute('href', /565/)
  await row.locator('.episode-ends button').last().click()
  await frame(p, 572)
  await row.getByText('На карту', { exact: true }).click()
  await frame(p, 572)
  await expect(p).not.toHaveURL(/episode=/)
})

test('last save during combat shows observed losses without fabricating an outcome', async ({ page: p }) => {
  await p.goto(`${base}/#id=1936-1937&frame=269&episode=sea-12902`)
  await p.reload()
  await frame(p, 269)
  const row = p.locator('.chronicle-entry.on')
  await expect(row.locator('.episode-ends button').last()).toContainText('Последний снимок')
  await expect(row.locator('.episode-result')).toHaveCount(0)
  await expect(row.locator('.episode-counts b')).toHaveText(['33 : 11', '46 ч', '0 : 6'])
})

// Compare only the transparent annotation canvas, excluding buttons, toasts,
// the clock and the lighting in the terrain shader.
async function annotations(p: Page) {
  return p.locator('.world canvas[aria-label]').evaluate(async (canvas: HTMLCanvasElement) => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    return pixels.reduce((hash, x) => Math.imul(hash ^ x, 16777619), 2166136261)
  })
}

test('province divisions are off by default and only appear at close zoom', async ({ page: p }) => {
  const army = p.locator('.maptools .layer').first()
  for (const zoom of [5.99, 6.132]) {
    await p.goto('about:blank')
    await p.goto(`${base}/#id=1936-1941&frame=52&sel=p-9294&x=2978.8&y=504.8&z=${zoom}&lens=political`)
    await frame(p, 52)
    await expect(p.locator('.zoom-level')).toHaveText(zoom >= 6 ? '6,13×' : '5,99×')
    await expect(army).toHaveAttribute('aria-pressed', 'false')
    const empty = await annotations(p)
    await army.click()
    await expect(army).toHaveAttribute('aria-pressed', 'true')
    expect((await annotations(p)) !== empty).toBe(zoom >= 6)
    await army.click()
    expect(await annotations(p)).toEqual(empty)
  }
})

test('configure independent front labels in both styles and restore them from the URL', async ({
  page: p,
}) => {
  const layers = button(p, 'Настроить слои'),
    check = (name: string) => p.getByRole('checkbox', { name, exact: true })
  await layers.click()
  await expect(check('Дивизии')).not.toBeChecked()
  await expect(check('Силы сторон')).toBeChecked()
  await check('Линии фронта').uncheck()
  await check('Авиация').uncheck()
  await button(p, 'Настроить подписи').click()
  await button(p, 'Оснащение').click()
  await p.getByLabel('Число на фронте').selectOption('soldiers')
  await button(p, 'Убрать · Грузовики').click()
  await p.getByLabel('Дополнительный показатель 3').selectOption('fighters')
  await button(p, 'Выбранный').click()
  await p.locator('.stat-segments button').filter({ hasText: 'Кратко' }).click()
  await expect(p).toHaveURL(/fronts=selected/)
  await expect(p).toHaveURL(/compact=1/)
  await layers.click()
  await p.keyboard.press('t')
  await expect(p.locator('.world')).toHaveClass(/ispaper/)
  await p.reload()
  await frame(p, 841)
  await layers.click()
  await expect(check('Линии фронта')).not.toBeChecked()
  await expect(check('Силы сторон')).toBeChecked()
  await expect(check('Авиация')).not.toBeChecked()
  await button(p, 'Настроить подписи').click()
  await expect(p.getByLabel('Дополнительный показатель 1')).toHaveValue('field_support')
  await expect(p.getByLabel('Дополнительный показатель 2')).toHaveValue('field_mechanized')
  await expect(p.getByLabel('Дополнительный показатель 3')).toHaveValue('fighters')
  await expect(button(p, 'Выбранный')).toHaveAttribute('aria-pressed', 'true')
  await button(p, 'Подписи фронтов').click()
  for (const theme of ['Хроника', 'Неон']) {
    await expect(button(p, theme)).toHaveAttribute('aria-pressed', 'true')
    const labeled = await annotations(p)
    await check('Дивизии').check()
    expect(await annotations(p)).toEqual(labeled)
    await check('Силы сторон').uncheck()
    expect(await annotations(p)).not.toEqual(labeled)
    await check('Дивизии').uncheck()
    await check('Силы сторон').check()
    if (theme === 'Хроника') {
      await layers.click()
      await p.keyboard.press('t')
      await layers.click()
    }
  }
  await button(p, 'Настроить подписи').click()
  await button(p, 'Только главное').click()
  await expect(p).toHaveURL(/extra=-/)
  await p.reload()
  await frame(p, 841)
  await layers.click()
  await button(p, 'Настроить подписи').click()
  await expect(p.locator('.stat-extras select')).toHaveCount(1)
  await expect(p.locator('.stat-extras select')).toHaveValue('')
  await button(p, 'Сбросить').click()
  await expect(p.locator('.stat-extras select')).toHaveCount(3)
  await button(p, 'Подписи фронтов').click()
  await expect(check('Линии фронта')).not.toBeChecked()
})

test('North Sea callout keeps the flags and ship totals in the same order', async ({ page: p }) => {
  await p.goto('about:blank')
  await p.goto(`${base}/#id=1936-1941&frame=231&x=2891&y=422&z=2`)
  await frame(p, 231)
  const map = (await p.locator('.world canvas[aria-label]').boundingBox())!
  for (const style of ['Неон', 'Хроника']) {
    await button(p, style).click()
    await p.mouse.move(map.x + map.width / 2, map.y + map.height / 2)
    const hint = p.locator('.map-hint')
    await expect(hint.locator('.event-parties .flag')).toHaveCount(2)
    await expect(hint.locator('.event-parties .actor')).toHaveText(['Германия', 'Великобритания'])
    await expect(hint.locator('.event-detail')).toHaveText('26 : 10 кораблей · потери 2 : 0')
  }
})
