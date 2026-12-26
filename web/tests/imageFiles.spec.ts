import { test, expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { imageFiles } from '../movie/imageFiles.mjs'

const meta = { campaign: 'test', language: 'ru', quick: true, camps: 'AAA', from: 1, to: 6 }
let out: string

test.beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'sheet-order-'))
})
test.afterEach(async () => {
  await rm(out, { recursive: true, force: true })
})
async function build(chapters: number[] | null, sheets: [number, string, string][]) {
  const stage = await mkdtemp(join(out, '.stage-'))
  const report = await imageFiles(out, meta, chapters)
  for (const [chapter, key, title] of sheets) {
    const file = report.add(chapter, 'Title', { key, title, width: 10, height: 10 })
    await writeFile(join(stage, file), title)
  }
  expect(await report.publish(stage, 'Replay')).toBe(sheets.length)
  const files = JSON.parse(await readFile(join(out, 'images.json'), 'utf8')).files
  const html = await readFile(join(out, 'index.html'), 'utf8')
  const names: string[] = files.map((f: { file: string }) => f.file)
  expect((await readdir(out)).filter((f) => f.endsWith('.png')).sort()).toEqual(names)
  for (const f of files) {
    expect(await readFile(join(out, f.file), 'utf8')).toBe(f.title)
    expect(html).toContain(`href="${f.file}"`)
  }
  return names
}

test('page ordinals survive a growing, shrinking or empty chapter and repeated keys', async () => {
  const sheets: [number, string, string][] = [
    [2, 'overview', '1'],
    [4, 'front-4', '2'],
    [4, 'front-3', '3'],
    [6, 'air', '4'],
    [7, 'air', '5'],
  ]
  expect(await build(null, sheets)).toEqual([
    '001-overview.png',
    '002-front-4.png',
    '003-front-3.png',
    '004-air.png',
    '005-air.png',
  ])
  expect(await build([3], [[3, 'navy', '6']])).toEqual([
    '001-overview.png',
    '002-navy.png',
    '003-front-4.png',
    '004-front-3.png',
    '005-air.png',
    '006-air.png',
  ])
  expect(await build([4], [[4, 'front-5', '7']])).toEqual([
    '001-overview.png',
    '002-navy.png',
    '003-front-5.png',
    '004-air.png',
    '005-air.png',
  ])
  expect(await build([2, 3], [])).toEqual(['001-front-5.png', '002-air.png', '003-air.png'])
  expect(await build(null, [[8, 'later', '8']])).toEqual(['001-later.png'])
})

test('an isolated chapter starts at 001 and keeps its source chapter for a later rebuild', async () => {
  expect(
    await build(
      [11],
      [
        [11, 'divisions', 'D'],
        [11, 'tanks', 'T'],
      ],
    ),
  ).toEqual(['001-divisions.png', '002-tanks.png'])
  expect(await build([9], [[9, 'ships', 'S']])).toEqual([
    '001-ships.png',
    '002-divisions.png',
    '003-tanks.png',
  ])
})

test('an older chapter-numbered report migrates in manifest order when only a later chapter is rebuilt', async () => {
  const files = ['front-87', 'front-3', 'designs-air'].map((key, i) => ({
    key,
    chapter: i < 2 ? 10 : 11,
    chapterTitle: 'Title',
    title: key,
    file: `0${i < 2 ? 10 : 11}-${key}.png`,
  }))
  for (const row of files) await writeFile(join(out, row.file), row.title)
  await writeFile(join(out, 'images.json'), JSON.stringify({ ...meta, files }))
  await writeFile(join(out, 'notes.txt'), 'local notes')
  expect(await build([11], [[11, 'designs-air', 'new aircraft']])).toEqual([
    '001-front-87.png',
    '002-front-3.png',
    '003-designs-air.png',
  ])
  expect(await readFile(join(out, 'notes.txt'), 'utf8')).toBe('local notes')
})

const limit = 20_000_000

test('a PNG at the byte limit is untouched and one byte over is compressed losslessly', async () => {
  const stage = await mkdtemp(join(out, '.stage-'))
  const report = await imageFiles(out, { ...meta, quick: false }, null)
  const sheet = { title: 'Map', key: 'map', width: 120, height: 180 }
  const exact = report.add(2, 'Fronts', sheet)
  const over = report.add(2, 'Fronts', sheet)
  const raw = { width: sheet.width, height: sheet.height, channels: 4 as const }
  const pixels = randomBytes(raw.width * raw.height * raw.channels)
  const png = await sharp(pixels, { raw }).png().toBuffer()
  for (const file of [exact, over]) {
    // Pad after IEND to exercise the exact boundary with a small bitmap.
    await writeFile(join(stage, file), png)
    await truncate(join(stage, file), file === exact ? limit : limit + 1)
  }
  await report.publish(stage, 'Replay')
  expect((await stat(join(out, exact))).size).toBe(limit)
  expect((await stat(join(out, over))).size).toBeLessThanOrEqual(limit)
  expect((await sharp(join(out, over)).raw().toBuffer()).equals(pixels)).toBe(true)
})

test('a retained high-entropy PNG is scaled to the cap and its new size reaches the gallery', async () => {
  const sheet = { chapter: 2, key: 'map', file: '001-map.png', title: 'Map', width: 2150, height: 3200 }
  const path = join(out, sheet.file)
  const { width, height } = sheet
  const raw = { width, height, channels: 3 as const }
  await sharp(randomBytes(width * height * raw.channels), { raw })
    .png()
    .toFile(path)
  expect((await stat(path)).size).toBeGreaterThan(limit)
  await writeFile(join(out, 'images.json'), JSON.stringify({ ...meta, files: [sheet] }))
  const stage = await mkdtemp(join(out, '.stage-'))
  const report = await imageFiles(out, meta, [3])
  await report.publish(stage, 'Replay')
  expect((await stat(path)).size).toBeLessThanOrEqual(limit)
  const result = await sharp(path).metadata()
  expect(result.format).toBe('png')
  expect(result.width).toBeLessThan(width)
  expect(Math.abs(result.height - (result.width * height) / width)).toBeLessThan(1)
  const manifest = JSON.parse(await readFile(join(out, 'images.json'), 'utf8'))
  expect(manifest.files[0]).toMatchObject({ width: result.width, height: result.height })
  expect(await readFile(join(out, 'index.html'), 'utf8')).toContain(`${result.width} × ${result.height}`)
})
