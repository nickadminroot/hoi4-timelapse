// Offline recording. A temporary loopback server serves only published frame data
// and pipes frames in order to one FFmpeg process at a time.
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

const [repo, script, destination, mode = 'render', samples = '0.5', legacySamples] = process.argv.slice(2)
if (!destination || !['render', 'preview', 'audit', 'finale', 'proof'].includes(mode))
  throw Error('node render.mjs REPLAY PLAN.json OUTPUT [preview|render|audit|finale|proof] [0.2,0.6,0.9]')
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const c = await json(resolve(repo, 'campaign.json')),
  plan = await json(script)
const preference = (name) =>
  json(resolve(repo, name)).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
c.camps = plan.camps ?? (await preference('camps.json')) ?? ''
if (c.camps) c.campColors = await preference('camp-colors.json')
if (plan.shots && (plan.scene || !Array.isArray(plan.shots) || plan.shots.length !== 1))
  throw Error('Expected one European scene')
const scene = (plan.scene ??= plan.shots?.[0])
if (!scene) throw Error('Missing scene')
const fps = (plan.fps ??= plan.shots ? 24 : 60)
const resolution = plan.resolution ?? '1080p'
if (!['1080p', '2160p'].includes(resolution)) throw Error('Expected 1080p or 2160p')
const uhd = resolution === '2160p'
const encoder = process.env.CHRONOS_ENCODER ?? 'libx264'
if (!['libx264', 'h264_nvenc'].includes(encoder)) throw Error('Expected libx264 or h264_nvenc')
const nvenc = encoder === 'h264_nvenc'
function videoOptions() {
  // Older FFmpeg versions take the transfer curve and primaries from the
  // decoded frame before opening NVENC. Tag the raw input as well as the MP4.
  const bt709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
  const limited = ['-color_range', 'tv']
  const input = uhd
    ? ['-f', 'rawvideo', '-pixel_format', 'nv12', '-video_size', '3840x2160', ...limited, ...bt709]
    : ['-threads', '3', '-f', 'image2pipe', '-c:v', 'mjpeg']
  const color = uhd
    ? limited
    : [
        '-vf',
        'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p,' +
          'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
      ]
  const codec = nvenc
    ? [
        '-preset',
        'p6',
        '-tune',
        'hq',
        '-coder',
        'cabac',
        '-rc-lookahead',
        '10',
        '-multipass',
        'fullres',
        '-spatial-aq',
        '1',
        '-aq-strength',
        '6',
      ]
    : ['-preset', 'veryfast', '-threads', '7']
  // Half-second GOP and SDR upload rates for standard and high frame rates.
  const bitrate = fps > 30 ? '60M' : '40M'
  const rate = uhd
    ? [
        '-profile:v',
        'high',
        '-bf',
        '2',
        '-g',
        String(Math.max(1, Math.round(fps / 2))),
        ...(nvenc ? ['-rc', 'cbr'] : []),
        '-b:v',
        bitrate,
        '-maxrate',
        bitrate,
        '-bufsize',
        bitrate,
      ]
    : nvenc
      ? ['-rc', 'vbr', '-cq', '16', '-b:v', '0']
      : ['-crf', '16']
  return [
    ...input,
    '-framerate',
    String(fps),
    '-i',
    'pipe:0',
    ...color,
    ...bt709,
    '-c:v',
    encoder,
    ...codec,
    ...rate,
    '-movflags',
    '+faststart',
  ]
}
scene.from ??= 1
scene.to ??= c.count
const onlyFinale = mode === 'finale' || mode === 'proof'
const parts = [scene, ...(mode === 'audit' ? [] : (plan.finale ?? []))]
if (onlyFinale && parts.length === 1) throw Error('Missing finale')
if (parts.length > 1 && (!c.camps || !plan.scene || plan.shots))
  throw Error('The finale requires a two-camp scene')
for (const part of parts.slice(1)) {
  if (!part.title || (part.side != null && !['F:A', 'F:B'].includes(part.side)))
    throw Error('Invalid finale chapter')
}
const fractions = (legacySamples ?? (plan.shots && samples === '1:' ? '0.5' : samples)).split(',').map(Number)
if (
  parts.some(
    ({ seconds }) =>
      !Number.isFinite(seconds) ||
      !Number.isSafeInteger(Math.round(seconds * fps)) ||
      Math.round(seconds * fps) < 2,
  ) ||
  !Number.isInteger(fps) ||
  fps < 1 ||
  fractions.some((x) => !(x >= 0 && x <= 1))
)
  throw Error('Invalid duration, preview position or fps')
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
const language = plan.language ?? 'ru'
const token = randomUUID(),
  entry = `/${token}?lang=${encodeURIComponent(language)}`,
  out = resolve(destination)
await mkdir(out, { recursive: true })
let sink, origin, problem
const server = createServer(async (req, res) => {
  try {
    const path = req.url.split('?')[0]
    if (req.headers.host !== new URL(origin).host) throw Error('Unknown host')
    if (path === `/${token}` && req.method === 'GET')
      return res.end('<!doctype html><link rel="icon" href="data:,"><body></body>')
    if (req.headers.referer !== `${origin}${entry}`) throw Error('Invalid source')
    const camps = path === `/api/${c.id}/camps` && c.camps
    if (path === `/api/${c.id}/labels` && language !== 'ru') {
      const { stdout } = await promisify(execFile)(
        process.env.PYTHON || 'python3',
        ['-B', '-m', 'replay.movie_labels', resolve(repo), language],
        { cwd: resolve(root, '..') },
      )
      const name = stdout.trim()
      if (name === 'labels.gz')
        console.warn('Using archived names because the original game profile is unavailable')
      res.writeHead(200, { 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' })
      return res.end(await readFile(resolve(repo, name)))
    }
    const costs = path === `/api/${c.id}/replacement`
    const flags = path === `/api/${c.id}/flags`
    const lines = path === `/api/${c.id}/front-lines`
    if (camps || costs || flags || lines || path === `/api/${c.id}/clashes`) {
      const db = c.external_database ? resolve(c.external_database) : resolve(repo, 'campaign.sqlite')
      const args = lines
        ? ['replay.front_lines', resolve(repo)]
        : flags
          ? ['replay.flags', resolve(repo)]
          : costs
            ? ['replay.loss_cost', resolve(repo), db]
            : camps
              ? ['replay.camps', db, c.camps]
              : ['replay.clashes', db]
      const { stdout } = await promisify(execFile)(process.env.PYTHON || 'python3', ['-B', '-m', ...args], {
        cwd: resolve(root, '..'),
        encoding: 'buffer',
        maxBuffer: 32 * 1024 * 1024,
      })
      if (costs || flags || lines) res.setHeader('Content-Encoding', 'gzip')
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(stdout)
    }
    const name = path.slice(`/api/${c.id}/`.length)
    if (
      path.startsWith(`/api/${c.id}/`) &&
      /^(meta|series|atlas|raster|labels|frame\/[1-9]\d*)$/.test(name)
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
  await page.goto(`${origin}${entry}#id=${c.id}&frame=1`)
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: code })
  const mapTitle = await page.evaluate(([c, plan]) => studio.open(c, plan), [c, plan])
  for (const [index, part] of parts.entries()) {
    if (!index && onlyFinale) continue
    if (index === 1) {
      const db = c.external_database ? resolve(c.external_database) : resolve(repo, 'campaign.sqlite')
      const { stdout } = await promisify(execFile)(
        process.env.PYTHON || 'python3',
        [
          '-B',
          '-m',
          'replay.movie_stats',
          db,
          c.camps,
          String(scene.from),
          String(scene.to),
          ...(parts.some((p) => p.compare === 'frontHistory') ? [resolve(repo)] : []),
        ],
        { cwd: resolve(root, '..'), maxBuffer: 16 * 1024 * 1024 },
      )
      await page.evaluate((stats) => studio.prepareFinale(stats), JSON.parse(stdout))
    }
    if (index) await page.evaluate((i) => studio.chapter(i), index - 1)
    const num = String(index + 1).padStart(3, '0'),
      title = index ? part.title : mapTitle,
      count = Math.round(part.seconds * fps),
      mark = Date.now()
    if (mode === 'audit') {
      const events = await page.evaluate((count) => studio.audit(count), count)
      await writeFile(resolve(out, `${num}.json`), JSON.stringify({ fps, events }, null, 2) + '\n')
      for (const event of events)
        if (event.frames < fps * 2)
          console.warn(`${num} ${event.key} visible for only ${event.frames} frames`)
    } else if (mode === 'preview' || mode === 'proof') {
      for (const f of fractions) {
        const image = await page.evaluate((f) => studio.preview(f), f)
        await writeFile(resolve(out, `${num}-${f}.jpg`), Buffer.from(image.split(',')[1], 'base64'))
      }
    } else {
      const temp = resolve(out, `${num}.part.mp4`)
      const enc = spawn('ffmpeg', ['-y', '-v', 'error', ...videoOptions(), temp], {
        stdio: ['pipe', 'ignore', 'inherit'],
      })
      sink = enc.stdin
      sink.on('error', (e) => (problem = e))
      const closed = once(enc, 'close').catch((e) => {
        problem = e
        return [null]
      })
      try {
        // Chromium accounts raw frame Blobs outside the JS heap. Release them
        // before their combined size reaches the browser's storage quota.
        const step = uhd ? 40 : count
        for (let from = 0; from < count; from += step) {
          await page.evaluate(
            (args) => studio.record(...args),
            [count, fps, from, Math.min(count, from + step)],
          )
          if (uhd) await page.requestGC()
        }
      } finally {
        sink.end()
      }
      if ((await closed)[0] !== 0 || problem) throw problem || Error('FFmpeg failed')
      sink = null
      await rename(temp, resolve(out, `${num}.mp4`))
    }
    console.log(
      num,
      title,
      `${((Date.now() - mark) / 1000).toFixed(1)} s`,
      mode === 'render' || mode === 'finale' ? `${Math.round((count * 1000) / (Date.now() - mark))} fps` : '',
    )
  }
} finally {
  sink?.destroy()
  await browser.close()
  server.close()
}
