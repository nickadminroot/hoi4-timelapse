import { expect, test } from '@playwright/test'
import { gallery } from '../movie/gallery.mjs'

test.skip(!process.env.CHROMIUM && !process.env.REPLAY_URL, 'Requires local Chromium')
test.use({ launchOptions: { executablePath: process.env.CHROMIUM } })

const index = {
  language: 'ru',
  files: ['Лагерь', 'Калинин · Тула', 'Дивизии · Турция'].map((title, i) => ({
    chapter: i + 2,
    camps: i === 0 ? ['Союз <Севера> "A"'] : undefined,
    chapterTitle: ['Обзор', 'Фронты', 'Конструкторы'][i],
    file: `00${i + 2}-page.png`,
    title,
    width: 4800,
    height: 2400,
  })),
}

test('local PNG index opens one sheet, filters, zooms and wraps without external data', async ({ page }) => {
  const label = '<img src=bad> · Европа'
  await page.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: gallery(label, index),
    }),
  )
  await page.goto('http://localhost/')
  await expect(page.locator('h1')).toHaveText(label)
  await expect(page.locator('img')).toHaveCount(1)
  await expect(page.locator('strong')).toHaveText('Лагерь')
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('strong')).toHaveText('Дивизии · Турция')
  await page.locator('input').fill('союз <севера> "a"')
  await expect(page.locator('nav a:visible')).toHaveCount(1)
  await expect(page.locator('strong')).toHaveText('Лагерь')
  await page.locator('input').fill('ТУЛА')
  await expect(page.locator('nav a:visible')).toHaveCount(1)
  await expect(page.locator('img')).toHaveAttribute('src', /003-page\.png$/)
  await page.locator('img').dispatchEvent('click')
  await expect(page.locator('img')).toHaveClass('zoom')
  await page.locator('input').fill('')
  await page.locator('button').last().click()
  await expect(page.locator('img')).not.toHaveClass('zoom')
  await expect(page.locator('section a')).toHaveAttribute('href', /004-page\.png$/)
  expect(() => gallery('invalid', { ...index, files: [{ file: '../outside.png' }] })).toThrow()
})
