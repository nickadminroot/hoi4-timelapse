import { test, expect } from '@playwright/test'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
