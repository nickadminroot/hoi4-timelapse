import '../src/fonts'
import {
  Replay,
  DEFAULT_OPTIONS,
  clamp,
  dateLabel,
  fmt,
  lerp,
  locate,
  type Campaign,
  type Dict,
  type Options,
  type Snapshot,
} from '../src/data'
import { Ground } from '../src/renderer'
import { pigment } from '../src/style'

type View = [x: number, y: number, scale: number]
type Shot = {
  title: string
  chapter: string
  from: number
  to: number
  seconds: number
  view: View
  end?: View
  legend: Dict<string>
  cities?: [number, string?, number?, number?][]
  notes?: [number, string, string][]
  plot?: string[]
  card?: string[]
  pace?: [number, number][]
}
type Plan = { shots: Shot[]; colors?: Dict<string>; brand: string; fps: number }
const W = 1920,
  H = 1080,
  ink = '#272e2a',
  paper = '#fff6df',
  red = '#963e2a',
  gold = '#f0c379'
const sans = '"Roboto Condensed Variable",sans-serif',
  serif = 'Georgia,"Liberation Serif",serif'
const atlas = document.createElement('canvas'),
  video = document.createElement('canvas'),
  ctx = video.getContext('2d', { alpha: false })!
video.width = W
video.height = H
const options: Options = { ...DEFAULT_OPTIONS, theme: 'paper', lens: 'political' }
let repo: Replay, ground: Ground, plan: Plan
export async function open(c: Campaign, p: Plan) {
  plan = p
  for (const color of Object.values(p.colors || {}))
    if (!/^#?[0-9a-fA-F]{6}$/.test(color)) throw Error('Bad color: ' + color)
  const validView = (v: View) => v.length === 3 && v.every(Number.isFinite) && v[2] > 0
  for (const s of p.shots) {
    if (
      !Number.isInteger(s.from) ||
      !Number.isInteger(s.to) ||
      s.from < 1 ||
      s.to > c.count ||
      s.to <= s.from ||
      !(Math.round(s.seconds * (p.fps ?? 24)) >= 2) ||
      !validView(s.view) ||
      (s.end && !validView(s.end)) ||
      (s.plot?.length ?? 0) > 3
    )
      throw Error('Bad shot: ' + s.title)
  }
  repo = await Replay.load(c, new AbortController().signal)
  ground = new Ground(atlas, repo)
  for (const s of p.shots) {
    if (repo.meta.frames[s.from - 1].run !== repo.meta.frames[s.to - 1].run)
      throw Error('Timeline fork: ' + s.title)
    for (const [id] of s.cities || []) if (!repo.prov[id]) throw Error(`No province ${id}`)
    for (const k of Object.keys(s.legend)) if (!repo.index[k]) throw Error('Unknown country: ' + k)
    for (const k of s.plot || []) if (!s.legend[k]) throw Error('Missing legend: ' + k)
    let t0 = 0,
      n0 = s.from
    for (const [t, n] of s.pace || []) {
      if (!(t > t0 && t < 1 && n >= n0 && n <= s.to && Number.isInteger(n)))
        throw Error('Invalid pacing ' + s.title)
      t0 = t
      n0 = n
    }
  }
  await Promise.all([400, 500, 600, 700, 800].map((w) => document.fonts.load(`${w} 30px ${sans}`, 'ЯA12')))
  const gl = ground.gl
  console.log(
    gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL || gl.RENDERER),
  )
}
function box(x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color
  ctx.fillRect(x, y, w, h)
}
function label(
  text: string,
  x: number,
  y: number,
  size: number,
  color = ink,
  weight = 500,
  align: CanvasTextAlign = 'left',
  family = sans,
  spacing = 0,
  max = 1800,
  outline = 0,
) {
  ctx.font = `${weight} ${size}px ${family}`
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.letterSpacing = spacing + 'px'
  if (outline) {
    ctx.strokeStyle = paper
    ctx.lineJoin = 'round'
    ctx.lineWidth = outline
    ctx.strokeText(text, x, y, max)
  }
  ctx.fillText(text, x, y, max)
  return Math.min(ctx.measureText(text).width, max)
}
function circle(x: number, y: number, r: number, c: string, line = 0) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  if (line) {
    ctx.strokeStyle = c
    ctx.lineWidth = line
    ctx.stroke()
  } else {
    ctx.fillStyle = c
    ctx.fill()
  }
}
const smooth = (x: number) => x * x * (3 - 2 * x)
const color = (k: string) => '#' + options.paperColors![k].toString(16).padStart(6, '0')
function clockAt(s: Shot, t: number) {
  let prev = 0,
    n = s.from
  for (const [target, f] of [...(s.pace || []), [1, s.to]]) {
    if (t <= target) return lerp(repo.clock[n - 1], repo.clock[f - 1], (t - prev) / (target - prev))
    prev = target
    n = f
  }
  return repo.clock[s.to - 1]
}
// The chart footprint stays fixed when the camera moves. Only ground formations
// with a recorded province contribute, grouped by the division's own tag.
function measure(s: Shot, snap: Snapshot) {
  const [x, y, z] = s.view,
    totals = s.plot!.map(() => 0)
  for (const u of snap.data.stacks) {
    const i = s.plot!.indexOf(u[1])
    if (i < 0 || !u[0]) continue
    const p = repo.prov[u[0]]
    if (p && Math.abs(x - p[1]) <= W / (2 * z) && Math.abs(y - p[2]) <= (H - 180) / (2 * z)) totals[i] += u[5]
  }
  return totals.map((v) => v / 1000)
}
let points: number[][] = [],
  peak = 0,
  first = -1
async function prepare(s: Shot) {
  options.paperColors = { '*': 0xe3d9bb }
  for (const k of Object.keys(s.legend))
    options.paperColors[k] = plan.colors?.[k]
      ? parseInt(plan.colors[k].replace('#', ''), 16)
      : pigment(repo, k)
  points = []
  peak = 10
  first = s.from - 1
  if (!s.plot) return
  for (let n = first; n < s.to; n++) {
    await repo.fetch(n)
    const totals = measure(s, repo.at(repo.clock[n])!.left)
    points.push(totals)
    peak = Math.max(peak, ...totals)
  }
}
function chart(s: Shot, i: number, t: number, clock: number) {
  const x = 54,
    y = H - 354,
    w = 458,
    h = 246,
    series = s.plot!,
    a = repo.clock[first],
    dt = repo.clock[s.to - 1] - a
  box(x + 5, y + 6, w, h, '#231c1530')
  box(x, y, w, h, '#fff7e6f5')
  box(x, y, w, 4, ink)
  label('Личный состав в районе, тыс. чел.', x + 19, y + 30, 24, ink, 600)
  const origin = y + 146,
    px = (c: number) => x + 20 + ((w - 40) * (c - a)) / dt,
    py = (v: number) => origin - (v * 90) / peak
  for (let j = 0; j <= 2; j++) box(x + 20, origin - j * 45, w - 40, 1.5, '#54483655')
  for (const [j, k] of series.entries()) {
    const v = lerp(points[i - first][j], points[i - first + 1]?.[j] ?? points[i - first][j], t)
    ctx.beginPath()
    for (let n = first; n <= i; n++) ctx.lineTo(px(repo.clock[n]), py(points[n - first][j]))
    ctx.lineTo(px(clock), py(v))
    ctx.lineJoin = 'round'
    ctx.strokeStyle = color(k)
    ctx.lineWidth = 5
    ctx.stroke()
    circle(px(clock), py(v), 6, color(k))
    const yy = origin + 23 + j * 29
    box(x + 20, yy - 7, 22, 14, color(k))
    label(s.legend[k], x + 53, yy, 23, ink, 500, 'left', sans, 0, 280)
    label(fmt(v), x + w - 19, yy, 25, ink, 700, 'right')
  }
}
function drawCities(s: Shot, camera: View, i: number, t: number, clock: number) {
  const [cx, cy, z] = camera,
    used: number[][] = []
  for (const [id, title, dx = 16, dy = -6] of s.cities || []) {
    const p = repo.prov[id],
      x = W / 2 + (p[1] - cx) * z,
      y = H / 2 + (p[2] - cy) * z,
      text = title || repo.city(id),
      align = dx < 0 ? 'right' : 'left'
    ctx.font = `700 27px ${sans}`
    ctx.letterSpacing = '0px'
    const width = ctx.measureText(text).width,
      l = dx < 0 ? x + dx - width : x + dx,
      r = l + width,
      top = y + dy - 18
    if (
      l < 20 ||
      r > W - 20 ||
      x < 15 ||
      x > W - 15 ||
      top < 130 ||
      top > H - 135 ||
      y < 130 ||
      y > H - 100 ||
      (s.plot && l < 525 && top > H - 395) ||
      used.some(([a, b, c]) => l < b + 16 && r > a - 16 && Math.abs(c - top) < 40)
    )
      continue
    used.push([l, r, top])
    const snap = repo.at(clock)!,
      k = repo.codes[(t < 0.5 ? snap.left : snap.right).controller[id]]
    const age = ((clock - repo.clock[i]) / (repo.clock[s.to - 1] - repo.clock[first])) * s.seconds
    if (
      i > first &&
      age < 1.2 &&
      repo.has(i - 1) &&
      repo.at(repo.clock[i - 1])!.left.controller[id] !== snap.left.controller[id]
    ) {
      ctx.save()
      ctx.globalAlpha = 1 - age / 1.2
      circle(x, y, 13 + age * 45, paper, 5)
      ctx.restore()
    }
    circle(x, y, 11, paper)
    circle(x, y, 9, ink)
    circle(x, y, 6, s.legend[k] ? color(k) : paper)
    label(text, x + dx, y + dy, 27, ink, 700, align, sans, 0, 460, 6)
  }
}
function furniture(s: Shot, clock: number, t: number) {
  const dt = dateLabel(repo.date(clock)),
    sec = t * s.seconds
  box(0, 0, W, 112, '#f9efd9')
  box(0, 110, W, 3, ink)
  box(0, 116, W, 1, ink)
  label(s.chapter.toUpperCase(), 52, 28, 21, red, 700, 'left', sans, 3, 1050)
  label(s.title, 50, 76, 48, ink, 700, 'left', serif, 0, 1330)
  label(plan.brand, 1868, 28, 20, red, 700, 'right', sans, 3, 400)
  label(dt, 1868, 75, 44, ink, 600, 'right')
  box(0, H - 80, W, 80, '#232d2a')
  box(0, H - 81, W, 4, '#665d48')
  box(0, H - 81, W * t, 4, gold)
  let x = 52
  for (const [k, text] of Object.entries(s.legend)) {
    box(x, H - 47, 24, 17, color(k))
    x += 36 + label(text, x + 36, H - 38, 25, paper, 500) + 32
  }
  const end = dateLabel(repo.meta.frames[s.to - 1].date, 'numbers'),
    begin = dateLabel(repo.meta.frames[first].date, 'numbers')
  label(begin + '  —  ' + end, 1868, H - 38, 24, '#e3d8bd', 500, 'right', sans, 1, Math.max(1, W - 60 - x))
  const notes = s.notes || [],
    n = notes.findLastIndex((a) => t >= a[0])
  if (n >= 0) {
    const [offset, tag, text] = notes[n]
    const opacity = clamp(
      Math.min(sec - offset * s.seconds, ((notes[n + 1]?.[0] ?? 1) - t) * s.seconds) * 3,
      0,
      1,
    )
    ctx.save()
    ctx.globalAlpha = opacity
    ctx.font = `600 32px ${sans}`
    ctx.letterSpacing = '0px'
    const width = clamp(ctx.measureText(text).width + 58, 380, 1190),
      a = W - 52 - width,
      b = H - 213 + (1 - opacity) * 10
    box(a, b, width, 101, '#222d29f2')
    box(a, b, 5, 101, gold)
    label(tag.toUpperCase(), a + 25, b + 28, 20, gold, 700, 'left', sans, 2, width - 48)
    label(text, a + 25, b + 67, 32, paper, 600, 'left', sans, 0, width - 48)
    ctx.restore()
  }
}
async function draw(index: number, t: number) {
  const s = plan.shots[index],
    clock = clockAt(s, t),
    i = locate(repo.clock, clock)
  await Promise.all([repo.fetch(i), repo.fetch(i + 1), repo.fetch(i - 1)])
  const moment = repo.at(clock)!,
    cam = s.view.map((v, j) => lerp(v, s.end?.[j] ?? v, smooth(t))) as View
  ground.paint(moment, { x: cam[0], y: cam[1], scale: cam[2] }, W, H, options, { kind: 'summary' }, -1, 1)
  if (ground.gl.isContextLost()) throw Error('WebGL context lost')
  ctx.drawImage(atlas, 0, 0)
  const shade = ctx.createRadialGradient(960, 540, 330, 960, 540, 1150)
  shade.addColorStop(0, '#37251000')
  shade.addColorStop(1, '#37251043')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, W, H)
  if (s.card) {
    box(0, 0, W, H, '#16232299')
    box(0, 315, W, 450, '#202924ea')
    box(0, 322, W, 2, gold)
    box(0, 756, W, 2, gold)
    label(s.card[0], 960, 413, 31, gold, 700, 'center', sans, 6)
    label(s.title, 960, 539, 110, paper, 700, 'center', serif, 0, 1750)
    label(s.card[1], 960, 661, 36, paper, 400, 'center', sans, 1)
  } else {
    drawCities(s, cam, i, moment.t, clock)
    if (s.plot) chart(s, i, moment.t, clock)
    furniture(s, clock, t)
  }
  const fade = clamp((Math.min(t, 1 - t) * s.seconds) / (s.card ? 0.65 : 0.28), 0, 1)
  if (fade < 1) {
    ctx.globalAlpha = 1 - fade
    box(0, 0, W, H, '#18211f')
    ctx.globalAlpha = 1
  }
}
export async function preview(index: number, t: number) {
  await prepare(plan.shots[index])
  await draw(index, t)
  return video.toDataURL('image/jpeg', 0.94)
}
export async function record(index: number, count: number, fps: number) {
  await prepare(plan.shots[index])
  let batch: Promise<Blob>[] = [],
    pending = Promise.resolve()
  for (let j = 0; j < count; j++) {
    await draw(index, j / (count - 1))
    batch.push(
      new Promise<Blob>((resolve, reject) =>
        video.toBlob((b) => (b ? resolve(b) : reject(Error('No image'))), 'image/jpeg', 0.95),
      ),
    )
    if (batch.length === 6 || j === count - 1) {
      await pending
      const body = new Blob(await Promise.all(batch))
      batch = []
      pending = fetch('/output', { method: 'POST', body }).then(async (r) => {
        if (!r.ok) throw Error(await r.text())
      })
    }
    if (j && j % (fps * 15) === 0) console.log('  ' + j + '/' + count)
  }
  await pending
}
