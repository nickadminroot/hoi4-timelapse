import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'

// Opt-in with the existing browser tests. No campaign, game or server needed.
test.skip(!process.env.CHROMIUM && !process.env.REPLAY_URL, 'Requires local Chromium with WebGL2')
test.use({ launchOptions: { executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader'] } })
test('a rapid advance at 22× is a single filled contour and survives a backwards seek', async ({ page }) => {
  test.setTimeout(60000)
  const { build } = await import('vite')
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      lib: { entry: resolve('src/renderer.ts'), formats: ['iife'], name: 'surface' },
    },
  })
  const code = (Array.isArray(bundle) ? bundle[0] : bundle).output.find((o) => o.type === 'chunk')!.code
  await page.addScriptTag({ content: code })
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
