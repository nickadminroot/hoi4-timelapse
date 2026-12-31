import { drawRoster, rosterPages } from './roster'
import { localFlags, mapPalette } from './warMap'
import { nv12Reader } from './nv12'
import { language, msg } from '../src/i18n'
import { loadFonts } from '../src/fonts'
import { campCodes } from '../src/camps'
import { comparisonSides, Finale, type Totals } from './finale'
import { paperSize, type Sheet } from './sheets'
import { drawStaticFront, frontSheets, staticFrontSize } from './staticFront'
import {
  historyAt,
  finish,
  type History as FrontHistory,
  mapWidth,
  mapHeight,
  theatre,
  participants,
  type FrontPage,
} from './frontHistory'
import type { FrontFrame } from './frontPage'
import { incidents as pockets, positions as contactPositions } from './staticFrontData'
import { contactCounts } from './frontContacts'
import { chartScale, type ChartScale } from '../src/chartWindow'
import {
  Replay,
  DEFAULT_OPTIONS,
  clamp,
  lerp,
  fmt,
  faction,
  locate,
  type Campaign,
  type Moment,
  type Options,
  type Snapshot,
} from '../src/data'
import { incidentBadge, freeCaption, observedLosses, withPockets, type PocketArmor } from './events'
import { eventPulse, placeEvent, type Point, type Box } from '../src/eventPulse'
import { cityBadge, drawBadge, layoutBadge } from '../src/eventBadge'
import { drawRivers } from '../src/rivers'
import { frontCenter, visibleSection, Overlay, type Mark } from '../src/overlay'
import { locateFigure } from '../src/paper'
import { motionWindow, planTilts, trajectory, type Pose } from '../src/paperMotion'
import { captures } from '../src/captures'
import { reconstruction, type Reconstruction } from './reconstruction'
import { Ground } from '../src/renderer'
import { drawIndustry } from '../src/industry'
import { hex, pigment } from '../src/style'
import { filmDisplay, frontSummary } from './fronts'
import { defaultCurves, triple } from '../src/losses'
import {
  europe,
  W,
  H,
  camera,
  column,
  insetSlots,
  type InsetSlot,
  insetAt,
  schedule,
  type Schedule,
  type Scene,
  type Plan,
  type City,
  type View,
} from './scene'
import { Sidebar, face, sans, printColor, type Summary, type Plot, type Trend } from './sidebar'

const options: Options = {
  ...DEFAULT_OPTIONS,
  theme: 'paper',
  lens: 'political',
  extra: [],
  frontScope: 'all',
}
const flags = new Map<string, HTMLImageElement>()
const flagAt = (m: Moment) => (tag: string) => flags.get(repo.flag(tag, m.left) ?? '')
let repo: Replay, scene: Scene, timeline: Schedule, sidebar: Sidebar, plan: Plan
let finale: Finale | undefined
let output: HTMLCanvasElement
let rosters: ReturnType<typeof rosterPages> = []
let main: MapLayer
let staging: Reconstruction | undefined
const layers = new Map<InsetSlot, MapLayer>()
// Keep cameras, collision tests and layout in 1920 × 1080 coordinates. Only
// the backing stores (including the WebGL viewport) use physical pixels.
let density = 1
function sizeCanvas(c: CanvasRenderingContext2D, w: number, h: number) {
  c.canvas.width = w * density
  c.canvas.height = h * density
  c.scale(density, density)
}
const video = document.createElement('canvas'),
  ctx = video.getContext('2d', { willReadFrequently: true })!
// Keep the WebGL drawing buffers independent. A small moving front in
// the Pacific must not invalidate the cached full-resolution view of Europe.
class MapLayer extends Overlay {
  readonly ground: Ground
  readonly callouts: (() => void)[] = []
  constructor(canvas: HTMLCanvasElement, w: number, h: number, ground?: Ground, motion?: Reconstruction) {
    super(canvas, repo, () => {})
    this.w = w
    this.h = h
    sizeCanvas(this.ctx, w, h)
    this.ground = ground ?? new Ground(document.createElement('canvas'), repo, true, motion)
  }
  begin(m: Moment, view: View, paint: boolean, track?: number[]) {
    this.cam = camera(view)
    this.marks = []
    this.callouts.length = 0
    if (!paint) return
    const { ground, ctx, w, h, cam } = this
    const selection = track == null ? { kind: 'summary' as const } : { kind: 'front' as const, track }
    ground.paint(m, cam, w, h, options, selection, -1, density)
    if (ground.gl.isContextLost()) throw Error('WebGL context lost')
    // Blur text on transparent pixels. Chrome can leave full-height streaks
    // at the bounds of a shadow group when blurring over a 4K WebGL bitmap.
    ctx.clearRect(0, 0, w, h)
    drawRivers(ctx, repo, cam, w, h, true)
  }
  compose() {
    // Reserve event sites and captions first, but paint them last. In Chromium,
    // drawing moving front figures and industry shadows over them can shift
    // even stationary glyphs and flags by several pixels between frames.
    for (const draw of this.callouts) draw()
    const { ctx, ground, w, h } = this
    ctx.save()
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'destination-over'
    ctx.drawImage(ground.canvas, 0, 0, w, h)
    ctx.restore()
  }
}

async function loadFlags() {
  flags.clear()
  await Promise.all(
    [...new Set(Object.values(repo.flags.flags ?? {}))].map(async (src) => {
      const im = new Image()
      im.src = src
      await im.decode().catch(() => {})
      if (im.naturalWidth) flags.set(src, im)
    }),
  )
}
let imageMode = false
let pocketArmor: Record<string, PocketArmor>
export async function open(c: Campaign, p: Plan, scale = 0, armor: Record<string, PocketArmor> = {}) {
  pocketArmor = armor
  imageMode = scale > 0
  if (language !== (p.language ?? 'ru')) throw Error('Unsupported language: ' + p.language)
  document.documentElement.lang = language
  plan = p
  density = scale || (p.resolution === '2160p' ? 2 : 1)
  output = video
  readFrame = undefined
  finale = undefined
  lens = undefined
  scene = p.scene
  options.industry = scene.industry ?? DEFAULT_OPTIONS.industry
  scene.title ??= msg.movieEurope
  anchors.clear()
  combinedTilts.clear()
  taken.clear()
  scene.view ??= europe
  const validView = (v: View) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && v[2] > 0
  if (
    !imageMode &&
    (!validView(scene.view) ||
      (scene.plotView && !validView(scene.plotView)) ||
      scene.insets?.some((s) => !validView(s.view)) ||
      'camera' in scene ||
      'end' in scene)
  )
    throw Error('Use one fixed view for Europe and insets for other theatres')
  const swatches: Record<string, number> = {}
  for (const [k, color] of Object.entries(p.colors ?? {})) {
    if (!/^#?[0-9a-fA-F]{6}$/.test(color)) throw Error('Bad color: ' + color)
    swatches[k] = parseInt(color.replace('#', ''), 16)
  }
  ink = (k, snap) => swatches[k] ?? pigment(repo, k, snap)
  repo = await Replay.load(c, new AbortController().signal)
  if (p.pocketEvents?.length) repo.meta.events = withPockets(repo.meta.events, p.pocketEvents)
  if (!imageMode) timeline = schedule(repo, scene)
  if (repo.meta.frames[scene.from - 1].run !== repo.meta.frames[scene.to - 1].run)
    throw Error('Timeline fork')
  if (!scene.legend) {
    if (repo.plan) {
      const sides = comparisonSides(p) ?? repo.plan.comparison ?? campCodes(repo.plan)
      scene.legend = Object.fromEntries(sides.map((code) => [code, repo.name(code)]))
    } else {
      const size = (k: string) => repo.atIndex(k, 'soldiers', scene.to - 1) ?? 0
      const ranked = (keys: string[]) =>
        keys
          .filter((k) => size(k) > 0)
          .sort((a, b) => size(b) - size(a))
          .slice(0, 3)
      const alliances = ranked(Object.keys(repo.meta.factions))
      const leaders = alliances.length ? alliances : ranked(repo.meta.tags.filter((k) => !faction(k)))
      scene.legend = Object.fromEntries(leaders.map((k) => [k, repo.name(k)]))
    }
  }
  if (imageMode) {
    await Promise.all([loadFlags(), repo.fetch(scene.to - 1)])
    return scene.title
  }
  const codes = Object.keys(scene.legend)
  if (!codes.length || codes.length > 4 || (scene.plot?.length ?? 0) > 3)
    throw Error('Choose one to four sides in legend and up to three area series')
  for (const k of codes) if (!repo.index[k]) throw Error('Unknown alliance or country: ' + k)
  for (const k of scene.plot ?? []) {
    if (faction(k)) throw Error('Use country tags for the area chart: ' + k)
    if (!scene.legend[k]) throw Error('Missing legend: ' + k)
  }
  for (const [id] of cities()) if (!repo.prov[id]) throw Error(`No province ${id}`)
  rosters = rosterPages(scene.rosters ?? [], scene.seconds, timeline.insets)
  if (
    rosters.length ||
    repo.plan ||
    timeline.events.length ||
    timeline.insets.some((c) => c.cues.length) ||
    cities().length
  )
    await loadFlags()
  await Promise.all(
    [sans, face].flatMap((family) =>
      [500, 590, 620, 700, 760, 800].map((w) => document.fonts.load(`${w} 30px ${family}`, 'ЯA12')),
    ),
  )
  staging = reconstruction(repo, scene)
  main = new MapLayer(video, W, H, undefined, staging)
  layers.clear()
  for (const { spec } of timeline.insets) {
    const slot = spec.slot ?? 'top'
    const { width, height } = insetSlots[slot]
    if (!layers.has(slot))
      layers.set(slot, new MapLayer(document.createElement('canvas'), width, height, undefined, staging))
  }
  sidebar = new Sidebar(ctx, repo, scene, timeline, ink)
  const gl = main.ground.gl
  console.log(
    gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL || gl.RENDERER),
  )
  await prepare(scene)
  return scene.title
}
let ink: (k: string, snap: Snapshot) => number
const cities = () => [...(scene.cities ?? []), ...(scene.insets ?? []).flatMap((s) => s.cities ?? [])]
// Same footprint and units as scout.py --view. Only ground formations with
// a recorded province contribute, grouped by the division's own tag.
function measure(s: Scene, snap: Snapshot) {
  const [x, y, z] = s.plotView ?? s.view,
    totals = s.plot!.map(() => 0)
  for (const u of snap.data.stacks) {
    const i = s.plot!.indexOf(u[1])
    if (i < 0 || !u[0]) continue
    const p = repo.prov[u[0]]
    if (p && Math.abs(x - p[1]) <= W / (2 * z) && Math.abs(y - p[2]) <= (H - 180) / (2 * z)) totals[i] += u[5]
  }
  return totals
}
function history(s: Scene, count: number, options?: Partial<ChartScale>): History {
  const scale = chartScale(options)
  // Include the save immediately before the visible edge for interpolation.
  const first = scale.mode === 'absolute' ? 0 : locate(repo.clock, repo.clock[s.from - 1] - 24 * scale.days)
  return { scale, first, rows: Array.from({ length: count }, () => ({ values: Array(s.to).fill(null) })) }
}
type History = Plot & { first: number }
let regional: History | undefined
let trends: (Trend & History)[] = []
async function prepare(s: Scene) {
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
  if (cities().length || trend || regional || s.front) {
    // A combined label can change its leading section. Plan one continuous
    // direction across those handovers as long as contact persists.
    let axes: number[] = []
    const flush = (end: number) => {
      if (!axes.length) return
      planTilts(axes).forEach((angle, j) => combinedTilts.set(end - axes.length + j, angle))
      axes = []
    }
    const ids = [...new Set(cities().map(([id]) => id))]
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
      if (s.front) {
        const { major } = principalSection(s, snap)
        if (major) axes.push(frontCenter(repo, major).angle)
        else flush(n)
      }
      if (prior && ids.length)
        for (const id of captures(repo, prior, snap, ids)) {
          if (!taken.has(id)) taken.set(id, [])
          taken.get(id)!.push({ i: n, sec: timeline.second(n + 1), tag: repo.codes[snap.controller[id]] })
        }
      prior = snap
    }
    flush(s.to)
  }
}
const taken = new Map<number, { i: number; sec: number; tag: string }[]>()
function drawCities(layer: MapLayer, list: City[] | undefined, m: Moment, sec: number) {
  const { ctx } = layer
  for (const [id, name, dx = 9, dy = -5] of list ?? []) {
    const { x, y } = layer.project(id),
      text = name || repo.city(id),
      dot = { x, y, w: 10, h: 10 }
    if (!layer.fits(dot, 3)) continue
    const last = taken.get(id)?.findLast((item) => item.i <= m.left.i)
    if (last && sec - last.sec < 2.45) {
      const age = sec - last.sec,
        scale = layer.w < 400 ? 0.88 : H / 992
      const badge = cityBadge(text, last.tag, repo.name(last.tag, m.left))
      // A name and flag are sufficient to identify the new controller.
      badge.rows = [badge.small]
      const pulse = eventPulse(age, 2.45 - age, -Infinity)
      layer.marks.push({ ...dot, w: 30, h: 30 })
      const placed = layoutBadge(ctx, dot, badge, pulse, scale, layer.w, (b) => layer.fits(b, 4), sec)
      if (placed) layer.marks.push(placed.box)
      layer.callouts.push(() => drawBadge(ctx, dot, badge.icon, pulse, scale, flagAt(m), placed))
      continue
    }
    if (name === '') continue
    ctx.save()
    ctx.font = `620 18px ${sans}`
    const w = ctx.measureText(text).width
    const pos = [
      [dx + (Math.sign(dx) * w) / 2, dy],
      [-dx - (Math.sign(dx) * w) / 2, dy],
      [0, -20],
      [0, 20],
    ]
      .map(([a, b]) => ({ x: x + a, y: y + b, w, h: 21 }))
      .find((b) => layer.fits(b))
    if (pos) {
      layer.marks.push(dot, pos)
      ctx.shadowColor = '#14202cec'
      ctx.shadowBlur = 3 * density
      ctx.shadowOffsetY = density
      ctx.fillStyle = '#fff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.beginPath()
      ctx.arc(x, y, 3.2, 0, Math.PI * 2)
      ctx.fill()
      if (layer instanceof FrontMap) {
        ctx.strokeStyle = '#1d293784'
        ctx.lineJoin = 'round'
        ctx.lineWidth = 3.5
        ctx.strokeText(text, pos.x, pos.y)
      }
      ctx.fillText(text, pos.x, pos.y)
    }
    ctx.restore()
  }
}
function project([x, y, z]: View, px: number, py: number) {
  return { x: W / 2 + (px - x) * z, y: H / 2 + (py - y) * z }
}
// Fit a footprint once per observation, independently of temporary events,
// the camera at the current frame and the order of rendering. For a combined
// front show the aggregate on its largest section or by the author's anchor.
const anchors = new Map<number, Pose[]>()
const combinedTilts = new Map<number, number>()
function principalSection(s: Scene, snap: Snapshot) {
  const spec = s.front!,
    [cx, cy, z] = s.view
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
  return { major, codes }
}
function positions(s: Scene, snap: Snapshot) {
  const hit = anchors.get(snap.i)
  if (hit) return hit
  if (snap.i < s.from - 1 || snap.i >= s.to) return []
  const spec = s.front!,
    summary = frontSummary(repo, repo.at(repo.clock[snap.i])!, spec),
    z = s.view[2],
    { major, codes } = principalSection(s, snap)
  const result =
    summary?.sides.map((side, j) => {
      const a = spec.sides[j]
      let x = side.x,
        y = side.y,
        angle = 0,
        normal = 0,
        size = 28
      if (major) {
        const g = { ...frontCenter(repo, major), angle: combinedTilts.get(snap.i)! },
          code = codes[j].includes(major.a) ? major.a : major.b
        const fit = locateFigure(repo, snap, major, g, code, z, 9)
        angle = fit.angle
        size = clamp(fit.size, 18, 31)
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
function drawStrength(s: Scene, { sides }: Summary, camera: View, m: Moment) {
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
    const r = { x: clamp(x, w / 2 + 10, W - 10 - w / 2), y: clamp(y, h / 2 + 10, H - 10 - h / 2), w, h }
    if (!main.fits(r, 2)) continue
    main.marks.push(r)
    ctx.save()
    ctx.translate(r.x, r.y)
    ctx.rotate(angle)
    ctx.scale((1.1 * size) / 32, size / 32)
    ctx.font = `620 32px ${sans}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = '#191510dc'
    ctx.shadowBlur = size * 0.15 * density
    ctx.shadowOffsetY = size * 0.065 * density
    ctx.fillStyle = '#fffef8'
    ctx.fillText(fmt(side.men), 0, 0)
    ctx.restore()
  }
}
function leader(c: CanvasRenderingContext2D, point: Point, box: Box, opacity: number) {
  const x = clamp(point.x, box.x - box.w / 2, box.x + box.w / 2),
    y = clamp(point.y, box.y - box.h / 2, box.y + box.h / 2)
  const d = Math.hypot(x - point.x, y - point.y)
  if (d < 36) return
  c.save()
  c.globalAlpha = opacity * 0.84
  c.beginPath()
  c.moveTo(lerp(point.x, x, 18 / d), lerp(point.y, y, 18 / d))
  c.lineTo(lerp(x, point.x, 3 / d), lerp(y, point.y, 3 / d))
  c.strokeStyle = '#20232580'
  c.lineWidth = 3
  c.stroke()
  c.strokeStyle = '#fffef8'
  c.lineWidth = 1.5
  c.stroke()
  c.restore()
}
function layoutEvents(layer: MapLayer, events: Schedule['events'], m: Moment, sec: number, paint: boolean) {
  const { ctx } = layer,
    scale = layer.w < 400 ? 0.88 : H / 992
  const visible: string[] = []
  const active = []
  const sites: Mark[] = []
  const latest = new Map<Mark, (typeof events)[number]>()
  for (const event of events) {
    const { spec, e, start, end, until } = event
    if (sec < start || sec >= until) continue
    // A dated outcome can precede the save which first recorded it. Use that
    // save only for this one badge, including its original division roster.
    const sample =
      spec.resultLeadHours && sec >= end && e?.episode?.end === m.right.i + 1 && m.t
        ? { left: m.right, right: m.right, t: 0, clock: repo.clock[m.right.i] }
        : m
    if (!e && sample.left.i + 1 < event.frame) continue
    const info = e ? incidentBadge(repo, sample, e, spec, pocketArmor[spec.key]) : event.marker
    if (!info) continue
    const { id, badge } = info,
      point = layer.project(id),
      dot = { ...point, w: 32 * scale, h: 32 * scale }
    if (!layer.contains(point.x, point.y, -dot.w / 2)) continue
    const site = sites.find((b) => Math.abs(dot.x - b.x) < 1 && Math.abs(dot.y - b.y) < 1) ?? dot
    if (site === dot) sites.push(dot)
    if (start > (latest.get(site)?.start ?? -Infinity)) latest.set(site, event)
    const closing = e?.raid || e?.episode?.end ? sec - end : -Infinity
    const opening = !e?.episode?.end || scene.seconds - end < 2.4 ? 2.75 : undefined
    const pulse = eventPulse(sec - start, Math.min(until, scene.seconds) - sec, closing, opening)
    const clear = layer.fits(dot, 2)
    active.push({ point, event, pulse, site, badge, clear })
  }
  layer.marks.push(...sites)
  // Pin every site before fitting any text. The older label keeps its
  // position when several new pockets open on the same stretch of front.
  active.sort((a, b) => a.event.start - b.event.start)
  const fitted = active.map(({ point, event, pulse, badge, site, clear }) => {
    if (event !== latest.get(site)) pulse.ring = 0
    const fits = (b: Box) => layer.fits(b, 4)
    let label,
      size = scale
    for (const s of [scale, scale * 0.9, scale * 0.8]) {
      size = s
      label = layoutBadge(ctx, point, badge, pulse, s, layer.w, () => true, sec)
      if (label && !label.small && freeCaption(point, label.box, layer, layer.marks, fits)) break
    }
    if (label) {
      const { w, h } = label.box
      const near = placeEvent(point, { w, h }, size, layer.w, fits, sec, event.placement, event.spec.offset)
      const box = near?.box ?? freeCaption(point, { w, h }, layer, layer.marks, fits)
      if (box) {
        event.placement = { ...box, x: box.x - point.x, y: box.y - point.y, time: sec }
        label.box = box
        layer.marks.push(box)
        if (clear && !label.small && pulse.body >= 0.5) visible.push(event.spec.key)
        if (paint) layer.callouts.push(() => leader(ctx, point, box, pulse.body))
      } else label = undefined
    }
    return { point, icon: badge.icon, pulse, size, label }
  })
  if (paint)
    for (const { point, icon, pulse, size, label } of fitted)
      layer.callouts.push(() => drawBadge(ctx, point, icon, pulse, size, flagAt(m), label))
  return visible
}
// Flags for independent fronts share the space beside the clock.
function localWar(m: Moment, insets: MapLayer[]) {
  const visible = (province: number) => {
    const { x, y } = main.project(province)
    if (x > column.x + column.width && x < W && y > 0 && y < H) return true
    return insets.some((layer) => {
      const p = layer.project(province)
      return p.x > 0 && p.x < layer.w && p.y > 0 && p.y < layer.h
    })
  }
  const flags = localFlags(repo.plan, scene.legend, m.left, visible)
  if (!flags.size) return
  const at = flagAt(m)
  const step = clamp((column.width - 80) / flags.size, 24, 54)
  let x = column.x + 80
  for (const [code, tag] of flags) {
    const image = at(tag)
    if (!image) continue
    const width = Math.min(28, step - 5)
    if (x + width > column.x + column.width) break
    const height = Math.round((width * 2) / 3)
    ctx.fillStyle = hex(ink(code, m.left))
    ctx.fillRect(x, 69, width, 5)
    ctx.drawImage(image, x, 66 - height, width, height)
    x += step
  }
}
function palette(left: Snapshot) {
  return (options.paperColors = mapPalette(repo.plan, scene.legend, left, ink))
}
async function draw(t: number, paint = true) {
  const clock = timeline.clockAt(t),
    i = locate(repo.clock, clock),
    sec = t * scene.seconds
  await Promise.all([repo.fetch(i), repo.fetchWindow(i)])
  const m = repo.at(clock)!,
    { left } = m
  const figures = staging?.figures(m) ?? m
  palette(left)
  main.begin(m, scene.view, paint)
  const reserved = column.x + column.width + 13
  main.marks.push({ x: reserved / 2, y: H / 2, w: reserved, h: H })
  const roster = rosters.find((r) => sec >= r.start && sec < r.end)
  if (roster) main.marks.push(roster.box)
  const shots = Array.from(layers, ([slot, layer]) => {
    const shot = insetAt(timeline, sec, slot)
    const { x, y, width: w, height: h } = insetSlots[slot]
    if (shot && x > reserved) main.marks.push({ x: x + w / 2, y: y + h / 2, w, h })
    return { shot, layer, x, y }
  })
  const visible = layoutEvents(main, timeline.events, m, sec, paint)
  const industryTime = { now: sec, second: timeline.second, from: scene.from }
  const active = insetAt(timeline, sec),
    secondary = insetAt(timeline, sec, 'bottom')
  if (paint) {
    const summary = scene.front && frontSummary(repo, m, scene.front)
    if (summary) drawStrength(scene, summary, scene.view, m)
    else main.fronts(figures, { kind: 'summary' }, options)
    drawCities(main, scene.cities, m, sec)
    drawIndustry(main, main.ground, m, options, industryTime)
    if (roster) drawRoster(ctx, roster, sec, flagAt(m))
    sidebar.draw(m, sec, active?.opacity ?? 0, summary, trends, regional, secondary?.opacity)
  }
  for (const { shot, layer, x, y } of shots) {
    if (!shot) continue
    const { cut, opacity } = shot,
      { spec } = cut
    layer.begin(m, spec.view, paint)
    const badges = layoutEvents(layer, cut.cues, m, sec, paint)
    if (opacity >= 0.5) visible.push(...badges)
    if (paint) {
      layer.fronts(figures, { kind: 'summary' }, options)
      drawCities(layer, spec.cities, m, sec)
      drawIndustry(layer, layer.ground, m, options, industryTime)
      layer.compose()
      ctx.save()
      ctx.globalAlpha = opacity
      if (x > reserved) {
        // A soft edge separates two seas with the same colour.
        ctx.shadowColor = '#0b243856'
        ctx.shadowBlur = density * 12
        ctx.shadowOffsetY = density * 2
        ctx.fillStyle = '#d7e5ef'
        ctx.fillRect(x - 16 * (1 - opacity), y, layer.w, layer.h)
        ctx.shadowColor = 'transparent'
      }
      ctx.drawImage(layer.canvas, x - 16 * (1 - opacity), y, layer.w, layer.h)
      ctx.restore()
    }
  }
  if (paint) {
    localWar(
      m,
      shots.filter(({ shot }) => shot && shot.opacity >= 0.5).map(({ layer }) => layer),
    )
    main.compose()
  }
  return visible
}

export async function audit(count: number) {
  const all = [...timeline.events, ...timeline.insets.flatMap((c) => c.cues)]
  const ranges = new Map(all.map(({ spec }) => [spec.key, [] as [number, number][]]))
  for (let j = 0; j < count; j++) {
    const t = j / (count - 1),
      sec = t * scene.seconds
    if (!all.some((e) => sec >= e.start && sec < e.until)) continue
    for (const key of await draw(t, false)) {
      const spans = ranges.get(key)!,
        last = spans.at(-1)
      if (last?.[1] === j) last[1]++
      else spans.push([j, j + 1])
    }
  }
  const frames = (spans: number[][]) => spans.reduce((n, [a, b]) => n + b - a, 0)
  return all.map(({ spec: { key }, e, end }) => {
    const spans = ranges.get(key)!
    const result: { resultFrames?: number; resultSpans?: number[][]; observedUntil?: number } = {}
    // Reading an opening is not evidence that the final loss was seen.
    const ep = e?.episode
    let since = end
    if (ep?.type === 'pocket' && !ep.end && ep.lost) {
      const lost = observedLosses(ep, scene.to)
      if (lost.length) {
        result.observedUntil = Math.max(...lost)
        since = timeline.second(result.observedUntil)
      }
    }
    if (e?.raid || (ep?.end && ep.end <= scene.to) || result.observedUntil) {
      const start = Math.ceil((since * (count - 1)) / scene.seconds)
      result.resultSpans = spans.filter(([, b]) => b > start).map(([a, b]) => [Math.max(start, a), b])
      result.resultFrames = frames(result.resultSpans)
    }
    return { key, spans, frames: frames(spans), ...result }
  })
}
export async function prepareFinale(stats: Totals) {
  await loadFonts()
  if (!imageMode) await draw(1)
  const last = imageMode ? undefined : await createImageBitmap(video)
  const snap = repo.at(repo.clock[scene.to - 1])!.left
  // Encoding reads every frame. Rasterise the rings directly on the CPU to
  // avoid GPU tile seams at translucent edges and repeated readbacks.
  output = document.createElement('canvas')
  const print = output.getContext('2d', { alpha: false, willReadFrequently: true })!
  if (!imageMode) sizeCanvas(print, W, H)
  const images = new Map(flags)
  await Promise.all(
    Object.entries(stats.designs?.art ?? {}).map(async ([name, src]) => {
      const image = new Image()
      image.src = src
      await image.decode()
      images.set('designer/' + name, image)
    }),
  )
  finale = new Finale(print, repo, plan, stats, images, last, (k) => hex(ink(k, snap)))
}
export function chapter(i: number) {
  finale!.chapter(i)
}
// Once the last map frame has been captured the full-size GPU buffer can
// serve the smaller front maps.
class FrontMap extends MapLayer {
  readonly views = new WeakMap<
    FrontPage['row'],
    ReturnType<typeof theatre> & {
      countries: ReturnType<typeof participants>
      events: ReturnType<typeof pockets>
    }
  >()
  private last?: FrontFrame
  async frame(page: FrontPage, overview = false): Promise<FrontFrame> {
    const { row, hour, codes } = page
    if (this.last?.page.row === row && this.last.page.hour === hour) return { ...this.last, page }
    let place = this.views.get(row)
    if (!place) {
      await repo.fetch(row.first - 1)
      const start = repo.at(row.hours[0])!.left
      place = {
        ...theatre(repo, row, start.tracks.get(row.track)?.edges ?? []),
        countries: participants(repo, row),
        events: overview ? [] : pockets(repo, row, contactPositions(row, repo), finale?.stats.pocketUnits),
      }
      this.views.set(row, place)
    }
    const i = locate(repo.clock, hour)
    await Promise.all([repo.fetch(i), repo.fetchWindow(i)])
    const m = repo.at(hour)!,
      { left } = m
    const colors = palette(left)
    const { countries } = place
    const sides = codes.map((code, j) => {
      colors[code] = ink(code, left)
      return {
        name: scene.legend[code] || repo.name(code, left),
        color: printColor(colors[code]),
        flags: (faction(code) || row.samples[0].period
          ? countries[j]
          : [{ tag: code, first: row.hours[0] }]
        ).flatMap(({ tag, first }) => {
          const image = flagAt(m)(tag)
          return image && hour >= first ? [{ image, first }] : []
        }),
      }
    })
    if (overview)
      return { page, title: place.title || sides.map((s) => s.name).join(' · '), map: this.canvas, sides }
    const sample = row.samples[page.i]
    const tracks = sample.tracks ?? [row.track]
    this.begin(m, place.view, true, tracks)
    for (const id of repo.cities) {
      const { x, y } = this.project(id)
      if (
        x < 16 ||
        x > mapWidth - 16 ||
        y < 16 ||
        y > mapHeight - 16 ||
        this.marks.some((b) => Math.hypot(x - b.x, y - b.y) < 112)
      )
        continue
      drawCities(this, [[id]], m, Infinity)
      if (this.marks.length >= 8) break
    }
    this.compose()
    return (this.last = {
      contacts: contactCounts(left, tracks, codes, place.events, sample.n),
      page,
      title: place.title || sides.map((s) => s.name).join(' · '),
      map: this.canvas,
      sides,
    })
  }
}
let lens: FrontMap | undefined
async function baseMap(hour: number, view: View, width: number, height: number) {
  const layer = new MapLayer(document.createElement('canvas'), width, height, lens!.ground)
  const i = locate(repo.clock, hour)
  // A dated still uses no tween or neighbouring snapshots.
  await repo.fetch(i)
  const m = repo.at(hour)!
  palette(m.left)
  layer.begin(m, view, true)
  layer.compose()
  return layer.canvas
}
function frontSheet(history: FrontHistory): Sheet[] {
  return frontSheets(history, repo, finale!.stats.pocketUnits).map((part) => {
    const { row, index, count, label } = part
    const [width, height] = staticFrontSize(row, repo, part)
    const suffix = index ? ` · ${index}/${count} · ${label}` : ''
    const sheet: Sheet = {
      key: 'front-' + row.track + (index ? `-stage-${index}` : ''),
      title: (row.title ?? String(row.track)) + suffix,
      width,
      height,
      draw: async () => {
        lens ??= new FrontMap(document.createElement('canvas'), mapWidth, mapHeight)
        const page = historyAt([row], finish)
        const frame = await lens.frame(page, true)
        sheet.title = frame.title + suffix
        await drawStaticFront(finale!.c, repo, frame, baseMap, flags, part)
      },
    }
    return sheet
  })
}
let pages: Sheet[] = []
export function sheets() {
  pages = finale!.sheets(frontSheet)
  return pages.map(({ key, title, camps, ...sheet }) => {
    const { width, height } = paperSize(sheet, density)
    return { key, title, width, height, camps }
  })
}
export async function saveSheet(i: number) {
  const sheet = pages[i],
    { scale, width, height } = paperSize(sheet, density)
  output.width = width
  output.height = height
  const c = finale!.c
  c.fillStyle = '#f5f5ed'
  c.fillRect(0, 0, width, height)
  c.scale(scale, scale)
  await sheet.draw()
  const png = await new Promise<Blob>((resolve, reject) =>
    output.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error('PNG encoding failed for ' + sheet.key))),
      'image/png',
    ),
  )
  await send(png)
  output.width = 1
  return sheet.title
}
async function paint(t: number) {
  if (!finale) return draw(t)
  const front = finale.frontAt(t)
  if (!front) return finale.draw(t)
  // Analytical chapters always draw the original campaign timeline.
  lens ??= new FrontMap(document.createElement('canvas'), mapWidth, mapHeight, staging ? undefined : main.ground)
  finale.draw(t, await lens.frame(front))
}
export async function preview(t: number) {
  await paint(t)
  return output.toDataURL('image/jpeg', density === 2 ? 1 : 0.96)
}
let readFrame: ReturnType<typeof nv12Reader> | undefined
async function send(body: Blob) {
  const response = await fetch('/output', { method: 'POST', body })
  if (!response.ok) throw Error(await response.text())
}

export async function record(count: number, fps: number, from = 0, until = count, raw = density === 2) {
  let pending = Promise.resolve()
  const batch: Promise<Blob>[] = []
  for (let j = from; j < until; j++) {
    await paint(j / (count - 1))
    if (raw) {
      // One 4K NV12 frame is already 12 MB. Prepare it while the previous
      // upload completes, then submit in order, with no intermediate JPEG.
      readFrame ??= nv12Reader(output.width, output.height)
      const frame = readFrame(output)
      await pending
      pending = send(frame)
    } else {
      batch.push(
        new Promise<Blob>((resolve, reject) =>
          output.toBlob((b) => (b ? resolve(b) : reject(Error('No image'))), 'image/jpeg', 0.95),
        ),
      )
      if (batch.length === 6 || j === until - 1) {
        await pending
        pending = send(new Blob(await Promise.all(batch)))
        batch.length = 0
      }
    }
    if (j && j % (fps * 15) === 0) console.log('  ' + j + '/' + count)
  }
  await pending
}
