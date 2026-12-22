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
  type Moment,
  type Options,
  type Snapshot,
} from '../src/data'
import { incidents, incidentText, type Feature } from './events'
import { drawRivers } from '../src/rivers'
import { Ground } from '../src/renderer'
import { pigment } from '../src/style'
import { signs } from '../src/symbols'
import { type FrontSpec, frontSummary } from './fronts'

type View = [x: number, y: number, scale: number]
type Shot = {
  title: string
  from: number
  to: number
  seconds: number
  view: View
  end?: View
  legend: Dict<string>
  cities?: [number, string?, number?, number?][]
  notes?: [number, string, string][]
  plot?: string[]
  plotArea?: string
  front?: FrontSpec
  events?: Feature[]
  camera?: [number, View][]
  plotView?: View
  pace?: [number, number][]
}
type Plan = { shots: Shot[]; colors?: Dict<string>; fps?: number }
const W = 1920,
  H = 1080,
  ink = '#272e2a',
  paper = '#fff6df',
  muted = '#525449'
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
      (s.plotView && !validView(s.plotView)) ||
      s.camera?.some(([t, v], i) => !validView(v) || !(t > (s.camera?.[i - 1]?.[0] ?? 0) && t < 1)) ||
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
function width(text: string, size: number, weight: number) {
  ctx.font = `${weight} ${size}px ${sans}`
  return ctx.measureText(text).width
}
function label(
  text: string,
  x: number,
  y: number,
  size: number,
  weight: number,
  align: CanvasTextAlign = 'left',
  max = W,
  outline = 0,
  family = sans,
  color = ink,
) {
  ctx.font = `${weight} ${size}px ${family}`
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  if (outline) {
    ctx.strokeStyle = paper
    ctx.lineJoin = 'round'
    ctx.lineWidth = outline
    ctx.strokeText(text, x, y, max)
  }
  ctx.fillText(text, x, y, max)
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
const metrics = [
  ['men', 'Личный состав', new Path2D(signs.soldier)],
  ['tanks', 'Танки', new Path2D(signs.tank)],
  ['guns', 'Орудия', new Path2D(signs.gun)],
  ['planes', 'Самолёты', new Path2D(signs.plane)],
] as const
function symbol(path: Path2D, x: number, y: number, size: number, color: string, outlined = false) {
  ctx.save()
  ctx.translate(x - size / 2, y - (size * 10) / 24)
  ctx.scale(size / 24, size / 24)
  if (outlined) {
    ctx.lineJoin = 'round'
    ctx.lineWidth = 6
    ctx.strokeStyle = paper
    ctx.stroke(path)
    ctx.lineWidth = 1.5
    ctx.strokeStyle = ink
    ctx.stroke(path)
  }
  ctx.fillStyle = color
  ctx.fill(path, 'evenodd')
  ctx.restore()
}
const smooth = (x: number) => x * x * (3 - 2 * x)
const tint = (k: string) =>
  plan.colors?.[k] ? parseInt(plan.colors[k].replace('#', ''), 16) : pigment(repo, k)
const color = (k: string) => '#' + (options.paperColors?.[k] ?? tint(k)).toString(16).padStart(6, '0')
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
  const [x, y, z] = s.plotView ?? s.view,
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
  for (const k of Object.keys(s.legend)) options.paperColors[k] = tint(k)
  events = incidents(repo, s, (t) => clockAt(s, t))
  offsets.clear()
  previous = []
  captions = (s.notes ?? []).map(([start, , text]) => ({ start, lines: wrap(text, captionWidth) }))
  points = []
  peak = 10
  first = s.from - 1
  if (!s.plot?.length) return
  for (let n = first; n < s.to; n++) {
    await repo.fetch(n)
    const totals = measure(s, repo.at(repo.clock[n])!.left)
    points.push(totals)
    peak = Math.max(peak, ...totals)
  }
  const step = 10 ** Math.max(0, Math.floor(Math.log10(peak)) - 1)
  peak = Math.ceil(peak / (step * 2)) * step * 2
}
type Rect = { x: number; y: number; w: number; h: number }
const margin = 40,
  panelWidth = 444
function fits(a: Rect, used: Rect[], gap = 10) {
  return (
    a.x >= 20 &&
    a.x + a.w <= W - 20 &&
    a.y >= 20 &&
    a.y + a.h <= H - 20 &&
    !used.some(
      (b) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y,
    )
  )
}
function diagram(used: Rect[], x: number, y: number, h: number, title: string) {
  used.push({ x, y, w: panelWidth, h })
  box(x, y, panelWidth, h, '#fff7e8ee')
  label(title, x + panelWidth / 2, y + 30, 30, 700, 'center', panelWidth - 36, 0, serif)
}
function chart(s: Shot, i: number, m: Moment, used: Rect[]) {
  const series = s.plot!,
    h = 185 + series.length * 30,
    x = margin,
    y = H - margin - h,
    a = repo.clock[first],
    dt = repo.clock[s.to - 1] - a,
    origin = y + 161,
    start = x + Math.max(52, width(fmt(peak), 19, 500) + 32),
    px = (c: number) => start + ((x + panelWidth - 20 - start) * (c - a)) / dt,
    py = (v: number) => origin - (v * 78) / peak
  diagram(used, x, y, h, s.plotArea || 'Район начального кадра')
  label(
    'Личный состав, тыс. чел.',
    x + panelWidth / 2,
    y + 59,
    22,
    500,
    'center',
    panelWidth - 36,
    0,
    sans,
    muted,
  )
  for (let j = 0; j <= 2; j++) {
    const v = (j * peak) / 2
    box(start, py(v), x + panelWidth - 20 - start, 1.5, '#54483655')
    label(fmt(v), start - 11, py(v), 19, 500, 'right', 72, 0, sans, muted)
  }
  for (const [j, k] of series.entries()) {
    const v = lerp(points[i - first][j], points[i - first + 1]?.[j] ?? points[i - first][j], m.t)
    ctx.beginPath()
    for (let n = first; n <= i; n++) ctx.lineTo(px(repo.clock[n]), py(points[n - first][j]))
    ctx.lineTo(px(m.clock), py(v))
    ctx.lineJoin = 'round'
    ctx.strokeStyle = color(k)
    ctx.lineWidth = 5
    ctx.stroke()
    circle(px(m.clock), py(v), 6, color(k))
    const yy = origin + 27 + j * 30
    box(x + 20, yy - 4, 26, 8, color(k))
    label(s.legend[k], x + 56, yy, 24, 550, 'left', 282)
    label(fmt(v, v < 10 ? 1 : 0), x + panelWidth - 20, yy, 26, 700, 'right', 78)
  }
}
type Summary = NonNullable<ReturnType<typeof frontSummary>>
function comparison({ title, sides: [a, b] }: Summary, used: Rect[]) {
  const x = W - margin - panelWidth,
    y = margin,
    l = x + 20,
    r = x + panelWidth - 20,
    mid = (l + r) / 2,
    left = color(a.tag),
    right = color(b.tag)
  diagram(used, x, y, 272, title)
  box(l, y + 54, 18, 18, left)
  box(r - 18, y + 54, 18, 18, right)
  label(a.label, l + 26, y + 64, 24, 700, 'left', mid - l - 31)
  label(b.label, r - 26, y + 64, 24, 700, 'right', r - mid - 31)
  for (const [j, [key, name, icon]] of metrics.entries()) {
    const v = a[key],
      w = b[key],
      cy = y + 99 + 45 * j,
      start = mid - (width(name, 21, 550) + 30) / 2
    label(fmt(v), l, cy, 26, 700, 'left', start - l - 6)
    label(fmt(w), r, cy, 26, 700, 'right', start - l - 6)
    symbol(icon, start + 12, cy, 24, muted)
    label(name, start + 30, cy, 21, 550, 'left', 150, 0, sans, muted)
    // A missing measurement is not a zero share of a known total.
    if (v == null || w == null || v + w <= 0) {
      box(l, cy + 18, r - l, 3, '#54483644')
      continue
    }
    const split = l + ((r - l) * v) / (v + w)
    box(l, cy + 17, Math.max(0, split - l - (w ? 1.5 : 0)), 6, left)
    box(r, cy + 17, -Math.max(0, r - split - (v ? 1.5 : 0)), 6, right)
  }
}
function dateAndLegend(s: Shot, clock: number, used: Rect[]) {
  const date = dateLabel(repo.date(clock))
  label(date, margin, margin + 26, 54, 700, 'left', 470, 8, serif)
  used.push({ x: margin, y: margin - 5, w: 430, h: 60 })
  for (const [j, [k, text]] of Object.entries(s.legend).entries()) {
    const y = margin + 86 + 36 * j
    box(margin, y - 13, 34, 24, paper)
    box(margin + 2, y - 11, 30, 20, ink)
    box(margin + 3, y - 10, 28, 18, color(k))
    label(text, margin + 44, y, 28, 650, 'left', 360, 6)
    used.push({ x: margin, y: y - 16, w: 46 + Math.min(360, width(text, 28, 650)), h: 32 })
  }
}
const captionWidth = 1240
let captions: { start: number; lines: string[] }[] = []
// Keep short prepositions and groups of digits together. Prefer a sentence
// boundary between two lines of similar length when the text permits it.
function wrap(text: string, max: number) {
  const words = text
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/\b(\d+) (?=\d{3}\b)/g, '$1\u202f')
      .replace(/(^| )(в|к|с|у|о|а|и|на|из|от|до|по|за|не|во|со|для|без) /giu, '$1$2\u00a0')
      .split(' '),
    lines: string[] = [],
    measure = (str: string) => width(str, 40, 650)
  while (words.length) {
    const remaining = measure(words.join(' '))
    if (remaining <= max) {
      lines.push(words.join(' '))
      break
    }
    const rows = Math.ceil(remaining / max),
      target = remaining / rows
    let best = 1,
      cost = Infinity,
      line = ''
    for (const [j, word] of words.entries()) {
      line += (j ? ' ' : '') + word
      const w = measure(line)
      if (w > max) break
      const score =
        Math.abs(w - target) +
        Math.max(0, remaining - w - (rows - 1) * max) * 4 -
        (/[.!?…]$/.test(word) ? 125 : /[,;:]$/.test(word) ? 60 : 0)
      if (score < cost) {
        best = j + 1
        cost = score
      }
    }
    lines.push(words.splice(0, best).join(' '))
  }
  return lines
}
function caption(s: Shot, t: number, used: Rect[]) {
  const note = captions.findLast((n) => n.start <= t) ?? captions[0]
  if (!note) return
  const { lines } = note,
    left = margin + (s.plot?.length ? panelWidth + 48 : 0),
    mid = (left + W - margin) / 2,
    max = captionWidth
  for (const [j, line] of lines.entries()) {
    const y = H - margin - 23 - (lines.length - 1 - j) * 50,
      w = Math.min(max, width(line, 40, 650)) + 10
    label(line, mid, y, 40, 650, 'center', max, 8)
    used.push({ x: mid - w / 2, y: y - 25, w, h: 50 })
  }
}
function project(camera: View, x: number, y: number) {
  return { x: W / 2 + (x - camera[0]) * camera[2], y: H / 2 + (y - camera[1]) * camera[2] }
}
function drawCities(s: Shot, camera: View, i: number, m: Moment, used: Rect[]) {
  for (const [id, title, dx = 16, dy = -6] of s.cities || []) {
    const p = repo.prov[id],
      { x, y } = project(camera, p[1], p[2]),
      text = title || repo.city(id),
      w = Math.min(width(text, 27, 700), 460),
      dot = { x: x - 11, y: y - 11, w: 22, h: 22 }
    if (!fits(dot, used)) continue
    const position = [
      [dx, dy],
      [-dx, dy],
      [-w / 2, -32],
      [-w / 2, 32],
    ]
      .map(([a, b], j) => ({ x: x + a - (j < 2 && a < 0 ? w : 0), y: y + b - 17, w, h: 34 }))
      .find((r) => fits(r, used))
    if (!position) continue
    used.push(dot, position)
    const k = repo.codes[(m.t < 0.5 ? m.left : m.right).controller[id]],
      age = ((m.clock - repo.clock[i]) / (repo.clock[s.to - 1] - repo.clock[first])) * s.seconds
    if (
      i > first &&
      age < 1.2 &&
      repo.has(i - 1) &&
      repo.at(repo.clock[i - 1])!.left.controller[id] !== m.left.controller[id]
    ) {
      ctx.save()
      ctx.globalAlpha = 1 - age / 1.2
      circle(x, y, 13 + age * 45, paper, 5)
      ctx.restore()
    }
    circle(x, y, 11, paper)
    circle(x, y, 9, ink)
    circle(x, y, 6, s.legend[k] ? color(k) : paper)
    label(text, position.x, position.y + 17, 27, 700, 'left', 460, 6)
  }
}
function territory(snap: Snapshot, side: FrontSpec['sides'][number]) {
  const { w, ids } = repo.raster,
    sideOf = (tag: string) => snap.data.nations[tag]?.[0] ?? tag,
    codes = side.codes ?? [sideOf(side.tag)]
  return (x: number, y: number) => {
    const col = (Math.floor(x) + w) % w,
      id = ids[Math.floor(y) * w + col]
    return codes.includes(sideOf(repo.codes[snap.controller[id]]))
  }
}
// Pick a small offset on friendly ground once per save. Sampling in a fixed
// scale keeps the choice stable while the camera zooms or pans past a city.
const offsets = new Map<number, { x: number; y: number }[]>()
function onSide(s: Shot, index: number) {
  const cached = offsets.get(index)
  if (cached) return cached
  const m = repo.at(repo.clock[index])!,
    snap = m.left,
    summary = frontSummary(repo, m, s.front!),
    z = (s.view[2] + (s.end ?? s.view)[2]) / 2
  const result =
    summary?.sides.map(({ x, y }, j) => {
      const owns = territory(snap, s.front!.sides[j]),
        friendly = (dx: number, dy: number) => owns(x + dx / z, y + dy / z)
      let best = { x: 0, y: 0 },
        cost = Infinity
      for (let dx = -180; dx <= 180; dx += 30)
        for (let dy = -180; dy <= 180; dy += 30) {
          let score = dx * dx + dy * dy
          if (score >= cost || !friendly(dx, dy)) continue
          for (const u of [-70, 0, 70])
            for (const v of [-20, 18]) if (!friendly(dx + u, dy + v)) score += 6000
          if (score < cost) {
            best = { x: dx / z, y: dy / z }
            cost = score
          }
        }
      return best
    }) ?? []
  offsets.set(index, result)
  return result
}
// Keep a stable footprint as the digits change. A nearest free rectangle either
// touches an obstacle or stays on the anchor's horizontal or vertical axis.
function putStrength(
  cx: number,
  cy: number,
  used: Rect[],
  prev?: Rect,
  friendly?: (x: number, y: number) => boolean,
) {
  const w = 220,
    h = 78,
    gap = 10,
    x = clamp(cx - w / 2, margin, W - margin - w),
    y = clamp(cy - h / 2, margin, H - margin - h),
    xs = [x, prev?.x ?? x, ...used.flatMap((r) => [r.x - gap - w, r.x + r.w + gap])],
    ys = [y, prev?.y ?? y, ...used.flatMap((r) => [r.y - gap - h, r.y + r.h + gap])]
  if (friendly) {
    for (const delta of [-180, -90, 90, 180]) xs.push(x + delta)
    for (const delta of [-100, 100]) ys.push(y + delta)
  }
  let best: Rect | undefined,
    cost = Infinity
  for (const a of xs)
    for (const b of ys) {
      const d = (a - x) ** 2 + (b - y) ** 2 + (prev ? 0.65 * ((a - prev.x) ** 2 + (b - prev.y) ** 2) : 0)
      if (d >= cost) continue
      const r = { x: a, y: b, w, h }
      if (!fits(r, used, gap - 0.01)) continue
      const score = d + (friendly && !friendly(a + w / 2, b + h / 2) ? 180 ** 2 : 0)
      if (score >= cost) continue
      best = r
      cost = score
    }
  return best
}
// Advance the desired position independently of collision correction. Otherwise
// a city can pin a moving number to the wrong side of the front indefinitely.
let previous: { desired: Rect; actual: Rect }[] = []
function drawStrength(s: Shot, { sides }: Summary, camera: View, used: Rect[], i: number, t: number) {
  const fps = plan.fps ?? 24,
    placed: typeof previous = []
  const a = onSide(s, i),
    b = t > 0 ? onSide(s, i + 1) : a,
    anchors = sides.map((side, j) => {
      const from = a[j],
        to = b[j] ?? from
      return project(camera, side.x + lerp(from.x, to.x, t), side.y + lerp(from.y, to.y, t))
    })
  const snap = repo.at(repo.clock[t < 0.5 ? i : i + 1])!.left
  for (const [j, side] of sides.entries()) {
    const { x, y } = anchors[j],
      other = anchors[1 - j],
      dx = x - other.x,
      dy = y - other.y,
      d = Math.max(Math.abs(dx) / 248, Math.abs(dy) / 116),
      offset = d > 0 ? Math.max(0, (1 / d - 1) / 2) : 0,
      owns = territory(snap, s.front!.sides[j]),
      target = putStrength(x + dx * offset, y + dy * offset, used, undefined, (px, py) =>
        owns(camera[0] + (px - W / 2) / camera[2], camera[1] + (py - H / 2) / camera[2]),
      ),
      prev = previous[j]?.desired
    if (!target) continue
    const f = prev
        ? Math.min(1 - Math.exp(-5 / fps), 800 / (fps * Math.hypot(target.x - prev.x, target.y - prev.y)))
        : 1,
      desired = prev ? { ...target, x: lerp(prev.x, target.x, f), y: lerp(prev.y, target.y, f) } : target,
      r = putStrength(desired.x + target.w / 2, desired.y + target.h / 2, used, previous[j]?.actual) ?? target
    placed[j] = { desired, actual: r }
    used.push(r)
    const mid = r.x + r.w / 2,
      count = fmt(side.men),
      left = mid - Math.min(r.w, width(count, 39, 800) + 44) / 2
    label(side.label, mid, r.y + 18, 25, 700, 'center', r.w - 6, 6)
    symbol(metrics[0][2], left + 18, r.y + 55, 37, color(side.tag), true)
    label(count, left + 44, r.y + 56, 39, 800, 'left', r.w - 44, 8)
  }
  previous = placed
}
function cameraAt(s: Shot, t: number) {
  let prev = 0,
    a = s.view
  const frames: [number, View][] = [...(s.camera || []), [1, s.end ?? s.view]]
  for (const [until, b] of frames) {
    if (t <= until) return a.map((v, i) => lerp(v, b[i], smooth((t - prev) / (until - prev)))) as View
    a = b
    prev = until
  }
  return a
}
const ship = new Path2D(signs.ship)
let events: ReturnType<typeof incidents> = []
function drawEvents(s: Shot, cam: View, m: Moment, sec: number, used: Rect[]) {
  // Reserve all actual battle locations first. An earlier caption must
  // never be covered by a later symbol in a simultaneous land/sea battle.
  const visible: string[] = []
  const active = []
  for (const { spec, e, start, until } of events) {
    if (sec < start || sec >= until || m.left.i + 1 < e.frame) continue
    const { id, next, mix, sign, lines } = incidentText(repo, m, e, spec, s.legend)
    const a = repo.prov[id],
      b = repo.prov[next],
      { x, y } = project(cam, lerp(a[1], b[1], mix), lerp(a[2], b[2], mix)),
      sea = sign === 'battle',
      color = sea ? '#123e5b' : '#751f1b',
      radius = sea ? 22 : 27
    if (x < radius || x > W - radius || y < radius || y > H - radius) continue
    const dot = { x: x - radius, y: y - radius, w: radius * 2, h: radius * 2 }
    if (!fits(dot, used, 0)) continue
    used.push(dot)
    active.push({ x, y, spec, start, until, color, lines, sea, radius })
  }
  for (const { x, y, spec, start, until, color, lines, sea, radius } of active) {
    const w = 366,
      h = 100
    const shifts = [
      spec.offset ?? [54, -60],
      [54, -60],
      [-54 - w, -60],
      [54, 8],
      [-54 - w, 8],
      [-w / 2, -152],
      [-w / 2, 52],
      [54, -158],
      [-54 - w, -158],
    ]
    const rect = shifts
      .map(([u, v]) => ({ x: clamp(x + u, 24, W - w - 24), y: clamp(y + v, 24, H - h - 24), w, h }))
      .find((r) => fits(r, used))
    if (!rect) continue
    used.push(rect)
    if (Math.min(sec - start, until - sec) >= 0.125) visible.push(spec.key)
    ctx.save()
    ctx.globalAlpha = clamp(Math.min(sec - start, until - sec) * 4, 0, 1)
    const mid = rect.x + w / 2,
      nearX = clamp(x, rect.x + 8, rect.x + w - 8),
      nearY = clamp(y, rect.y + 8, rect.y + h - 8)
    const angle = Math.atan2(nearY - y, nearX - x)
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(x + radius * Math.cos(angle), y + radius * Math.sin(angle))
    ctx.lineTo(nearX, nearY)
    for (const c of [paper, color]) {
      ctx.lineWidth = c === paper ? 6 : 2
      ctx.strokeStyle = c
      ctx.stroke()
    }
    if (sea) symbol(ship, x, y + 1, 42, color, true)
    else {
      circle(x, y, radius, paper, 8)
      ctx.setLineDash([10, 6])
      ctx.lineDashOffset = -sec * 11
      circle(x, y, radius, color, 4.5)
      ctx.setLineDash([])
    }
    for (const [i, text] of lines.entries())
      if (text)
        label(
          text,
          mid,
          rect.y + 15 + 34 * i,
          i === 0 ? 29 : 27,
          i === 0 ? 800 : 650,
          'center',
          w - 10,
          7,
          sans,
          i === 0 ? color : ink,
        )
    ctx.restore()
  }
  return visible
}
function labels(s: Shot, cam: View, i: number, moment: Moment, t: number) {
  const used: Rect[] = [],
    summary = s.front && frontSummary(repo, moment, s.front)
  dateAndLegend(s, moment.clock, used)
  if (s.plot?.length) chart(s, i, moment, used)
  if (summary) comparison(summary, used)
  caption(s, t, used)
  const visible = drawEvents(s, cam, moment, t * s.seconds, used)
  return { used, summary, visible }
}

// Run the identical overlay layout without a map pass or video encoder.
// Intervals use local frame indices, with an exclusive end, just like cuts.
export async function audit(index: number, count: number) {
  const s = plan.shots[index]
  if (!s.events?.length) return []
  await prepare(s)
  const ranges = new Map(events.map(({ spec }) => [spec.key, [] as [number, number][]]))
  for (let j = 0; j < count; j++) {
    const t = j / (count - 1),
      sec = t * s.seconds
    if (!events.some((e) => sec >= e.start && sec < e.until)) continue
    const clock = clockAt(s, t),
      i = locate(repo.clock, clock)
    await Promise.all([repo.fetch(i), repo.fetch(i + 1)])
    const { visible } = labels(s, cameraAt(s, t), i, repo.at(clock)!, t)
    for (const key of visible) {
      const spans = ranges.get(key)!,
        last = spans.at(-1)
      if (last?.[1] === j) last[1]++
      else spans.push([j, j + 1])
    }
  }
  return [...ranges].map(([key, spans]) => ({
    key,
    spans,
    frames: spans.reduce((n, [a, b]) => n + b - a, 0),
  }))
}
async function draw(index: number, t: number) {
  const s = plan.shots[index],
    clock = clockAt(s, t),
    i = locate(repo.clock, clock)
  await Promise.all([repo.fetch(i), repo.fetchWindow(i)])
  const moment = repo.at(clock)!,
    cam = cameraAt(s, t)
  ground.paint(moment, { x: cam[0], y: cam[1], scale: cam[2] }, W, H, options, { kind: 'summary' }, -1, 1)
  if (ground.gl.isContextLost()) throw Error('WebGL context lost')
  ctx.drawImage(atlas, 0, 0)
  if (options.relief) drawRivers(ctx, repo, { x: cam[0], y: cam[1], scale: cam[2] }, W, H, true)
  const shade = ctx.createRadialGradient(960, 540, 330, 960, 540, 1150)
  shade.addColorStop(0, '#37251000')
  shade.addColorStop(1, '#37251043')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, W, H)
  const { used, summary } = labels(s, cam, i, moment, t)
  drawCities(s, cam, i, moment, used)
  if (summary) drawStrength(s, summary, cam, used, i, moment.t)
  else previous = []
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
