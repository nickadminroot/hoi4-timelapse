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
  // Keep the 2D annotation rasterizer stable across pixel reads. Chromium
  // can otherwise change it between draws, altering antialiasing and shadows.
  launchOptions: {
    executablePath: process.env.CHROMIUM,
    args: ['--enable-unsafe-swiftshader', '--disable-accelerated-2d-canvas'],
  },
})
// Use the same political identity as the imported game and its ordered mods.
async function countries(p: Page): Promise<Record<string, string>> {
  const response = await p.request.get(`${base}/api/1936-1941/labels?lang=ru&countries=2`)
  expect(response.ok()).toBeTruthy()
  return (await response.json()).countries
}
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
// The first draw of a large archive on software WebGL can exceed five seconds.
const frame = (p: Page, n: number, name = 'Шкала времени') =>
  expect(p.getByRole('slider', { name })).toHaveAttribute('aria-valuenow', String(n), {
    timeout: 15_000,
  })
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
  await p
    .locator('.actoritems button')
    .filter({ hasText: (await countries(p)).GER })
    .click()
  await expect(p.locator('.plot-row:not(.plot-labels)')).toHaveCount(3)
  await button(p, 'Показать карту рядом с графиком').click()
  await expect(p.locator('.world')).toBeVisible()
  await button(p, 'Абсолютный').click()
  await p.locator('.plot-box .graph').click({ position: { x: 8, y: 60 } })
  await frame(p, 1)
  await expect(p.locator('.readout')).toContainText('1936')
  await p.keyboard.press('Escape')
  await expect(p.locator('.note-frame')).toContainText('Фронт ещё не сформирован')
})

test('map and analysis share the same series, calculation, range and comparison save', async ({
  page: p,
}) => {
  const chart = p.getByRole('region', { name: 'График на карте' })
  await expect(chart).toContainText('Военная выработка за всё время · IC')
  await expect(chart.locator('.scale-summary')).toHaveText('180 дн.')
  await expect(chart.locator('.dash-cell')).toHaveCount(9)
  await expect(chart.locator('.dash-legend .square')).toHaveCount(4)
  await button(p, 'Графики').click()
  await expect(p.locator('.plot-name')).toContainText('Военная выработка за всё время')
  await button(p, 'На фронте').click()
  await button(p, 'Наложить · Дивизии').click()
  await button(p, 'Разделить на другой показатель').click()
  await p.locator('.ratio-panel button').filter({ hasText: 'Танки' }).first().click()
  await p.getByLabel('Расчёт', { exact: true }).selectOption('index')
  const mark = button(p, 'Поставить A на ближайший сейв (Shift + клик)')
  await mark.click()
  const before = await mark.textContent()
  await p.locator('.plot-caption .scale-summary').click()
  await button(p, '7 дн.').click()
  await button(p, 'Вернуться к карте').click()
  await expect(chart).toContainText('Восточный фронт')
  await expect(chart).toContainText('Танки')
  await expect(chart.locator('.map-chart-values .num')).toHaveText(['100', '100'])
  const graph = chart.locator('.graph')
  await graph.click({ position: { x: 6, y: 42 }, modifiers: ['Shift'] })
  await frame(p, 841)
  await button(p, 'Открыть большой график').click()
  await expect(mark).not.toHaveText(before!)
  await expect(p.locator('.plot-caption .scale-summary')).toHaveText('7 дн.')
  await expect(button(p, 'Относительный')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.getByLabel('Расчёт', { exact: true })).toHaveValue('index')
  await button(p, 'Скрыть ряд').last().click()
  const value = p.locator('.plot-row:not(.hidden) b.num').first()
  const saved = await value.innerText()
  await p.keyboard.press('Escape')
  await expect(chart.locator('.map-chart-values .num')).toHaveText([saved])
  await graph.click({ position: { x: 6, y: 42 } })
  await expect(p.locator('.seekline')).not.toHaveAttribute('aria-valuenow', '841')
  await expect(chart.locator('.map-chart-values .num')).toHaveText(['100'])
  await p.keyboard.press('2')
  await expect(value).toHaveText('100')
  await expect(button(p, 'Показать ряд')).toHaveCount(1)
})

test('map chart follows playback independently of the inspector and folds away', async ({ page: p }) => {
  const chart = p.locator('section.map-chart')
  await p.keyboard.press('2')
  await p.locator('.metrics input').fill('Военная выработка')
  await p
    .locator('.metric-key')
    .filter({ hasText: /^Военная выработка$/ })
    .click()
  await button(p, 'Показать карту рядом с графиком').click()
  await expect(p.locator('.world')).toBeVisible()
  await expect(chart).toHaveCount(0)
  const values = await p.locator('.plot-row b.num').allTextContents()
  await p.keyboard.press('1')
  await expect(chart.locator('.map-chart-values .num')).toHaveText(values)
  await p.keyboard.press('Slash')
  await p.locator('.d-filter input').fill('ENG')
  await p.keyboard.press('Enter')
  await expect(p).toHaveURL(/sel=c-ENG/)
  await expect(chart.locator('.map-chart-values .num')).toHaveText(values)
  const cursor = chart.locator('line[stroke="#c4d9f0"]')
  const start = await cursor.getAttribute('x1')
  const path = chart.locator('path[stroke]').first()
  const initial = await path.getAttribute('d')
  await p.keyboard.press('Space')
  await expect(path).not.toHaveAttribute('d', initial!)
  await p.keyboard.press('Space')
  await expect(cursor).toHaveAttribute('x1', start!)
  await button(p, 'Свернуть график на карте').click()
  await expect(chart).toHaveCount(0)
  await p.keyboard.press('f')
  await expect(p.locator('.map-chart')).toHaveCount(0)
  await p.keyboard.press('f')
  await button(p, 'Показать график на карте').click()
  await expect(chart).toContainText('Военная выработка')
  await button(p, 'Развернуть · Личный состав дивизий').click()
  await p.keyboard.press('1')
  await expect(chart).toContainText((await countries(p)).ENG)
  await expect(chart.locator('.map-chart-values .num')).toHaveCount(1)
})

test('charts remember separate scales and a custom period after reload', async ({ page: p }) => {
  const left = p.locator('section.map-chart'),
    right = p.locator('.b-chart')
  const mapScale = left.locator('.scale-summary'),
    detailScale = right.locator('.scale-summary')
  await expect(mapScale).toHaveText('180 дн.')
  await expect(detailScale).toHaveText('180 дн.')
  await mapScale.click()
  await button(p, 'Абсолютный').click()
  await left.locator('.dash-caption .ctrl').first().click()
  await expect(left.locator('.graph')).toContainText('1936')
  await expect(left.locator('.graph text').first()).toHaveText('0')
  await detailScale.click()
  const days = p.getByLabel('Дней на графике')
  await days.fill('0')
  await days.press('Enter')
  await expect(days).toBeVisible()
  await days.fill('43')
  await days.press('Enter')
  await expect(detailScale).toHaveText('43 дн.')
  await expect(mapScale).toHaveText('С начала')
  await p.reload()
  await frame(p, 841)
  await expect(detailScale).toHaveText('43 дн.')
  await expect(mapScale).toHaveText('С начала')
  await detailScale.click()
  await p.keyboard.press('Escape')
  await expect(detailScale).toBeVisible()
  await expect(days).toHaveCount(0)
  await button(p, 'Развернуть · Люди').click()
  await expect(p.locator('.plot-caption .scale-summary')).toHaveText('43 дн.')
  await button(p, 'Абсолютный').click()
  await expect(p.locator('.plot-box .graph')).toContainText('1936')
  await button(p, 'Относительный').click()
  await expect(p.locator('.plot-caption .scale-summary')).toHaveText('43 дн.')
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
  // Restored imports carry a revision to invalidate the old save in the browser cache.
  await expect(p.locator('.download').first()).toHaveAttribute(
    'href',
    /^\/api\/1936-1941\/save\/842(?:\?rev=[a-f0-9]{16})?$/,
  )
})

test('change cutoff and preserve air strength, settings URL and movable map', async ({ page: p }) => {
  await expect(button(p, 'Хроника')).toHaveAttribute('aria-pressed', 'true')
  await button(p, 'Неон').click()
  await expect(p).toHaveURL(/theme=neon/)
  await expect(p.locator('.b-ratios .b-hist span')).toHaveText([
    'Орудия',
    'Танки',
    'Самолёты',
    'Снабжение',
    '↓ Потери людей · 7 дн.',
    '↓ Потери техники · IC · 7 дн.',
    '↓ Потери самолётов · 7 дн.',
  ])
  const air = p.locator('.b-compare').filter({ hasText: 'Самолёты' }),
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
  await frame(p, 841)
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
  await expect(p.locator('.map-chart')).toContainText('Военная выработка за всё время')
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
  await expect(p.locator('.dash-report .graph')).toHaveCount(9)
  await p
    .locator('.r-list button')
    .filter({ hasText: (await countries(p)).GER })
    .first()
    .click()
  const tabs = p.locator('.r-tabs button')
  await expect(tabs).toHaveCount(9)
  await expect(p.locator('.dash-report .graph')).toHaveCount(9)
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
  await button(p, 'Неон').click()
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
  // The pin stays at the battle site, even when the caption moves or folds.
  await p.mouse.move(676, 459)
  await expect(p.locator('.map-hint .event-parties')).toContainText((await countries(p)).SOV)
  await expect(p.locator('.map-hint .event-parties .flag')).toHaveCount(1)
  await expect(p.locator('.map-hint .event-detail')).toContainText('9 див.')
  await p.mouse.click(676, 459)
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
  // A chart loaded after the map may still displace a label on its first layout.
  await expect(p.locator('section.map-chart')).toBeVisible()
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

test('legacy layer links include industry and the switch survives reload', async ({ page: p }) => {
  await p.goto('about:blank')
  await p.goto(`${base}/#id=1936-1941&frame=52&x=3014&y=591&z=1.565&layers=000010010011`)
  await frame(p, 52)
  const layers = button(p, 'Настроить слои')
  const industry = p.getByRole('checkbox', { name: 'Промышленность', exact: true })
  await layers.click()
  await expect(industry).toBeChecked()
  const withLabels = await annotations(p)
  await industry.uncheck()
  expect(await annotations(p)).not.toEqual(withLabels)
  await expect(p).toHaveURL(/layers=0000100100110/)
  await p.reload()
  await frame(p, 52)
  await layers.click()
  await expect(industry).not.toBeChecked()
  await industry.check()
  expect(await annotations(p)).toEqual(withLabels)
})

test('configure independent front labels in both styles and restore them from the URL', async ({
  page: p,
}) => {
  await button(p, 'Неон').click()
  const layers = button(p, 'Настроить слои'),
    check = (name: string) => p.getByRole('checkbox', { name, exact: true })
  await layers.click()
  for (const name of [
    'Дивизии',
    'Авиация',
    'Флот',
    'Гарнизоны',
    'Названия стран',
    'Города и столицы',
    'Границы провинций',
    'Координатная сетка',
  ])
    await expect(check(name)).not.toBeChecked()
  for (const name of ['Силы сторон', 'Линии фронта', 'Котлы и морские бои', 'Рельеф и реки'])
    await expect(check(name)).toBeChecked()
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
  const names = await countries(p)
  for (const style of ['Неон', 'Хроника']) {
    await button(p, style).click()
    await p.mouse.move(map.x + map.width / 2, map.y + map.height / 2)
    const hint = p.locator('.map-hint')
    await expect(hint.locator('.event-parties .flag')).toHaveCount(2)
    await expect(hint.locator('.event-parties .actor')).toHaveText([names.GER, names.ENG])
    await expect(hint.locator('.event-detail')).toHaveText('26 : 10 кораблей · потери 2 : 0')
  }
})

test('customize the headline, ordered rows and graph independently and persist the front layout', async ({
  page: p,
}) => {
  const field = p.locator('.b-choose select')
  const settings = () => button(p, 'Настроить показатели фронта').click()
  await expect(field).toHaveValue('loss_charts')
  await expect(p.locator('.b-curve')).toHaveCount(3)
  await expect(p.locator('.b-curve .num span')).toHaveCount(6)
  await field.selectOption('front_losses')
  await expect(p.locator('.b-loss-sources button')).toHaveCount(2)
  await settings()
  await p.getByLabel('Главный показатель', { exact: true }).selectOption('tanks')
  await expect(p.getByLabel('Строка 2', { exact: true })).toHaveValue('soldiers')
  await p.getByLabel('Строка 2', { exact: true }).selectOption('planes_lost')
  await p.getByLabel('Добавить строку', { exact: true }).selectOption('soft_attack')
  await button(p, 'Выше · Противопехотная атака').click()
  await button(p, 'Убрать · Артиллерия').click()
  await p.getByLabel('График фронта', { exact: true }).selectOption('air_str_damage')
  await p.getByText('Готово', { exact: true }).click()
  await p.reload()
  await frame(p, 841)
  await expect(field).toHaveValue('air_str_damage')
  await expect(p.locator('.b-strength span')).toHaveText('Танки')
  await expect(p.locator('.b-ratios .b-hist span')).toHaveText([
    '↓ Потери в воздушных регионах · 7 дн.',
    'Самолёты',
    'Снабжение',
    '↓ Потери людей · 7 дн.',
    '↓ Потери техники · IC · 7 дн.',
    'Против пехоты',
    '↓ Потери самолётов · 7 дн.',
  ])
  await settings()
  await p.getByLabel('Строка 7', { exact: true }).selectOption('week_air_ic')
  await p.getByText('Готово', { exact: true }).click()
  await expect(p.locator('.b-compare').last()).toContainText('Потери авиации · IC')
  await field.selectOption('loss_air_ic')
  await expect(field).toHaveValue('loss_air_ic')
  await p.locator('.b-compare').filter({ hasText: 'Против пехоты' }).click()
  await expect(field).toHaveValue('soft_attack')
  await p.locator('.b-chart .scale-summary').click()
  await button(p, 'Абсолютный').click()
  await settings()
  await expect(p.getByLabel('График фронта', { exact: true })).toHaveValue('soft_attack')
  await p.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (text: string) => {
          document.body.dataset.plan = text
        },
      },
    })
  })
  await button(p, 'Скопировать настройки сравнения для видео').click()
  const plan = await p.locator('body').getAttribute('data-plan')
  expect(JSON.parse(plan!)).toMatchObject({ chart: 'soft_attack', chartScale: { mode: 'absolute' } })
  await button(p, 'Вернуть исходные показатели').click()
  await expect(field).toHaveValue('loss_charts')
  await expect(p.locator('.b-strength span')).toHaveText('Личный состав')
})

test('camp selection groups the opening and the current front without changing the recording', async ({
  page: p,
}) => {
  await button(p, 'Альянсы и лагеря').click()
  await button(p, 'Два лагеря').click()
  const anchor = p.getByLabel('Опорная страна')
  await anchor.selectOption('GER')
  const name = (await countries(p)).GER
  await expect(p.locator('.camp-roster h3').first()).toContainText(`${name} и союзники`)
  await expect(p.locator('.camp-roster h3').last()).toContainText(`Противники · ${name}`)
  // Avoid editing library preferences in a shared installation.
  await p.route('**/api/camps', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: '1936-1941', anchor: 'GER' })
    await route.fulfill({ json: { anchor: 'GER' } })
  })
  await button(p, 'Применить').click()
  await expect(p).toHaveURL(/camps=GER/)
  await frame(p, 841)
  await expect(p.locator('.b-total')).toHaveText(['3 650 336', '2 236 681'])
  await expect(p.locator('section.map-chart')).toContainText(`${name} и союзники`)
  await expect(p.locator('section.map-chart')).toContainText(`Противники · ${name}`)
  await expect(button(p, 'Хроника')).toHaveAttribute('aria-pressed', 'true')
  await button(p, 'Альянсы и лагеря').click()
  await expect(button(p, 'Два лагеря')).toHaveAttribute('aria-pressed', 'true')
  await button(p, 'Игровые альянсы').click()
  await expect(button(p, 'Применить')).toBeEnabled()
})

test('the nine alliance charts resize, remember a single loss chart and reset separately from the country dossier', async ({
  page: p,
}) => {
  const wall = p.locator('section.chart-wall'),
    cells = wall.locator('.dash-cell')
  const expected = [
    'est_mil_ic',
    'soldiers',
    'owned_ground_ic',
    'owned_aircraft',
    'owned_naval_ic',
    'observed_casualties',
    'loss_ground_ic',
    'loss_aircraft',
    'loss_naval_ic',
  ]
  await expect(cells).toHaveCount(9)
  expect(await cells.evaluateAll((list) => list.map((el) => el.getAttribute('data-field')))).toEqual(expected)
  await expect(wall.locator('[data-field="owned_aircraft"] .dash-values b').first()).toHaveAttribute(
    'title',
    /шт\.$/,
  )
  await expect(wall.locator('[data-field="loss_aircraft"] .dash-values b').first()).toHaveAttribute(
    'title',
    /шт\.$/,
  )
  for (const field of ['owned_naval_ic', 'loss_naval_ic']) {
    await expect(wall.locator(`[data-field="${field}"] .dash-values b`).first()).toHaveAttribute(
      'title',
      /IC$/,
    )
  }
  const start = await wall.boundingBox()
  const corner = (await wall.locator('.resize-corner').boundingBox())!
  const x = corner.x + 7,
    y = corner.y + 7
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + 170, y - 75, { steps: 6 })
  await p.mouse.up()
  const big = (await wall.boundingBox())!
  expect(big.width).toBeGreaterThan(start!.width + 140)
  expect(big.height).toBeGreaterThan(start!.height + 60)
  expect(big.x).toBeCloseTo(start!.x, 0)
  await wall.getByLabel('Выбрать графики').click()
  await wall.getByRole('button', { name: 'Потери', exact: true }).click()
  await expect(cells).toHaveCount(4)
  await cells.first().locator('.dash-caption .ctrl').click()
  await expect(cells).toHaveCount(1)
  await expect(cells).toHaveAttribute('data-field', 'observed_casualties')
  expect((await cells.boundingBox())!.width).toBeGreaterThan(big.width - 40)
  await p.reload()
  await frame(p, 841)
  await expect(cells).toHaveCount(1)
  expect((await wall.boundingBox())!.width).toBeCloseTo(big.width, 0)
  await wall.locator('.resize-corner').dblclick()
  await wall.getByLabel('Вернуть основные графики').click()
  await expect(cells).toHaveCount(9)
  expect((await wall.boundingBox())!.width).toBeCloseTo(start!.width, 0)
  await p.keyboard.press('Slash')
  await p.locator('.d-filter input').fill('ENG')
  await p.keyboard.press('Enter')
  await expect(p.locator('.dash-board .dash-cell')).toHaveCount(9)
  await p.locator('.b-reports button').first().click()
  await expect(p.locator('.dash-report .dash-cell')).toHaveCount(9)
  await p.setViewportSize({ width: 1230, height: 746 })
  const matrix = p.locator('.dash-report .dash-matrix')
  await expect.poll(() => matrix.evaluate((n) => n.scrollHeight - n.clientHeight)).toBeLessThanOrEqual(1)
  await expect(p.locator('.dash-report .dash-cell').last()).toBeInViewport({ ratio: 0.98 })
  await p.locator('.dash-report [data-field="owned_aircraft"] .dash-caption button').first().click()
  await expect(p.locator('.plot-name')).toContainText('Самолёты · всего')
  await p.keyboard.press('1')
  await expect(p.locator('.chart-single .graph')).toHaveCount(1)
  await button(p, 'Показать обзор графиков').click()
  await expect(cells).toHaveCount(9)
})

test('settings and library share language without changing the frame, totals or import draft', async ({
  page: p,
}) => {
  test.slow() // Three reloads of the reference archive.
  await button(p, 'Настройки плеера').click()
  await p.getByLabel('Язык', { exact: true }).selectOption('en')
  await frame(p, 841, 'Timeline')
  await expect(p.getByLabel('Language', { exact: true })).toHaveValue('en')
  await expect(p.locator('html')).toHaveAttribute('lang', 'en')
  await p.keyboard.press('Escape')
  await expect(p.locator('.b-heading')).toContainText('Eastern Front')
  await expect(p.locator('.b-total')).toHaveText(['3,650,336', '2,236,681'])
  await expect(p.getByRole('slider', { name: 'Timeline' })).toHaveAttribute('aria-valuenow', '841')
  await p.reload()
  await button(p, 'Library and import').click()
  await button(p, 'Import campaign').click()
  await p.getByLabel('Campaign name', { exact: true }).fill('Test · Партия')
  await p.getByLabel('Language', { exact: true }).selectOption('ru')
  await frame(p, 841)
  await expect(p.getByLabel('Название партии', { exact: true })).toHaveValue('Test · Партия')
})

test('library requires confirmation before archiving without the original profile', async ({ page: p }) => {
  // Never send a destructive request to a reference library.
  const commands: unknown[] = []
  await p.route('**/api/archive', async (route) => {
    commands.push(route.request().postDataJSON())
    await route.fulfill({ json: { id: '1936-1937' }, status: 202 })
  })
  await p.route('**/api/storage', (route) =>
    route.fulfill({ json: { bytes: 2 ** 30, sourceBytes: 2 ** 22, canCompress: true, matches: false } }),
  )
  await p.locator('.current').click()
  await button(p, 'Архивировать · Испания и Китай').click()
  await expect(p.locator('.lib-storage')).toContainText('1 ГиБ')
  await expect(button(p, 'Архивировать')).toBeDisabled()
  await expect(p.getByLabel(/Пересжать оригинал/)).not.toBeChecked()
  await button(p, 'Отмена').click()
  expect(commands).toEqual([])
  await button(p, 'Архивировать · Испания и Китай').click()
  await p.getByLabel(/Архивировать без копии профиля/).check()
  await button(p, 'Архивировать').click()
  await expect(p.locator('.lib-list')).toBeVisible()
  expect(commands).toEqual([{ id: '1936-1937', compress: false, withoutProfile: true }])
})
