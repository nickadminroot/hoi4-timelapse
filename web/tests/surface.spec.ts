import { test, expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'

// Opt-in with the existing browser tests. No campaign, game or server needed.
test.skip(!process.env.CHROMIUM && !process.env.REPLAY_URL, 'Requires local Chromium with WebGL2')
test.use({ launchOptions: { executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader'] } })
async function loadRenderer(page: Page, source = 'src/renderer.ts') {
  const { build } = await import('vite')
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      lib: { entry: resolve(source), formats: ['iife'], name: 'surface' },
    },
  })
  const code = (Array.isArray(bundle) ? bundle[0] : bundle).output.find((o) => o.type === 'chunk')!.code
  await page.addScriptTag({ content: code })
}

test('a rapid advance at 22× is a single filled contour and survives a backwards seek', async ({ page }) => {
  test.setTimeout(60000)
  await loadRenderer(page)
  const check = await page.evaluate(() => {
    const w = 64,
      h = 20,
      width = 660,
      height = 112
    const ids = Uint16Array.from({ length: w * h }, (_, i) => 1 + Math.floor((i % w) / 8))
    const prov = Array.from({ length: 9 }, (_, id) => [id, id * 8 - 4, 10, 1, 0, 1, 0, 0, 'plains'])
    const snaps = [1, 1, 2, 3, 5, 6, 7, 7].map((front, i) => ({
      i,
      stamp: { run: 1 },
      data: { nations: {}, wars: [['A', 'B']] },
      owner: new Uint32Array(9),
      controller: Uint32Array.from(prov, (_, id) => (id <= front ? 1 : 2)),
    }))
    const repo = {
      raster: { w, h, ids },
      prov,
      atlas: { provinces: prov },
      codes: ['', 'A', 'B'],
      index: { A: 1, B: 2 },
      clock: snaps.map((s) => s.i),
      meta: { frames: snaps.map((s) => s.stamp) },
      at: (i: number) => ({ left: snaps[i] }),
    }
    const canvas = document.createElement('canvas')
    const ground = new (window as any).surface.Ground(canvas, repo)
    const gl = ground.gl as WebGL2RenderingContext
    const options = {
      theme: 'paper',
      lens: 'political',
      paperColors: { A: 0xbe2211, B: 0x1122be },
      contacts: true,
      relief: false,
      grid: false,
      borders: false,
    }
    const pixels = new Uint8Array(width * height * 4)
    const wash: number[] = []
    function paint(i: number, t: number) {
      const moment = { left: snaps[i], right: snaps[i + 1], clock: i + t, t }
      ground.paint(moment, { x: 32, y: 10, scale: 22 }, width, height, options, { kind: 'summary' }, -1, 1)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      const crossings = []
      let light = 0
      const gaps = []
      for (let y = 0; y < height; y++) {
        let lastRed = -1,
          firstBlue = width,
          ink = -1
        for (let x = 0; x < width; x++) {
          const j = (y * width + x) * 4,
            r = pixels[j],
            g = pixels[j + 1],
            b = pixels[j + 2]
          if (r > b + 65) lastRed = x
          if (b > r + 65) firstBlue = Math.min(x, firstBlue)
          // Green is low on both sides, intermediate in the white wash
          // ahead of the advance and highest in the narrow contour itself.
          if (g > 190) ink = x
          if (g > 82 && b > r + 65) light++
        }
        gaps.push(firstBlue - lastRed)
        if (firstBlue <= lastRed || ink < lastRed - 1 || ink > firstBlue + 1)
          throw Error(
            `Broken contour on row ${y}, step ${i}+${t}, red ${lastRed}, blue ${firstBlue}, stroke ${ink}`,
          )
        crossings.push(ink)
      }
      // A narrow wedge has a sloping flank. A horizontal cut through it
      // is longer than a cut normal to the curve by sqrt(1 + (dx/dy)^2).
      for (let y = 2; y < height - 2; y++) {
        const slope = (crossings[y + 2] - crossings[y - 2]) / 4
        if (gaps[y] / Math.hypot(1, slope) > 6) throw Error(`Gap on row ${y} at ${i}+${t}`)
      }
      wash.push(light)
      return crossings
    }
    const x = [0, 0.1, 0.27, 0.5, 0.71, 0.91, 1].map((t) => paint(3, t))
    const match = JSON.stringify(x.at(-1)) === JSON.stringify(paint(4, 0))
    const repeat = JSON.stringify(x[2]) === JSON.stringify(paint(3, 0.27))
    ground.dispose()
    return {
      wash,
      match,
      repeat,
      spear: x.map((y) => Math.max(...y) - Math.min(...y)),
      progress: x.map((y) => y[22]),
      err: gl.getError(),
    }
  })
  expect(check.match && check.repeat).toBeTruthy()
  expect(check.err).toBe(0)
  expect(check.wash[3]).toBeGreaterThan(3000)
  expect(check.wash[3]).toBeGreaterThan(check.wash[6])
  expect(check.spear[3]).toBeGreaterThan(2 * check.spear[0])
  expect(check.spear[6]).toBeLessThan(check.spear[3] / 2)
  for (let i = 1; i < check.progress.length; i++)
    expect(check.progress[i]).toBeGreaterThan(check.progress[i - 1])
})

test('a repelled attack moves the ink with the fill and comes back without changing province picking', async ({
  page,
}) => {
  test.setTimeout(60000)
  await loadRenderer(page)
  const result = await page.evaluate(() => {
    const w = 80,
      h = 42,
      scale = 12,
      width = 22 * scale,
      height = 30 * scale
    const ids = Uint16Array.from({ length: w * h }, (_, i) => (i % w < 40 ? 1 : i % w < 52 ? 2 : 3))
    const prov = [0, 21, 46, 64].map((x, id) => [id, x, 20, 1, 0, 1, 0, 0, 'plains'])
    const snaps = [0, 1, 2].map((i) => ({
      i,
      stamp: { run: 1 },
      data: { nations: {}, wars: [['A', 'B']], fronts: [{ edges: [[1, 1, 2]] }] },
      controller: Uint32Array.of(0, 1, 2, 2),
      owner: Uint32Array.of(0, 1, 2, 2),
    }))
    const repo = {
      raster: { w, h, ids },
      prov,
      atlas: { provinces: prov, borders: { 1: [40, 0, 40, h] } },
      codes: ['', 'A', 'B'],
      index: { A: 1, B: 2 },
      clock: [0, 24, 48],
      meta: { frames: snaps.map((s) => s.stamp) },
      clashesAt: (i: number) => (i === 1 ? [[2, 12]] : []),
      at: (time: number) => ({ left: snaps[time / 24] }),
    }
    const { Ground, hit } = (window as any).surface
    const ground = new Ground(document.createElement('canvas'), repo),
      gl = ground.gl as WebGL2RenderingContext
    const cam = { x: 40, y: 21, scale }
    const pixels = new Uint8Array(width * height * 4)
    const draw = (time: number, lens = 'political') => {
      const i = Math.floor(time / 24)
      const m = { left: snaps[i], right: snaps[i + 1], clock: time, t: time / 24 - i }
      const o = {
        theme: 'paper',
        lens,
        contacts: true,
        borders: false,
        grid: false,
        relief: false,
        paperColors: { A: 0xbe2211, B: 0x1122be },
      }
      ground.paint(m, cam, width, height, o, { kind: 'summary' }, -1, 1)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      const line = []
      for (let y = 0; y < height; y++) {
        let stroke = -1,
          red = -1,
          blue = width
        for (let x = 0; x < width; x++) {
          const j = 4 * (y * width + x),
            r = pixels[j],
            g = pixels[j + 1],
            b = pixels[j + 2]
          // The green channel alone also picks up the plains terrain (#aabf7c).
          if (g > 190 && b > 155) stroke = x
          if (r > b + 65) red = x
          if (b > r + 65) blue = Math.min(blue, x)
        }
        if (lens === 'political' && (stroke < 0 || red >= blue || stroke < red - 1 || stroke > blue + 1))
          throw Error(`Detached ink at hour ${time}, row ${y}`)
        line.push(stroke)
      }
      return line
    }
    const base = draw(0),
      half = draw(6),
      peak = draw(12),
      back = draw(18),
      end = draw(24),
      quiet = draw(45)
    const rewind = draw(12),
      geography = draw(12, 'terrain')
    const x = width / 2 + scale,
      y = height - peak.indexOf(Math.max(...peak)) - 1
    const picked = hit(ground, cam, width, height, x, y)
    ground.dispose()
    return { base, half, peak, back, end, quiet, rewind, geography, picked, scale, err: gl.getError() }
  })
  const { base, half, peak, back, end, quiet, rewind, geography, scale } = result
  const distance = (line: number[]) => Math.max(...line) - base[0]
  expect(distance(half)).toBeGreaterThan(0)
  expect(distance(peak)).toBeGreaterThan(2 * scale)
  expect(distance(peak)).toBeLessThan(6 * scale)
  expect(distance(peak)).toBeGreaterThan(distance(half))
  expect(peak[0]).toBe(base[0])
  expect(half).toEqual(back)
  expect(end).toEqual(base)
  expect(quiet).toEqual(base)
  expect(rewind).toEqual(peak)
  expect(geography).toEqual(base)
  expect(result.picked).toBe(2)
  expect(result.err).toBe(0)
})

test('studio packs limited-range BT.709 with top-down luma and interleaved Cb/Cr', async ({ page }) => {
  await loadRenderer(page, 'movie/nv12.ts')
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 4
    const c = canvas.getContext('2d')!
    for (const [i, color] of ['#f00', '#0f0', '#00f', '#fff'].entries()) {
      c.fillStyle = color
      c.fillRect((i % 2) * 2, i < 2 ? 0 : 2, 2, 2)
    }
    const { nv12Reader } = (window as any).surface as typeof import('../movie/nv12')
    const read = nv12Reader(4, 4)
    const first = read(canvas)
    c.fillStyle = '#000'
    c.fillRect(0, 0, 4, 4)
    const second = read(canvas)
    return Promise.all([first, second].map(async (b) => [...new Uint8Array(await b.arrayBuffer())]))
  })
  const redGreen = [63, 63, 173, 173],
    blueWhite = [32, 32, 235, 235]
  expect(bytes[0]).toEqual([
    ...redGreen,
    ...redGreen,
    ...blueWhite,
    ...blueWhite,
    102,
    240,
    42,
    26,
    240,
    118,
    128,
    128,
  ])
  expect(bytes[1]).toEqual([...Array(16).fill(16), ...Array(8).fill(128)])
})

test('4K movie keeps neighbouring events still while industry figures change', async ({ page }) => {
  await loadRenderer(page, 'movie/studio.ts')
  const frames = await page.evaluate(async () => {
    // Two pins on a single dark land mass. A distant capital changes its
    // label each frame, without any change to the camera or the events.
    const raster = new Uint32Array(4 + 192 * 108).fill(1)
    raster.set([192, 108, 4, 0])
    const flag = document.createElement('canvas').getContext('2d')!
    flag.fillStyle = '#00ff00'
    flag.fillRect(0, 0, flag.canvas.width, flag.canvas.height)
    const resources: Record<string, unknown> = {
      meta: {
        tags: ['AAA'],
        frames: [0, 24].map((hours, i) => ({ frame: i + 1, run: 1, hours, date: `1940-01-0${i + 1} 00:00` })),
      },
      atlas: {
        colors: { AAA: 0x263649 },
        provinces: [146, 95, 97].map((x, i) => [i + 1, x, 54, 1, 0, 1, 0, 0, 'plains']),
      },
      labels: { cities: { 1: 'Capital' }, countries: { AAA: 'A' } },
      flags: { flags: { AAA: flag.canvas.toDataURL() } },
      series: {
        fields: ['capacity_civ', 'capacity_mil', 'capacity_dock'],
        values: {
          AAA: [
            [120, 40, 27],
            [180, 40, 27],
          ],
        },
        fronts: {},
        postings: [],
      },
    }
    window.fetch = async (url) => {
      const path = String(url).split('?')[0].slice('/api/test/'.length)
      if (path === 'raster') return new Response(raster)
      if (path.startsWith('frame/'))
        return Response.json({
          frame: Number(path.slice(6)),
          nations: { AAA: ['', 1, 0, 1] },
          wars: [],
          fronts: [],
          stacks: [],
          areas: [[1, 'AAA', 'AAA']],
          changes: [],
        })
      return path in resources ? Response.json(resources[path]) : new Response(null, { status: 404 })
    }
    const studio = (window as any).surface
    const events = ['West', 'East'].map((text, i) => ({
      key: `cue-${i}`,
      offset: [i ? 60 : -170, 50],
      marker: { frame: 1, province: i + 2, tag: 'AAA', icon: 'division', text },
    }))
    await studio.open(
      { id: 'test', count: 2, featured: 1, events: 0, scale: 1 },
      {
        resolution: '2160p',
        scene: {
          legend: { AAA: 'A' },
          industry: true,
          view: [96, 54, 10],
          events,
          from: 1,
          to: 2,
          seconds: 6,
        },
      },
    )
    // Software canvases don't reproduce the GPU jitter. Verify the paint
    // order too, so drawing the shadowed counts last still fails there.
    const proto = CanvasRenderingContext2D.prototype,
      fill = proto.fillText
    let ctx: CanvasRenderingContext2D
    const order: string[] = []
    proto.fillText = function (text, x, y, ...rest) {
      if (x > 500) {
        ctx = this
        order.push(text)
      }
      return fill.call(this, text, x, y, ...rest)
    }
    async function frame(second: number) {
      order.length = 0
      await studio.preview(second / 6)
      // Check actual pixels, not the arguments passed to drawImage or fillText.
      const bounds = [1400, 2000].map((x) => {
        const { data } = ctx.getImageData(x, 1170, 520, 110)
        const flags: number[] = [],
          letters: number[] = []
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 1] > 220 && data[i] < 50) flags.push((i / 4) % 520)
          if (data[i] > 220) letters.push((i / 4) % 520)
        }
        return [Math.min(...flags), Math.max(...letters)]
      })
      return { order: [...order], bounds }
    }
    return [await frame(1), await frame(2), await frame(5), await frame(1)]
  })
  const [first, second, expired, rewind] = frames
  expect(first.order).toEqual(['130', '40', '27', 'West', 'East'])
  expect(second.order).toEqual(['140', '40', '27', 'West', 'East'])
  for (const [flag, end] of first.bounds) expect(end - flag).toBeGreaterThan(100)
  expect(second.bounds).toEqual(first.bounds)
  expect(expired.order).toEqual(['170', '40', '27'])
  expect(rewind).toEqual(first)
})
