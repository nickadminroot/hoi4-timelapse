import '../src/fonts'
import {
  chartAxis,
  chartLines,
  chartScale,
  chartWindow,
  valueTicks,
  type ChartScale,
} from '../src/chartWindow'
import {
  Replay,
  DEFAULT_OPTIONS,
  clamp,
  dateLabel,
  fmt,
  abbreviated,
  lerp,
  locate,
  type Campaign,
  type Dict,
  type Moment,
  type Options,
  type Snapshot,
} from '../src/data'
import { incidents, incidentBadge, shotTime, type Feature } from './events'
import { eventPulse } from '../src/eventPulse'
import { cityBadge, drawBadge, layoutBadge } from '../src/eventBadge'
import { drawRivers } from '../src/rivers'
import { frontCenter, visibleSection } from '../src/overlay'
import { locateFigure } from '../src/paper'
import { motionWindow, trajectory, type Pose } from '../src/paperMotion'
import { captures } from '../src/captures'
import { Ground } from '../src/renderer'
import { hex, pigment } from '../src/style'
import { signs } from '../src/symbols'
import { type FilmSide, type FrontSpec, filmDisplay, frontSummary } from './fronts'
import { advantage, chartLabel, frontNumber, rowLabel, rowSign } from '../src/frontDisplay'
import { defaultCurves, curveTitles, triple } from '../src/losses'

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
  plotScale?: Partial<ChartScale>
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
// Decode the replay's own flags before drawing. Preview, audit and export
// must agree even for the very first frame of a shot.
const flags = new Map<string, HTMLImageElement>()
const flagAt = (m: Moment) => (tag: string) => flags.get(repo.flag(tag, m.left) ?? '')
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
  flags.clear()
  if (p.shots.some((s) => s.events?.length || s.cities?.length)) {
    await Promise.all(
      [...new Set(Object.values(repo.flags.flags ?? {}))].map(async (src) => {
        const im = new Image()
        im.src = src
        await im.decode().catch(() => {})
        if (im.naturalWidth) flags.set(src, im)
      }),
    )
  }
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
const silhouettes = new Map(Object.entries(signs).map(([k, path]) => [k, new Path2D(path)]))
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
const tint = (k: string, snap?: Snapshot) =>
  plan.colors?.[k] ? parseInt(plan.colors[k].replace('#', ''), 16) : pigment(repo, k, snap)
const color = (k: string) => hex(options.paperColors?.[k] ?? tint(k))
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
type Plot = { scale: ChartScale; rows: { values: (number | null)[] }[]; first: number }
function history(s: Shot, count: number, options?: Partial<ChartScale>): Plot {
  const scale = chartScale(options)
  // Include the save immediately before the visible edge for interpolation.
  const first = scale.mode === 'absolute' ? 0 : locate(repo.clock, repo.clock[s.from - 1] - 24 * scale.days)
  return { scale, first, rows: Array.from({ length: count }, () => ({ values: Array(s.to).fill(null) })) }
}
let regional: Plot | undefined
type Trend = Plot & { key: string }
let trends: Trend[] = []
async function prepare(s: Shot) {
  options.paperColors = { '*': 0xe3d9bb }
  events = incidents(repo, s, (t) => clockAt(s, t))
  anchors.clear()
  taken.clear()
  captions = (s.notes ?? []).map(([start, , text]) => ({ start, lines: wrap(text, captionWidth) }))
  regional = s.plot?.length ? history(s, s.plot.length, s.plotScale) : undefined
  trends = []
  if (s.front && s.front.chart !== false && (!s.plot?.length || s.front.chart)) {
    const { chart } = filmDisplay(repo, s.front)
    const formation = Math.min(
      ...s.front.tracks.map((track) => repo.series.fronts[track]?.points[0]?.[0] ?? s.from),
    )
    for (const key of chart === triple ? defaultCurves : [chart]) {
      const trend = { ...history(s, 2, s.front.chartScale), key }
      trend.first = Math.max(trend.first, formation - 1)
      trends.push(trend)
    }
  }
  const trend = trends[0]
  if (s.cities?.length || trend || regional) {
    const ids = (s.cities ?? []).map(([id]) => id)
    let prior: Snapshot | undefined
    const first = Math.min(s.from - 1, regional?.first ?? Infinity, trend?.first ?? Infinity)
    for (let n = first; n < s.to; n++) {
      await repo.fetch(n)
      const moment = repo.at(repo.clock[n])!,
        snap = moment.left
      if (trend && s.front && n >= trend.first) {
        const sample = frontSummary(repo, moment, s.front)
        for (const plot of trends)
          for (const [i, row] of plot.rows.entries())
            row.values[n] = sample?.sides[i].values[plot.key] ?? null
      }
      if (regional && n >= regional.first) {
        const totals = measure(s, snap)
        for (const [i, row] of regional.rows.entries()) row.values[n] = totals[i]
      }
      if (n < s.from - 1) continue
      if (prior && ids.length)
        for (const id of captures(repo, prior, snap, ids)) {
          if (!taken.has(id)) taken.set(id, [])
          taken.get(id)!.push({
            i: n,
            sec: shotTime(repo, s, (t) => clockAt(s, t), n + 1),
            tag: repo.codes[snap.controller[id]],
          })
        }
      prior = snap
    }
  }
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
function drawPlot(
  series: Plot,
  m: Moment,
  colors: string[],
  l: number,
  r: number,
  top: number,
  bottom: number,
  current?: (number | null)[],
  spark = false,
) {
  const { rows, scale } = series,
    range = chartWindow(repo.clock, rows, scale, m.clock),
    { lines, lo, hi, none, marks } = chartLines(repo, rows, scale, range, current)
  const start = spark ? l : l + 68
  const { x } = chartAxis(range, start, r)
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top)
  if (!none) {
    for (const tick of valueTicks(lo, hi, 2.5)) {
      box(start, y(tick.value), r - start, 1.2, '#54483644')
      if (!spark) label(tick.label, start - 8, y(tick.value), 17, 500, 'right', 60, 0, sans, muted)
    }
    for (const t of marks) box(x(t), top, 1.5, bottom - top, '#99401f77')
    for (const [j, { segments, end }] of lines.entries()) {
      const shade = colors[j]
      ctx.beginPath()
      for (const segment of segments) {
        for (const [i, [t, v]] of segment.entries()) {
          if (i) ctx.lineTo(x(t), y(v))
          else ctx.moveTo(x(t), y(v))
        }
      }
      ctx.lineJoin = 'round'
      ctx.lineWidth = spark ? 2.75 : 4
      ctx.strokeStyle = shade
      ctx.stroke()
      for (const s of segments) if (s.length === 1) circle(x(s[0][0]), y(s[0][1]), 3, shade)
      if (end != null) circle(x(range.b), y(end), spark ? 3.5 : 5, shade)
    }
  }
  if (spark) return lines
  label(dateLabel(repo.date(range.a), 'short'), start, bottom + 18, 17, 500, 'left', 143, 0, sans, muted)
  if (range.b > range.a)
    label(dateLabel(repo.date(range.b), 'short'), r, bottom + 18, 17, 500, 'right', 143, 0, sans, muted)
  return lines
}
function chart(s: Shot, m: Moment, used: Rect[]) {
  const series = s.plot!,
    h = 205 + series.length * 30,
    x = margin,
    y = H - margin - h,
    bottom = y + 161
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
  const lines = drawPlot(regional!, m, series.map(color), x + 20, x + panelWidth - 20, y + 83, bottom)
  for (const [j, k] of series.entries()) {
    const v = lines[j].end
    const yy = bottom + 47 + j * 30
    box(x + 20, yy - 4, 26, 8, color(k))
    label(s.legend[k], x + 56, yy, 24, 550, 'left', 282)
    label(fmt(v, v != null && v < 10 ? 1 : 0), x + panelWidth - 20, yy, 26, 700, 'right', 78)
  }
}
type Summary = NonNullable<ReturnType<typeof frontSummary>>
const amount = (side: FilmSide, key: string) =>
  frontNumber(key, side.values[key], (side.values.estimated_losses ?? 0) > 0)
function frontColor(side: FilmSide, m: Moment) {
  const code = side.camp && !plan.colors?.[side.tag] ? side.camp : side.tag
  return hex(tint(code, m.left))
}
function frontChart(sides: Summary['sides'], m: Moment, l: number, r: number, y: number) {
  const trend = trends[0]
  if (!trend) return
  const { key } = trend
  box(l, y - 21, r - l, 1, '#54483644')
  if (trends.length === 3) {
    const w = (r - l - 32) / 3,
      colors = sides.map((side) => frontColor(side, m))
    label('Накопленные потери', (l + r) / 2, y, 20, 650, 'center', r - l, 0, sans, muted)
    for (const [i, plot] of trends.entries()) {
      const x = l + i * (w + 16),
        values = sides.map((side) => side.values[plot.key])
      label(curveTitles[i], x + w / 2, y + 25, 17, 600, 'center', w, 0, sans, muted)
      drawPlot(plot, m, colors, x + 3, x + w - 3, y + 43, y + 98, values, true)
      for (const [j, v] of values.entries()) {
        const center = x + w * (j ? 0.76 : 0.24)
        box(center - 14, y + 106, 28, 3, colors[j])
        label(v == null ? '—' : abbreviated(v), center, y + 122, 18, 700, 'center', w / 2 - 2)
      }
    }
    return
  }
  label(chartLabel(key), (l + r) / 2, y, 21, 550, 'center', r - l - 201, 0, sans, muted)
  for (const [j, side] of sides.entries()) {
    label(amount(side, key), j ? r : l, y, 23, 700, j ? 'right' : 'left', 96)
    box(j ? r - 23 : l, y + 15, 23, 4, frontColor(side, m))
  }
  drawPlot(
    trend,
    m,
    sides.map((side) => frontColor(side, m)),
    l,
    r,
    y + 26,
    y + 98,
    sides.map((side) => side.values[key]),
  )
}
function comparison({ title, sides }: Summary, spec: FrontSpec, m: Moment, used: Rect[]) {
  const [a, b] = sides,
    { primary, rows } = filmDisplay(repo, spec)
  const x = W - margin - panelWidth,
    y = margin,
    l = x + 20,
    r = x + panelWidth - 20,
    mid = (l + r) / 2,
    left = frontColor(a, m),
    right = frontColor(b, m),
    h = 139 + rows.length * 43
  diagram(used, x, y, h + (trends.length ? 162 : 0), title)
  box(l, y + 54, 18, 18, left)
  box(r - 18, y + 54, 18, 18, right)
  label(a.label, l + 26, y + 64, 24, 700, 'left', mid - l - 31)
  label(b.label, r - 26, y + 64, 24, 700, 'right', r - mid - 31)
  for (const [j, key] of [primary, ...rows].entries()) {
    const name = rowLabel(key),
      icon = silhouettes.get(rowSign(key))!,
      cy = y + 101 + 43 * j,
      textWidth = Math.min(167, width(name, 21, 550)),
      start = mid - (textWidth + 30) / 2
    label(amount(a, key), l, cy, j ? 25 : 30, 700, 'left', start - l - 6)
    label(amount(b, key), r, cy, j ? 25 : 30, 700, 'right', start - l - 6)
    symbol(icon, start + 12, cy, 24, muted)
    label(name, start + 30, cy, 21, 550, 'left', textWidth, 0, sans, muted)
    const share = advantage(key, a.values[key], b.values[key])
    if (share == null) {
      box(l, cy + 18, r - l, 3, '#54483644')
      continue
    }
    const split = l + (r - l) * share
    box(l, cy + 17, Math.max(0, split - l - (share < 1 ? 1.5 : 0)), j ? 4 : 6, left)
    box(r, cy + 17, -Math.max(0, r - split - (share > 0 ? 1.5 : 0)), j ? 4 : 6, right)
  }
  frontChart(sides, m, l, r, y + h + 15)
}
// Only add independent sides controlling land in this view. Keep the script's
// names and order, and avoid repeating an alliance for each of its members.
function localLegend(s: Shot, snap: Snapshot, [cx, cy, scale]: View) {
  const local = snap.localSides
  if (!local?.size) return []
  const visible = new Set<string>()
  for (const [id, x, y] of repo.atlas.provinces) {
    if (Math.abs(y - cy) * scale > H / 2) continue
    const dx = x - cx
    if (Math.abs(dx - Math.round(dx / repo.raster.w) * repo.raster.w) * scale > W / 2) continue
    const tag = repo.codes[snap.controller[id]],
      side = local.get(tag)
    if (side && !(side in s.legend) && !(tag in s.legend)) visible.add(side)
  }
  return [...visible].sort().map((side) => [side, repo.name(side, snap)])
}
function dateAndLegend(s: Shot, m: Moment, cam: View, used: Rect[]) {
  const date = dateLabel(repo.date(m.clock))
  label(date, margin, margin + 26, 54, 700, 'left', 470, 8, serif)
  used.push({ x: margin, y: margin - 5, w: 430, h: 60 })
  const entries = [...Object.entries(s.legend), ...localLegend(s, m.left, cam)]
  for (const [j, [k, text]] of entries.entries()) {
    const y = margin + 86 + 36 * j
    if (!(k in s.legend) && y + 20 > H - margin - (s.plot?.length ? 205 + 30 * s.plot.length : 0)) break
    box(margin, y - 13, 34, 24, paper)
    box(margin + 2, y - 11, 30, 20, ink)
    box(margin + 3, y - 10, 28, 18, hex(tint(k, m.left)))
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
    measure = (str: string) => width(str, 34, 690)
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
  const index = captions.findLastIndex((n) => n.start <= t),
    note = captions[index]
  if (!note) return
  const { lines } = note,
    left = margin + (s.plot?.length ? panelWidth + 48 : 0)
  // Brief dip below the edge of the map at a change of commentary.
  const age = (t - note.start) * s.seconds,
    leftFor = ((captions[index + 1]?.start ?? 1) - t) * s.seconds
  const visible = smooth(clamp(Math.min(age, leftFor) / 0.16, 0, 1))
  ctx.save()
  ctx.globalAlpha = visible
  for (const [j, line] of lines.entries()) {
    const y = H - 32 - (lines.length - 1 - j) * 41,
      w = Math.min(captionWidth, width(line, 34, 690)) + 10
    label(line, left, y + (1 - visible) * 40, 34, 690, 'left', captionWidth, 4)
    used.push({ x: left - 5, y: y - 20, w, h: 40 })
  }
  ctx.restore()
}
function project(camera: View, x: number, y: number) {
  return { x: W / 2 + (x - camera[0]) * camera[2], y: H / 2 + (y - camera[1]) * camera[2] }
}
const taken = new Map<number, { i: number; sec: number; tag: string }[]>()
function drawCities(s: Shot, camera: View, i: number, m: Moment, used: Rect[], sec: number) {
  for (const [id, title, dx = 16, dy = -6] of s.cities || []) {
    const p = repo.prov[id],
      { x, y } = project(camera, p[1], p[2]),
      text = title || repo.city(id),
      w = Math.min(width(text, 27, 700), 460),
      dot = { x: x - 11, y: y - 11, w: 22, h: 22 }
    if (!fits(dot, used)) continue
    const change = taken.get(id)?.findLast((item) => item.i <= i)
    if (change && sec - change.sec < 2.25) {
      const age = sec - change.sec,
        scale = H / 992,
        site = { x, y }
      const badge = cityBadge(text, change.tag, s.legend[change.tag] || repo.name(change.tag, m.left))
      const pulse = eventPulse(age, 2.25 - age, -Infinity)
      const corner = (b: Rect) => ({ ...b, x: b.x - b.w / 2, y: b.y - b.h / 2 })
      used.push(dot)
      const placed = layoutBadge(ctx, site, badge, pulse, scale, W, (b) => fits(corner(b), used, 4), sec)
      if (placed) used.push(corner(placed.box))
      drawBadge(ctx, site, badge.icon, pulse, scale, flagAt(m), placed)
      continue
    }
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
    const k = repo.codes[(m.t < 0.5 ? m.left : m.right).controller[id]]
    circle(x, y, 11, paper)
    circle(x, y, 9, ink)
    circle(x, y, 6, s.legend[k] ? color(k) : paper)
    label(text, position.x, position.y + 17, 27, 700, 'left', 460, 6)
  }
}
// Fit a footprint once per observation, independently of temporary events,
// the camera at the current frame and the order of rendering. For a combined
// front show the aggregate on its largest section or by the author's anchor.
const anchors = new Map<number, Pose[]>()
function positions(s: Shot, snap: Snapshot) {
  const hit = anchors.get(snap.i)
  if (hit) return hit
  const spec = s.front!,
    summary = frontSummary(repo, repo.at(repo.clock[snap.i])!, spec),
    [cx, cy, z] = cameraAt(s, shotTime(repo, s, (t) => clockAt(s, t), snap.i + 1) / s.seconds)
  const tracks = spec.tracks.flatMap((k) => snap.tracks.get(k) ?? []).sort((a, b) => b.length - a.length)
  const codes = spec.sides.map((d) => d.codes ?? [snap.data.nations[d.tag]?.[0] ?? d.tag])
  const candidates = tracks.filter(
    (f) =>
      f.edges.length &&
      ((codes[0].includes(f.a) && codes[1].includes(f.b)) ||
        (codes[0].includes(f.b) && codes[1].includes(f.a))),
  )
  const sections = candidates.map((f) => visibleSection(repo, f, { x: cx, y: cy, scale: z }, W, H))
  const major =
    sections.find((f) => {
      const g = frontCenter(repo, f),
        point = project([cx, cy, z], g.x, g.y)
      return point.x > 120 && point.x < W - 120 && point.y > 120 && point.y < H - 120
    }) ?? sections[0]
  const result =
    summary?.sides.map((side, j) => {
      const a = spec.sides[j]
      let x = side.x,
        y = side.y,
        angle = 0,
        normal = 0,
        size = 32
      if (major) {
        const g = frontCenter(repo, major),
          code = codes[j].includes(major.a) ? major.a : major.b
        const fit = locateFigure(repo, snap, major, g, code, z, 9)
        angle = fit.angle
        size = clamp(fit.size, 22, 36)
        if (!a.near) {
          x = fit.x
          y = fit.y
        }
        normal = Math.sign((y - g.y) * Math.cos(angle) - (x - g.x) * Math.sin(angle))
      }
      return { x, y, angle, size, normal, stretch: 1 }
    }) ?? []
  anchors.set(snap.i, result)
  return result
}
function drawStrength(s: Shot, { sides }: Summary, camera: View, used: Rect[], m: Moment) {
  const frames = motionWindow(repo, m).map((snap) => snap && positions(s, snap))
  for (const [j, side] of sides.entries()) {
    // Work in screen pixels for the path's clearance around a split.
    const samples = frames.map((pair) => {
      const pose = pair?.[j]
      if (!pose) return
      return { ...pose, ...project(camera, pose.x, pose.y) }
    })
    if (!samples[3] && !samples[4]) continue
    const { x, y, angle, size } = trajectory(samples, repo.clock, m, repo.raster.w * camera[2])
    const u = Math.cos(angle),
      v = Math.sin(angle),
      length = size * 5.5,
      height = size * 1.16,
      w = Math.abs(u) * length + Math.abs(v) * height,
      h = Math.abs(u) * height + Math.abs(v) * length
    // Keep the footprint stable across a change in the number of digits.
    const r = {
      x: clamp(x - w / 2, margin, W - margin - w),
      y: clamp(y - h / 2, margin, H - margin - h),
      w,
      h,
    }
    if (!fits(r, used, 2)) continue
    used.push(r)
    ctx.save()
    ctx.translate(r.x + w / 2, r.y + h / 2)
    ctx.rotate(angle)
    ctx.scale((1.1 * size) / 32, size / 32)
    ctx.font = `620 32px ${sans}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = '#191510dc'
    ctx.shadowBlur = size * 0.15
    ctx.shadowOffsetY = size * 0.065
    ctx.fillStyle = '#fffef8'
    ctx.fillText(fmt(side.men).replace(/[\u202f\u00a0 ](?=\d{3})/g, '.'), 0, 0)
    ctx.restore()
  }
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
let events: ReturnType<typeof incidents> = []
function drawEvents(s: Shot, cam: View, m: Moment, sec: number, used: Rect[], fixed: Rect[]) {
  const scale = H / 992
  const corner = (b: Rect) => ({ ...b, x: b.x - b.w / 2, y: b.y - b.h / 2 })
  const visible: string[] = []
  const active = []
  const sites: Rect[] = []
  const latest = new Map<Rect, (typeof events)[number]>()
  // Reserve all battle locations before placing any captions.
  for (const event of events) {
    const { spec, e, start, end, until } = event
    if (sec < start || sec >= until || m.left.i + 1 < e.frame) continue
    const info = incidentBadge(repo, m, e, spec)
    if (!info) continue
    const { id, badge } = info
    const a = repo.prov[id],
      point = project(cam, a[1], a[2]),
      dot = corner({ ...point, w: 32 * scale, h: 32 * scale })
    if (!fits(dot, fixed, 0)) continue
    // As in the player, consecutive battles at the same point share the
    // site but keep separate captions, including during the result hold.
    const site = sites.find((b) => Math.abs(dot.x - b.x) < 1 && Math.abs(dot.y - b.y) < 1) ?? dot
    if (site === dot) sites.push(site)
    if (start > (latest.get(site)?.start ?? -Infinity)) latest.set(site, event)
    const closing = e.episode!.end ? sec - end : -Infinity
    const opening = !e.episode!.end || s.seconds - end < 2.4 ? 2.75 : undefined
    const pulse = eventPulse(sec - start, Math.min(until, s.seconds) - sec, closing, opening)
    active.push({ point, event, pulse, site, badge })
  }
  used.push(...sites)
  for (const { point, event, pulse, badge, site } of active) {
    if (event !== latest.get(site)) pulse.ring = 0
    const label = layoutBadge(
      ctx,
      point,
      badge,
      pulse,
      scale,
      W,
      (b) => fits(corner(b), used, 5),
      sec,
      event.placement,
      event.spec.offset,
    )
    event.placement = label?.placement
    if (label) {
      used.push(corner(label.box))
      if (!label.small && pulse.body >= 0.5) visible.push(event.spec.key)
    }
    drawBadge(ctx, point, badge.icon, pulse, scale, flagAt(m), label)
  }
  return visible
}
function labels(s: Shot, cam: View, moment: Moment, t: number) {
  const used: Rect[] = [],
    summary = s.front && frontSummary(repo, moment, s.front)
  dateAndLegend(s, moment, cam, used)
  if (s.plot?.length) chart(s, moment, used)
  if (summary) comparison(summary, s.front!, moment, used)
  caption(s, t, used)
  const protectedAreas = used.slice()
  if (summary) drawStrength(s, summary, cam, used, moment)
  const visible = drawEvents(s, cam, moment, t * s.seconds, used, protectedAreas)
  return { used, visible }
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
    await Promise.all([repo.fetch(i), repo.fetchWindow(i)])
    const { visible } = labels(s, cameraAt(s, t), repo.at(clock)!, t)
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
  for (const k of Object.keys(s.legend)) options.paperColors![k] = tint(k, moment.left)
  for (const side of moment.left.localSides?.values() ?? []) {
    if (plan.colors?.[side]) options.paperColors![side] = tint(side, moment.left)
  }
  ground.paint(moment, { x: cam[0], y: cam[1], scale: cam[2] }, W, H, options, { kind: 'summary' }, -1, 1)
  if (ground.gl.isContextLost()) throw Error('WebGL context lost')
  ctx.drawImage(atlas, 0, 0)
  if (options.relief) drawRivers(ctx, repo, { x: cam[0], y: cam[1], scale: cam[2] }, W, H, true)
  const shade = ctx.createRadialGradient(960, 540, 330, 960, 540, 1150)
  shade.addColorStop(0, '#37251000')
  shade.addColorStop(1, '#37251043')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, W, H)
  const { used } = labels(s, cam, moment, t)
  drawCities(s, cam, i, moment, used, t * s.seconds)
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
