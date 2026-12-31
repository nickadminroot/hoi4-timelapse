import { msg } from './i18n'
import { campCodes } from './camps'
import { createContext, useContext, useSyncExternalStore } from 'react'
import {
  DEFAULT_OPTIONS,
  Replay,
  api,
  clamp,
  dateLabel,
  faction,
  frameAt,
  garrisonKey,
  locate,
  nearest,
  neighbourhood,
  request,
  saveParams,
  urlParams,
} from './data'
import type { Camera, Dict, Front, Lens, Moment, Options, Selection } from './data'
import type { Mark, Path } from './overlay'
import { chartScale, type ChartScale } from './chartWindow'
import { lenses } from './style'
import { counterOptions } from './frontStats'
import { frontDisplay, restoreDisplay, type FrontDisplay } from './frontDisplay'
import { triple } from './losses'
import { episodeKey, present, site } from './episodes'
import type { Occurrence } from './data'

export type Page = 'map' | 'analysis' | 'events' | 'reports'
export type Popup = '' | 'search' | 'settings' | 'camps' | 'library' | 'calendar' | 'bookmark' | 'help'
export type Tab =
  'overview' | 'units' | 'stock' | 'economy' | 'bureau' | 'losses' | 'battles' | 'sky' | 'evolution'
export type Board = 'detail' | 'fronts' | 'actors' | 'garrisons'
export type Target = { cam: Camera } | Selection | { kind: 'home' | 'world' | 'in' | 'out' | 'route' }
export type Subject = Extract<Selection, { kind: 'front' | 'garrison' }> | { kind: 'world'; codes: string[] }
export type Bookmark = { frame: number; note: string; sel: Selection; camera?: Camera }
export const layerKeys = [
  'army',
  'air',
  'fleet',
  'garrisons',
  'contacts',
  'labels',
  'cities',
  'relief',
  'grid',
  'borders',
  'episodes',
  'strength',
  'industry',
] as const
export const speeds = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 30, 60, 90, 180]
export function defaultSelection(m: Moment): Selection {
  const { left: s } = m
  let best: Front | undefined,
    weight = 0
  for (const f of s.data.fronts) {
    const v = (f.totals[f.a]?.soldiers || 0) + (f.totals[f.b]?.soldiers || 0)
    if (v > weight) {
      best = f
      weight = v
    }
  }
  if (best) return { kind: 'front', track: best.track }
  return {
    kind: 'country',
    code: ['GER', 'SOV', 'ENG'].find((k) => s.data.nations[k]) || Object.keys(s.data.nations)[0],
  }
}
export function selectionKey(s: Selection) {
  return s.kind === 'front'
    ? `f-${s.track}`
    : s.kind === 'garrison'
      ? `g-${garrisonKey(s.code, s.district)}`
      : s.kind === 'country'
        ? `c-${s.code}`
        : s.kind === 'province'
          ? `p-${s.id}`
          : ''
}
function readSelection(repo: Replay): Selection | undefined {
  const value = urlParams().get('sel') || '',
    k = value.slice(2)
  if (value.startsWith('f-') && repo.series.fronts[k]) return { kind: 'front', track: +k }
  if (value.startsWith('c-') && repo.series.values[k]) return { kind: 'country', code: k }
  if (value.startsWith('p-') && repo.prov[+k]) return { kind: 'province', id: +k }
  if (value.startsWith('g-')) {
    const [code, id] = k.split('/')
    if (repo.series.values[code] && Number.isInteger(+id)) return { kind: 'garrison', code, district: +id }
  }
}
export const oneOf = <T extends string>(v: string | null, choices: T[], fallback: T) =>
  choices.includes(v as T) ? (v as T) : fallback
export function actors(repo: Replay, m: Moment, local = false) {
  return Object.keys(repo.series.values)
    .filter((k) => !local || repo.series.values[k][m.left.i])
    .sort(
      (a, b) =>
        Number(faction(b)) - Number(faction(a)) ||
        (repo.value(m, b, 'soldiers') || 0) - (repo.value(m, a, 'soldiers') || 0),
    )
}
// Rank over the recording, so seeking or opening a link before an alliance
// formed never changes the comparison. Missing samples remain gaps in Graph.
export function initialChart(repo: Replay) {
  const { values } = repo.series
  for (const metric of ['est_mil_ic', 'soldiers']) {
    const column = repo.fields[metric]
    if (column == null) continue
    for (const alliances of [true, false]) {
      const ranked = Object.keys(values)
        .filter((code) => faction(code) === alliances)
        .map((code) => ({
          code,
          peak: values[code].reduce((max, row) => Math.max(max, row?.[column] ?? 0), 0),
        }))
        .filter((row) => row.peak > 0)
        .sort((a, b) => b.peak - a.peak)
      if (ranked.length >= (alliances ? 2 : 1)) {
        if (alliances && repo.plan?.groups) {
          const active = new Set(ranked.map((row) => row.code))
          const preferred = repo.plan.comparison
          if (preferred?.length && preferred.every((code) => active.has(code)))
            return { metric, codes: preferred }
          return { metric, codes: campCodes(repo.plan).filter((code) => active.has(code)) }
        }
        const codes = ranked.slice(0, 4).map((row) => row.code)
        if (repo.plan && alliances) return { metric, codes: codes.sort() }
        return { metric, codes }
      }
    }
  }
  return { metric: 'soldiers', codes: Object.keys(values).slice(0, 4) }
}
export function readLocal<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`chronos:${key}`)
    if (v) return JSON.parse(v)
  } catch {
    /* private profile */
  }
  return fallback
}
export function writeLocal(key: string, item: unknown) {
  try {
    localStorage.setItem(`chronos:${key}`, JSON.stringify(item))
    return true
  } catch {
    return false
  }
}

// One clock drives the map, inspector, plots, reports and scrubber. The clock
// stops while waiting for a frame instead of accumulating a jump on slow disks.
export class Player {
  m: Moment
  sel: Selection
  compare: string[]
  scope: Subject
  plotId = 0
  overview = true
  scales = {
    analysis: chartScale(readLocal('analysis-scale', null)),
    detail: chartScale(readLocal('detail-scale', null)),
  }
  setScale(slot: keyof Player['scales'], scale: ChartScale) {
    this.scales[slot] = chartScale(scale)
    writeLocal(`${slot}-scale`, this.scales[slot])
    this.emit()
  }
  metric: string
  frontLayout: FrontDisplay
  private quickChart = triple
  get mini() {
    return this.sel.kind === 'front' ? this.frontLayout.chart : this.quickChart
  }
  set mini(k: string) {
    if (this.sel.kind === 'front') this.setFrontLayout({ ...this.frontLayout, chart: k })
    else this.quickChart = k
  }
  setFrontLayout(layout: FrontDisplay) {
    this.frontLayout = frontDisplay(this.repo.series, layout)
    writeLocal('front-layout', { ...this.frontLayout, version: 4 })
  }
  options: Options = { ...DEFAULT_OPTIONS }
  playing = false
  speed = 2
  waiting = false
  error = ''
  requested: number | null = null
  board: Board = 'detail'
  panel = window.innerWidth >= 860
  page: Page = 'map'
  modal: Popup = ''
  tab: Tab = 'units'
  design = ''
  side = ''
  since = 1
  note = ''
  bookmarks: Bookmark[] = []
  path?: Path
  follow = false
  immersive = false
  split = false
  fly?: (target: Target) => void
  reserveChart?: (bounds?: Mark) => void
  camera?: Camera
  #sub = new Set<() => void>()
  story = ''
  episode?: Occurrence
  #rev = 0
  #raf = 0
  #previous = 0
  #wanted = 0
  #notify = 0
  #sync = 0
  #route?: AbortController
  #waitingFor = -1
  #alive = true
  constructor(readonly repo: Replay) {
    this.m = repo.at(repo.clock[frameAt(repo.c) - 1])!
    const q = urlParams()
    this.sel = readSelection(repo) || defaultSelection(this.m)
    this.frontLayout = restoreDisplay(repo.series, readLocal('front-layout', null))
    const key = q.get('episode')
    if (key) {
      const n = repo.meta.events.findIndex(
        (e) =>
          (episodeKey(e) === key || (e.episode?.type === 'naval' && key === `sea-${e.episode.number}`)) &&
          present(e, this.i + 1),
      )
      if (n !== -1) {
        this.page = 'events'
        this.episode = repo.meta.events[n]
        this.story = 'e' + n
        this.sel = { kind: 'province', id: site(this.episode, this.i + 1) }
      }
    }
    if (q.get('report') === 'evolution' && this.sel.kind === 'country' && !this.episode) {
      this.tab = 'evolution'
      this.page = 'reports'
      this.design = q.get('design') ?? ''
    }
    const chart = initialChart(repo)
    this.compare = chart.codes
    this.metric = chart.metric
    this.scope = { kind: 'world', codes: this.compare }
    if (q.get('theme') === 'neon') this.options.theme = 'neon'
    const flags = q.get('layers')
    if (flags && /^[01]{10,13}$/.test(flags)) {
      layerKeys.forEach((k, i) => {
        if (flags[i] !== undefined) this.options[k] = flags[i] === '1'
      })
      // Before the separate label switch the contact layer hid both lines and totals.
      if (flags.length < 12) this.options.strength = this.options.contacts
    }
    this.options.lens = oneOf(q.get('lens'), Object.keys(lenses) as Lens[], 'fronts')
    Object.assign(this.options, counterOptions(repo.series, q, DEFAULT_OPTIONS))
    this.options.frontScope = oneOf(q.get('fronts'), ['all', 'major', 'selected'] as const, 'all')
    this.options.compact = q.get('compact') === '1'
    const filter = q.get('filter')
    if (filter && repo.series.values[filter]) this.options.filter = filter
    this.speed = Number(q.get('speed'))
    if (!speeds.includes(this.speed)) this.speed = 2
    this.bookmarks = readLocal(this.store, [])
    this.since = this.runFirst
    this.prefetch()
    this.persist()
  }
  get store() {
    return 'marks-' + this.repo.c.id + '-' + this.repo.meta.frames[0].sha256.slice(0, 12)
  }
  get s() {
    return this.m.left
  }
  get i() {
    return this.m.left.i
  }
  get runFirst() {
    const i = this.repo.meta.frames.findIndex((s) => s.run === this.s.stamp.run)
    return i + 1
  }
  // A rollback holds the previous snapshot until the next run begins. The
  // download, bookmark, report and permalink must all name that snapshot.
  get closest() {
    return this.m.t > 0.5 ? this.m.right.i : this.m.left.i
  }
  get stamp() {
    return this.repo.meta.frames[this.closest]
  }
  get date() {
    return this.repo.date(this.m.clock)
  }
  get approximate() {
    return this.m.t !== 0
  }
  get front() {
    return this.sel.kind === 'front' ? this.s.tracks.get(this.sel.track) : undefined
  }
  get garrison() {
    return this.sel.kind === 'garrison'
      ? this.s.garrisons.get(garrisonKey(this.sel.code, this.sel.district))
      : undefined
  }
  get chartCodes() {
    return this.scope.kind === 'world' ? this.scope.codes : this.codes(this.scope)
  }
  get stateID() {
    return `${this.sel.kind}/${selectionKey(this.sel)}`
  }
  codes(sel: Selection = this.sel): string[] {
    if (sel.kind === 'front') {
      const f = this.s.tracks.get(sel.track)
      return f ? [f.a, f.b] : this.repo.frontCodes(sel.track, this.i)
    }
    if (sel.kind === 'province') {
      const tag = this.repo.codes[this.s.controller[sel.id]] || this.s.units.get(sel.id)?.[0]?.[1]
      return tag ? [tag] : []
    }
    return sel.kind === 'summary' ? this.compare : [sel.code]
  }
  subject(sel = this.sel): Subject {
    if (sel.kind === 'front' || sel.kind === 'garrison') return sel
    return { kind: 'world', codes: this.codes(sel).length ? this.codes(sel) : this.compare }
  }
  title(sel = this.sel) {
    const r = this.repo
    if (sel.kind === 'front') {
      const f = this.s.tracks.get(sel.track)
      return f ? r.title(f, this.s) : msg.frontNumber(sel.track)
    }
    if (sel.kind === 'country') return r.name(sel.code, this.s)
    if (sel.kind === 'province')
      return (
        r.labels.cities[sel.id] ||
        r.labels.states[r.prov[sel.id]?.[3]] ||
        r.zone(r.labels.zone?.[sel.id] || 0) ||
        `#${sel.id}`
      )
    if (sel.kind === 'garrison') return r.zone(sel.district)
    return r.c.title
  }
  subscribe = (fn: () => void) => {
    this.#sub.add(fn)
    return () => {
      this.#sub.delete(fn)
    }
  }
  revision = () => this.#rev
  emit = () => {
    this.#rev++
    for (const fn of this.#sub) fn()
  }
  destroy() {
    this.#alive = false
    cancelAnimationFrame(this.#raf)
    this.#route?.abort()
    clearTimeout(this.#notify)
    clearTimeout(this.#sync)
    this.#sub.clear()
  }
  message(text: string) {
    this.note = text
    this.emit()
    clearTimeout(this.#notify)
    this.#notify = window.setTimeout(() => {
      this.note = ''
      this.emit()
    }, 3300)
  }
  params(): Dict<string | number | undefined> {
    const cam = this.camera
    return {
      id: this.repo.c.id,
      camps: this.repo.c.camps || (urlParams().has('camps') ? 'off' : ''),
      theme: this.options.theme === 'neon' ? 'neon' : '',
      layers: layerKeys.every((k) => this.options[k] === DEFAULT_OPTIONS[k])
        ? ''
        : layerKeys.map((k) => +this.options[k]).join(''),
      frame: this.closest + 1,
      episode:
        this.page === 'events' && this.episode && present(this.episode, this.closest + 1)
          ? episodeKey(this.episode)
          : '',
      sel: selectionKey(this.sel),
      report: this.page === 'reports' && this.tab === 'evolution' ? this.tab : '',
      design: this.page === 'reports' && this.tab === 'evolution' ? this.design : '',
      lens: this.options.lens === 'fronts' ? '' : this.options.lens,
      filter: this.options.filter,
      counter: this.options.counter === DEFAULT_OPTIONS.counter ? '' : this.options.counter,
      extra:
        this.options.extra.join() === DEFAULT_OPTIONS.extra.join() ? '' : this.options.extra.join() || '-',
      fronts: this.options.frontScope === 'all' ? '' : this.options.frontScope,
      compact: this.options.compact ? '1' : '',
      speed: this.speed === 2 ? '' : this.speed,
      km: this.repo.radius === 1000 ? '' : this.repo.radius,
      x: cam && Math.round(cam.x * 10) / 10,
      y: cam && Math.round(cam.y * 10) / 10,
      z: cam && Math.round(cam.scale * 1000) / 1000,
    }
  }
  persist() {
    clearTimeout(this.#sync)
    this.#sync = window.setTimeout(() => {
      if (this.#alive) saveParams(this.params())
    }, 300)
  }
  share() {
    saveParams(this.params())
    navigator.clipboard.writeText(location.href).then(
      () => this.message(msg.linkToSaveAndMapView),
      () => this.message(msg.linkToSaveIsInThe),
    )
  }
  adjust(patch: Partial<Options>) {
    this.options = { ...this.options, ...patch }
    clearTimeout(this.#sync)
    saveParams(this.params())
    this.emit()
  }
  savedLayers: Partial<Options> = {}
  theme(theme: Options['theme']) {
    if (theme === this.options.theme) return
    const { garrisons, labels, cities, grid } = this.options
    this.adjust({ theme, ...this.savedLayers })
    this.savedLayers = { garrisons, labels, cities, grid }
  }
  radius(km: number) {
    if (!isFinite(km)) return
    this.repo.setRadius(clamp(Math.round(km), 1, 50000))
    this.m = { ...this.m }
    this.persist()
    this.emit()
  }
  speedTo(n: number) {
    this.speed = n
    this.prefetch()
    this.persist()
    this.emit()
  }
  prefetch() {
    this.repo.lookAhead(this.i, 24 * this.speed)
    if (!this.playing && this.i > 0) void this.repo.fetch(this.i - 1).catch(() => {})
  }
  #accept(m: Moment) {
    if (m.left.stamp.run !== this.s.stamp.run) this.since = m.left.stamp.frame
    const changed = m.left !== this.s
    this.m = m
    this.requested = null
    this.waiting = false
    this.error = ''
    this.#waitingFor = -1
    if (changed) {
      this.since = clamp(this.since, this.runFirst, this.i + 1)
      this.prefetch()
    }
    if (!this.playing) this.persist()
    this.emit()
  }
  #set(clock: number) {
    clock = clamp(clock, 0, this.repo.duration)
    this.requested = clock
    const r = this.repo,
      m = r.at(clock)
    if (
      m &&
      neighbourhood.every((k) => r.meta.frames[m.left.i + k]?.run !== m.left.stamp.run || r.has(m.left.i + k))
    ) {
      this.#wanted++
      this.#accept(m)
      return
    }
    const i = locate(r.clock, clock)
    if (this.waiting && i === this.#waitingFor) {
      this.emit()
      return
    }
    this.#waitingFor = i
    const id = ++this.#wanted
    this.waiting = true
    this.emit()
    void Promise.all([r.fetch(i), r.fetchWindow(i)])
      .then(() => {
        if (this.#alive && id === this.#wanted) {
          const v = r.at(this.requested ?? clock)
          if (!v) throw Error(msg.saveTemporarilyUnavailable)
          this.#accept(v)
          this.#previous = 0
        }
      })
      .catch((e) => {
        if (!this.#alive || id !== this.#wanted) return
        this.waiting = false
        this.error = String(e.message)
        this.pause()
        this.emit()
      })
  }
  seek(clock: number, snap = false) {
    this.pause()
    this.#set(snap ? this.repo.clock[nearest(this.repo.clock, clock)] : clock)
  }
  jump(frame: number) {
    this.seek(this.repo.clock[clamp(frame - 1, 0, this.repo.c.count - 1)])
  }
  step(d: number) {
    const x = this.requested ?? this.m.clock,
      at = locate(this.repo.clock, x)
    this.jump(at + 1 + d + Number(d < 0 && this.repo.clock[at] < x))
  }
  exact() {
    this.pause()
    if (this.approximate) this.jump(this.closest + 1)
  }
  pause() {
    if (!this.playing) return
    this.playing = false
    cancelAnimationFrame(this.#raf)
    this.persist()
    this.emit()
  }
  #tick = (now: number) => {
    if (!this.#alive || !this.playing) return
    if (!this.waiting && this.#previous > 0) {
      const next = this.m.clock + (Math.min(150, now - this.#previous) * this.speed * 24) / 1000
      this.#set(next)
      if (next >= this.repo.duration) {
        this.pause()
        return
      }
    }
    this.#previous = now
    this.#raf = requestAnimationFrame(this.#tick)
  }
  toggle() {
    if (this.playing) {
      this.pause()
      return
    }
    if (!this.repo.duration) return
    if (this.m.clock >= this.repo.duration) this.#set(0)
    if (this.page === 'reports') this.page = 'map'
    this.playing = true
    this.#previous = 0
    this.prefetch()
    this.emit()
    this.#raf = requestAnimationFrame(this.#tick)
  }
  popup(m: Popup) {
    if (m) this.pause()
    this.modal = m
    this.emit()
  }
  open(page: Page) {
    if (page === 'analysis') this.overview = false
    this.modal = ''
    this.immersive = false
    this.page = page
    if (page !== 'events') this.episode = undefined
    this.persist()
    this.emit()
  }
  boardTo(board: Board) {
    this.board = board
    this.panel = true
    this.emit()
  }
  select(sel: Selection, focus = false, panel = true) {
    this.sel = sel
    this.modal = ''
    this.page = 'map'
    this.episode = undefined
    this.board = 'detail'
    if (panel) this.panel = true
    if (sel.kind === 'garrison') this.mini = 'soldiers'
    this.persist()
    this.emit()
    if (focus) {
      this.follow = false
      this.fly?.(sel)
    }
  }
  show(code: string, focus = false) {
    this.select({ kind: 'country', code }, focus)
  }
  plot(key: string, scope: Subject = this.subject()) {
    this.plotId++
    this.metric = key
    this.scope = scope
    this.open('analysis')
  }
  compareTo(code: string) {
    const list = this.scope.kind === 'world' ? this.scope.codes : this.codes()
    this.plot(this.metric, {
      kind: 'world',
      codes: Array.from(new Set([...list, code])).slice(-Math.max(8, this.repo.plan?.groups?.length ?? 0)),
    })
  }
  report(tab: Tab = 'units', code?: string, sel: Selection = this.sel) {
    this.exact()
    this.tab = tab
    this.sel = sel
    this.side = code ?? (sel.kind === 'province' ? '' : this.codes(sel)[0])
    this.persist()
    this.open('reports')
  }
  remember(note: string) {
    const frame = this.closest + 1
    const b = {
      frame,
      note: note.trim() || `${this.title()} · ${dateLabel(this.stamp.date)}`,
      sel: this.sel,
      camera: this.camera,
    }
    this.bookmarks = [...this.bookmarks.filter((x) => x.frame !== frame), b].sort((a, b) => a.frame - b.frame)
    if (!writeLocal(this.store, this.bookmarks)) this.message(msg.browserCouldNotSaveTheBookmark)
    this.popup('')
  }
  removeBookmark(frame: number) {
    this.bookmarks = this.bookmarks.filter((x) => x.frame !== frame)
    writeLocal(this.store, this.bookmarks)
    this.emit()
  }
  restore(b: Bookmark) {
    this.jump(b.frame)
    this.select(b.sel, !b.camera)
    if (b.camera) this.fly?.({ cam: b.camera })
  }
  async route(kind: 'D' | 'W' | 'S', unit: number) {
    this.#route?.abort()
    const ac = (this.#route = new AbortController())
    try {
      const path = await request<Path>(
        api(this.repo.c, `route/${this.i + 1}?kind=${kind}&number=${unit}`),
        ac.signal,
      )
      if (!path.points?.length) throw Error(msg.noPositionsInThisInterval)
      this.path = path
      this.follow = true
      this.panel = false
      this.open('map')
      this.fly?.({ kind: 'route' })
    } catch (e) {
      if (!ac.signal.aborted) this.message(String(e))
    }
  }
}
export const PlayerContext = createContext<Player>(null!)
export function usePlayer() {
  const p = useContext(PlayerContext)
  useSyncExternalStore(p.subscribe, p.revision, p.revision)
  return p
}
