// Offline recording. A temporary loopback server serves only published frame data
// and pipes ordered batches of JPEGs to one FFmpeg process at a time.
import { build } from 'vite'
import { chromium } from '@playwright/test'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const [repo, script, destination, mode = 'render', range = '1:', samples = '0.5'] = process.argv.slice(2)
if (!destination || !['render', 'preview', 'audit'].includes(mode))
  throw Error('node render.mjs REPLAY PLAN.json OUTPUT [preview|render|audit] [FROM:TO] [0.2,0.6,0.9]')
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const c = await json(resolve(repo, 'campaign.json')),
  plan = await json(script)
const preference = (name) =>
  json(resolve(repo, name)).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
c.camps = plan.camps ?? (await preference('camps.json')) ?? ''
if (c.camps) c.campColors = await preference('camp-colors.json')
const { fps = 24, shots } = plan
const [start, end] = range.includes(':') ? range.split(':').map(Number) : [Number(range), Number(range)]
const fractions = samples.split(',').map(Number)
if (
  !/^\d+(:[1-9]\d*|:)?$/.test(range) ||
  !Number.isInteger(fps) ||
  fps < 1 ||
  !shots.length ||
  !(start >= 1 && start <= shots.length) ||
  end > shots.length ||
  (end && end < start) ||
  fractions.some((x) => !(x >= 0 && x <= 1))
)
  throw Error('Invalid time range or fps')
const root = fileURLToPath(new URL('../', import.meta.url))
const bundle = await build({
  configFile: false,
  root,
  logLevel: 'error',
  build: {
    write: false,
    minify: false,
    lib: { entry: resolve(root, 'movie/studio.ts'), formats: ['iife'], name: 'studio' },
  },
})
const output = bundle.output ?? bundle[0].output
const code = output.find((x) => x.type === 'chunk').code,
  css = output.find((x) => x.fileName.endsWith('.css')).source
const token = randomUUID(),
  out = resolve(destination)
await mkdir(out, { recursive: true })
let sink, origin, problem
const server = createServer(async (req, res) => {
  try {
    const path = req.url.split('?')[0]
    if (req.headers.host !== new URL(origin).host) throw Error('Unknown host')
    if (path === `/${token}` && req.method === 'GET') return res.end('<!doctype html><body></body>')
    if (req.headers.referer !== `${origin}/${token}`) throw Error('Invalid source')
    const camps = path === `/api/${c.id}/camps` && c.camps
    const costs = path === `/api/${c.id}/replacement`
    if (camps || costs || path === `/api/${c.id}/clashes`) {
      const db = c.external_database ? resolve(c.external_database) : resolve(repo, 'campaign.sqlite')
      const { stdout } = await promisify(execFile)(
        process.env.PYTHON || 'python3',
        costs
          ? ['-B', '-m', 'replay.loss_cost', resolve(repo), db]
          : camps ? ['-B', '-m', 'replay.camps', db, c.camps] : ['-B', '-m', 'replay.clashes', db],
        { cwd: resolve(root, '..'), encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 },
      )
      if (costs) res.setHeader('Content-Encoding', 'gzip')
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(stdout)
    }
    const name = path.slice(`/api/${c.id}/`.length)
    if (
      path.startsWith(`/api/${c.id}/`) &&
      /^(meta|series|atlas|raster|labels|flags|frame\/[1-9]\d*)$/.test(name)
    ) {
      const bytes = await readFile(resolve(repo, name.replace('frame/', 'frames/') + '.gz'))
      res.writeHead(200, { 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' })
      return res.end(bytes)
    }
    if (path !== '/output' || req.method !== 'POST' || !sink || problem)
      throw problem || Error('Invalid capture')
    for await (const chunk of req) {
      if (!sink.write(chunk)) await once(sink, 'drain')
    }
    res.end('ok')
  } catch (e) {
    res.writeHead(400)
    res.end(String(e))
  }
})
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || undefined,
  args:
    process.env.CHRONOS_GPU === 'vulkan'
      ? ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan']
      : ['--enable-unsafe-swiftshader'],
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${server.address().port}`
  const page = await browser.newPage()
  page.on('console', (m) => console.log(m.text()))
  page.on('pageerror', (e) => console.error(e))
  await page.goto(`${origin}/${token}#id=${c.id}&frame=1`)
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: code })
  await page.evaluate(([c, plan]) => studio.open(c, plan), [c, plan])
  for (let i = start - 1; i < (end || shots.length); i++) {
    const shot = shots[i],
      num = String(i + 1).padStart(3, '0'),
      mark = Date.now(),
      count = Math.round(shot.seconds * fps)
    if (mode === 'audit') {
      const events = await page.evaluate(([i, count]) => studio.audit(i, count), [i, count])
      await writeFile(resolve(out, `${num}.json`), JSON.stringify({ fps, events }, null, 2) + '\n')
      for (const event of events)
        if (event.frames < fps * 2)
          console.warn(`${num} ${event.key} visible for only ${event.frames} frames`)
    } else if (mode === 'preview') {
      for (const f of fractions) {
        const image = await page.evaluate(([i, f]) => studio.preview(i, f), [i, f])
        await writeFile(resolve(out, `${num}-${f}.jpg`), Buffer.from(image.split(',')[1], 'base64'))
      }
    } else {
      const temp = resolve(out, `${num}.part.mp4`)
      const enc = spawn(
        'ffmpeg',
        [
          '-y',
          '-v',
          'error',
          '-threads',
          '3',
          '-f',
          'image2pipe',
          '-framerate',
          String(fps),
          '-c:v',
          'mjpeg',
          '-i',
          'pipe:0',
          '-vf',
          'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
          '-colorspace',
          'bt709',
          '-color_primaries',
          'bt709',
          '-color_trc',
          'bt709',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-threads',
          '7',
          '-crf',
          '16',
          temp,
        ],
        { stdio: ['pipe', 'ignore', 'inherit'] },
      )
      sink = enc.stdin
      sink.on('error', (e) => (problem = e))
      const closed = once(enc, 'close').catch((e) => {
        problem = e
        return [null]
      })
      try {
        await page.evaluate(([i, count, fps]) => studio.record(i, count, fps), [i, count, fps])
      } finally {
        sink.end()
      }
      if ((await closed)[0] !== 0 || problem) throw problem || Error('FFmpeg failed')
      sink = null
      await rename(temp, resolve(out, `${num}.mp4`))
    }
    console.log(
      num,
      shot.title,
      `${((Date.now() - mark) / 1000).toFixed(1)} s`,
      mode === 'render' ? `${Math.round((count * 1000) / (Date.now() - mark))} fps` : '',
    )
  }
} finally {
  sink?.destroy()
  await browser.close()
  server.close()
}
