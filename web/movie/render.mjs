// Offline recording. A temporary loopback server serves only published frame data
// and pipes frames in order to one FFmpeg process at a time.
import { build } from 'vite'
import { imageFiles } from './imageFiles.mjs'
import { chromium } from '@playwright/test'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, existsSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, writeFile, rename, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const [repo, script, destination, mode = 'render', samples = '0.5', legacySamples] = process.argv.slice(2)
if (
  !destination ||
  !['render', 'preview', 'audit', 'finale', 'proof', 'clips', 'stills', 'images'].includes(mode)
)
  throw Error(
    'node render.mjs REPLAY PLAN.json OUTPUT [preview|render|audit|finale|proof|clips|stills] [fractions|cuts.json]\nnode render.mjs REPLAY PLAN.json OUTPUT images [all|2,5,7] [1|2]',
  )
const images = mode === 'images'
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const c = await json(resolve(repo, 'campaign.json')),
  plan = await json(script)
const preference = (name) =>
  json(resolve(repo, name)).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
const quick = plan.quick === true
c.camps =
  plan.camps ??
  (quick ? await preference('multiple-camps.json') : undefined) ??
  (await preference('camps.json')) ??
  ''
if (plan.shots && (plan.scene || !Array.isArray(plan.shots) || plan.shots.length !== 1))
  throw Error('Expected one European scene')
const scene = (plan.scene ??= plan.shots?.[0] ?? (images ? {} : undefined))
if (!scene) throw Error('Missing scene')
const fps = (plan.fps ??= plan.shots ? 24 : 60)
const scale = Number(legacySamples ?? 2)
if (images && ![1, 2].includes(scale)) throw Error('Expected image scale 1 or 2')
const excerpts = mode === 'clips' || mode === 'stills'
if (excerpts || mode === 'audit') plan.resolution = '1080p'
const resolution = images ? '1080p' : (plan.resolution ?? '1080p')
if (!['1080p', '2160p'].includes(resolution)) throw Error('Expected 1080p or 2160p')
const uhd = resolution === '2160p'
const encoder = process.env.CHRONOS_ENCODER ?? 'libx264'
if (!images && !['libx264', 'h264_nvenc'].includes(encoder)) throw Error('Expected libx264 or h264_nvenc')
const nvenc = encoder === 'h264_nvenc'
const raw = uhd || nvenc
function videoOptions() {
  // Older FFmpeg versions take the transfer curve and primaries from the
  // decoded frame before opening NVENC. Tag the raw input as well as the MP4.
  const bt709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
  const limited = ['-color_range', 'tv']
  const input = raw
    ? [
        '-f',
        'rawvideo',
        '-pixel_format',
        'nv12',
        '-video_size',
        uhd ? '3840x2160' : '1920x1080',
        ...limited,
        ...bt709,
      ]
    : ['-threads', '3', '-f', 'image2pipe', '-c:v', 'mjpeg']
  const color = raw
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
const database = c.external_database ? resolve(c.external_database) : resolve(repo, 'campaign.sqlite')
const reportArgs = ['replay.image_report', database, resolve(repo), String(scene.from), String(scene.to)]
async function quickConfig(...args) {
  const { stdout } = await promisify(execFile)(
    process.env.PYTHON || 'python3',
    ['-B', '-m', ...reportArgs, ...args],
    { cwd: fileURLToPath(new URL('../../', import.meta.url)) },
  )
  return stdout.trim()
}
if (images && !c.camps) {
  c.camps = await quickConfig()
  if (!c.camps) throw Error('В выбранной ветке нет войн для сравнения лагерей')
}
const multi = quick && c.camps === 'multi'
if (images && multi && plan.finale?.[0]?.compare !== 'camps')
  plan.finale = JSON.parse(await quickConfig(resolve(script)))
if (c.camps) {
  c.campColors = await preference('camp-colors.json')
  c.campNames = await preference('camp-names.json')
}
if (images && multi) {
  const leaders = Object.fromEntries(plan.finale.filter((p) => p.side).map((p) => [p.title, p.side]))
  const allies = leaders.ENG ?? leaders.USA
  if (leaders.GER && allies && leaders.SOV && leaders.JAP) {
    const names =
      plan.language === 'en'
        ? ['Axis', 'Allies', 'Comintern', 'Japan']
        : ['Ось', 'Союзники', 'Коминтерн', 'Япония']
    c.campNames ??= {}
    c.campNames.multi = {
      [leaders.GER]: names[0],
      [allies]: names[1],
      [leaders.SOV]: names[2],
      [leaders.JAP]: names[3],
      ...c.campNames.multi,
    }
    // Campaign preferences reference country tags. Let pigment resolve them
    // from the game palette instead of parsing them as movie hex colours.
    const defaults = { ...c.campColors?.multi }
    defaults[leaders.JAP] ??= '#e3b663'
    for (const [key, color] of Object.entries(defaults)) {
      if (/^#?[0-9a-f]{6}$/i.test(color)) (plan.colors ??= {})[key] ??= color
    }
  }
}
const onlyFinale = images || mode === 'finale' || mode === 'proof'
const parts = [scene, ...(mode === 'audit' ? [] : (plan.finale ?? []))]
if (onlyFinale && parts.length === 1) throw Error('Missing finale')
if (parts.length > 1 && (!c.camps || !plan.scene || plan.shots))
  throw Error('The finale requires a camp scene')
for (const part of parts.slice(1)) {
  if (images && plan.quick && plan.language === 'en' && part.titleEn) part.title = part.titleEn
  if (!part.title || (part.side != null && !(multi ? /^F:M[1-9]\d*$/ : /^F:[AB]$/).test(part.side)))
    throw Error('Invalid finale chapter')
}
const fractions =
  excerpts || images
    ? []
    : (legacySamples ?? (plan.shots && samples === '1:' ? '0.5' : samples)).split(',').map(Number)
if (
  !images &&
  (parts.some(
    ({ seconds }) =>
      !Number.isFinite(seconds) ||
      !Number.isSafeInteger(Math.round(seconds * fps)) ||
      Math.round(seconds * fps) < 2,
  ) ||
    !Number.isInteger(fps) ||
    fps < 1 ||
    fractions.some((x) => !(x >= 0 && x <= 1)))
)
  throw Error('Invalid duration, preview position or fps')
// A cut addresses the same frame grid as a full export. Do not trim the
// replay, renumber chapters or reset the camera clock at the in-point.
const subset = images && process.argv[6] != null && samples !== 'all'
const cuts = excerpts
  ? await json(samples)
  : subset
    ? [...new Set(samples.split(',').map(Number))].map((chapter) => ({ chapter }))
    : parts.map((_, i) => ({ chapter: i + 1 })).slice(+onlyFinale)
if (!Array.isArray(cuts) || !cuts.length) throw Error('Empty cut list')
const jobs = cuts
  .map(({ chapter, from = 0, to, at }, i) => {
    const index = chapter - 1,
      part = parts[index]
    if (!Number.isInteger(chapter) || !part) throw Error('Unknown chapter ' + chapter)
    if (images) {
      if (!index) throw Error('Chapter 1 is the timelapse')
      return { index, part, start: 0 }
    }
    const count = Math.round(part.seconds * fps)
    const start = Math.round(from * fps),
      end = to === undefined ? count : Math.round(to * fps)
    if (
      mode === 'stills'
        ? !(Number.isFinite(at) && at >= 0 && at <= part.seconds)
        : !(
            Number.isFinite(from) &&
            (to === undefined || Number.isFinite(to)) &&
            start >= 0 &&
            end > start &&
            end <= count &&
            at === undefined
          )
    )
      throw Error('Invalid cut at ' + (i + 1))
    return { index, part, start, end, count, at, num: String(excerpts ? i + 1 : chapter).padStart(3, '0') }
  })
  .sort((a, b) => a.index - b.index || a.start - b.start)
const selected = [...new Set(jobs.filter((j) => j.index).map((j) => j.index - 1))]
const useSupply =
  (!images && scene.front) ||
  selected.some((i) => {
    const part = plan.finale[i]
    return !part.side && part.compare === 'frontHistory'
  })
const root = fileURLToPath(new URL('../', import.meta.url))
const pocketKeys = new Set(
  [scene, ...(scene.insets ?? [])]
    .flatMap((s) => [s.event, ...(s.events ?? []).map((e) => e.key)])
    .filter((key) => key?.startsWith('ring-')),
)
let armor = {}
if (jobs.some((j) => j.index === 0) && pocketKeys.size) {
  const db = c.external_database ? resolve(c.external_database) : resolve(repo, 'campaign.sqlite')
  const { stdout } = await promisify(execFile)(
    process.env.PYTHON || 'python3',
    [
      '-B',
      '-m',
      'replay.movie_armor',
      db,
      resolve(repo),
      resolve(script),
      String(scene.from),
      String(scene.to),
      JSON.stringify([...pocketKeys]),
    ],
    { cwd: resolve(root, '..'), maxBuffer: 32 * 1024 * 1024 },
  )
  armor = JSON.parse(stdout)
}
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
let sink, origin, problem, png
const server = createServer(async (req, res) => {
  try {
    const path = req.url.split('?')[0]
    if (req.headers.host !== new URL(origin).host) throw Error('Unknown host')
    if (path === `/${token}` && req.method === 'GET')
      return res.end('<!doctype html><link rel="icon" href="data:,"><body></body>')
    if (req.headers.referer !== `${origin}${entry}`) throw Error('Invalid source')
    const camps = path === `/api/${c.id}/camps` && c.camps
    if (path === `/api/${c.id}/labels`) {
      const { stdout } = await promisify(execFile)(
        process.env.PYTHON || 'python3',
        ['-B', '-m', 'replay.movie_labels', resolve(repo), language],
        { cwd: resolve(root, '..') },
      )
      const name = stdout.trim()
      if (language !== 'ru' && !name.startsWith(`labels-${language}`))
        console.warn('Using archived names because the original game profile is unavailable')
      res.writeHead(200, { 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' })
      return res.end(await readFile(resolve(repo, name)))
    }
    if (path === '/stats' && selected.length) {
      const db = c.external_database ? resolve(c.external_database) : resolve(repo, 'campaign.sqlite')
      const { stdout } = await promisify(execFile)(
        process.env.PYTHON || 'python3',
        [
          '-B',
          '-m',
          images || quick ? 'replay.image_stats' : 'replay.movie_stats',
          db,
          c.camps,
          String(scene.from),
          String(scene.to),
          resolve(repo),
          resolve(script),
          JSON.stringify(selected),
          ...(quick && !images ? ['--video'] : []),
        ],
        { cwd: resolve(root, '..'), encoding: 'buffer', maxBuffer: 128 * 1024 * 1024 },
      )
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(stdout)
    }
    const supply = path === `/api/${c.id}/supply`
    if (supply && !useSupply) return res.end('{}')
    const naval = path === `/api/${c.id}/naval`
    const costs = path === `/api/${c.id}/replacement`
    const flags = path === `/api/${c.id}/flags`
    const lines = path === `/api/${c.id}/front-lines`
    if (images && lines && !useSupply) return res.end('{}')
    const conversions = path === `/api/${c.id}/factory-conversions`
    const journal = conversions || path === `/api/${c.id}/clashes`
    if (camps || supply || naval || costs || flags || lines || journal) {
      const db = c.external_database ? resolve(c.external_database) : resolve(repo, 'campaign.sqlite')
      const args = supply
        ? ['replay.front_supply', resolve(repo), db]
        : naval
          ? ['replay.naval_cost', resolve(repo), db]
          : lines
            ? ['replay.front_lines', resolve(repo)]
            : flags
              ? ['replay.flags', resolve(repo)]
              : costs
                ? ['replay.loss_cost', resolve(repo), db]
                : camps
                  ? images && multi
                    ? [...reportArgs, '--groups']
                    : ['replay.camps', db, c.camps]
                  : [conversions ? 'replay.factory_conversions' : 'replay.clashes', db]
      const { stdout } = await promisify(execFile)(process.env.PYTHON || 'python3', ['-B', '-m', ...args], {
        cwd: resolve(root, '..'),
        encoding: 'buffer',
        maxBuffer: 32 * 1024 * 1024,
      })
      if (supply || naval || costs || flags || lines) res.setHeader('Content-Encoding', 'gzip')
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(stdout)
    }
    const name = path.slice(`/api/${c.id}/`.length)
    if (path.startsWith(`/api/${c.id}/`) && /^(meta|series|atlas|raster|frame\/[1-9]\d*)$/.test(name)) {
      const bytes = await readFile(resolve(repo, name.replace('frame/', 'frames/') + '.gz'))
      res.writeHead(200, { 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' })
      return res.end(bytes)
    }
    if (png && path === '/output' && req.method === 'POST') {
      await pipeline(req, createWriteStream(png, { flags: 'wx' }))
      return res.end('ok')
    }
    if (path !== '/output' || req.method !== 'POST' || !sink || problem)
      throw problem || Error('Invalid capture')
    for await (const chunk of req) {
      if (!sink.write(chunk)) await once(sink, 'drain')
    }
    res.end('ok')
  } catch (e) {
    console.error(e)
    res.writeHead(400)
    res.end(String(e))
  }
})
const launch = (vulkan) =>
  chromium.launch({
    executablePath:
      process.env.CHROMIUM ||
      (images && !existsSync(chromium.executablePath()) && existsSync('/usr/bin/chromium')
        ? '/usr/bin/chromium'
        : undefined),
    // Keep WebGL terrain on the GPU, but compose PNG sheets on the CPU.
    // Chromium's accelerated 2D layer can leave a one-pixel border around
    // the union of successive WebGL snapshots on a large output canvas.
    args: [
      ...(vulkan
        ? ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan']
        : ['--enable-unsafe-swiftshader']),
      ...(images ? ['--disable-accelerated-2d-canvas'] : []),
    ],
  })
async function openBrowser() {
  // Software rendering is expensive on large historical front maps. Only
  // automatically opt into Vulkan when we find a GPU and WebGL actually works.
  if (images && plan.quick && !process.env.CHRONOS_GPU && process.platform === 'linux') {
    let accelerated
    try {
      const { stdout } = await promisify(execFile)('vulkaninfo', ['--summary'], { timeout: 3000 })
      if (/PHYSICAL_DEVICE_TYPE_(DISCRETE|INTEGRATED)_GPU/.test(stdout)) {
        accelerated = await launch(true)
        const probe = await accelerated.newPage()
        const ok = await probe.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))
        await probe.close()
        if (ok) return accelerated
      }
    } catch {
      /* No Vulkan support on this host. */
    }
    await accelerated?.close()
  }
  return launch(process.env.CHRONOS_GPU === 'vulkan')
}
const browser = await openBrowser()
let stage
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
  const mapTitle = await page.evaluate(
    ([c, plan, scale, armor]) => studio.open(c, plan, scale, armor),
    [c, plan, images ? scale : 0, armor],
  )
  const report =
    images &&
    (await imageFiles(
      out,
      { campaign: c.id, from: scene.from, to: scene.to, language, camps: c.camps, quick: !!plan.quick },
      subset ? jobs.map(({ index }) => index + 1) : null,
    ))
  if (images) stage = await mkdtemp(resolve(out, '.sheets-'))
  let loaded = false
  for (const { index, part, start, end, count, num, at } of jobs) {
    if (index && !loaded) {
      await page.evaluate(async () => {
        // Large time series go straight to Chromium, without serialising
        // millions of sample values through the automation protocol.
        const response = await fetch('/stats')
        if (!response.ok) throw Error(await response.text())
        await studio.prepareFinale(await response.json())
      })
      loaded = true
    }
    if (index) await page.evaluate((i) => studio.chapter(i), index - 1)
    const title = index ? part.title : mapTitle,
      mark = Date.now()
    if (images) {
      const sheets = await page.evaluate(() => studio.sheets())
      if (!sheets.length && ['lendLease', 'bombing', 'trade'].includes(part.compare)) continue
      if (!sheets.length && plan.quick && ['frontHistory', 'designs'].includes(part.compare)) continue
      if (!sheets.length) throw Error('No static pages for ' + title)
      for (const [i, sheet] of sheets.entries()) {
        png = resolve(stage, 'current.png')
        sheet.title = await page.evaluate((i) => studio.saveSheet(i), i)
        const name = report.add(index + 1, multi && part.side ? sheet.title : title, sheet)
        await rename(png, resolve(stage, name))
        png = undefined
        console.log(name, sheet.width + '×' + sheet.height, sheet.title)
      }
      continue
    }
    if (mode === 'audit') {
      const events = await page.evaluate((count) => studio.audit(count), count)
      await writeFile(
        resolve(out, `${num}.json`),
        JSON.stringify({ fps, frames: count, events }, null, 2) + '\n',
      )
      for (const event of events)
        if ((event.resultFrames ?? event.frames) < fps * 2)
          console.warn(
            `${num} ${event.key} ${event.resultFrames != null ? 'result' : 'caption'} visible for only ${event.resultFrames ?? event.frames} frames`,
          )
    } else if (mode === 'stills') {
      const f = Math.min(count - 1, Math.round(at * fps)) / (count - 1)
      const image = await page.evaluate((f) => studio.preview(f), f)
      await writeFile(resolve(out, `${num}.jpg`), Buffer.from(image.split(',')[1], 'base64'))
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
        const step = uhd ? 40 : raw ? 160 : count
        for (let from = start; from < end; from += step) {
          await page.evaluate(
            (args) => studio.record(...args),
            [count, fps, from, Math.min(end, from + step), raw],
          )
          if (raw) await page.requestGC()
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
      mode === 'render' || mode === 'finale' || mode === 'clips'
        ? `${Math.round(((end - start) * 1000) / (Date.now() - mark))} fps`
        : '',
    )
  }
  if (images) console.log(`${await report.publish(stage, c.title)} PNG · ${out}`)
} finally {
  sink?.destroy()
  await browser.close()
  server.close()
  if (stage) await rm(stage, { recursive: true, force: true })
}
