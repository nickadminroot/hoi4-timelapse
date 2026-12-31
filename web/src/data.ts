import { addSupply, mixSupply, supplyKey, supplyRatio, type SupplyData } from './supply'
import { diagnostic } from './i18n/diagnostics'
import { msg, language, locale } from './i18n'
import { campAt, groupFrame, groupReplay, type CampPlan } from './camps'
import {
  addFrontLosses,
  CountryLosses,
  ledgerKey,
  weekPeople,
  type LossData,
  type NavalLedger,
} from './losses'

// Units and times always come from one published, immutable campaign.
// IDs on the wire and in links start at 1, offsets in series start at 0.
// Three overlapping transfers, each with two earlier and two later intervals.
export const neighbourhood = [-3, -2, -1, 1, 2, 3, 4] as const

export type Dict<T> = Record<string, T>
export type Layer = { layer: number; name: string; version: string; replace_path: string[] }
export type Profile = { game: string; mods: string[]; land: string }
export type Campaign = Profile & {
  archived?: boolean
  revision?: string
  camps?: string
  campColors?: Dict<Dict<string>>
  campNames?: Dict<Dict<string>>
  scale: number
  pocketArea?: number
  pocketDistance?: number
  id: string
  title: string
  source: string
  featured: number
  count: number
  start: string
  end: string
  version: string
  fingerprint: string
  layers: Layer[]
  events: number
  fields: number
  fronts: number
  runs: number
  warnings?: string[]
}
export type Job = {
  id: string
  action?: 'import' | 'archive' | 'restore' | 'images'
  output?: string
  title: string
  status: string
  stage: string
  done: number
  total: number
  started: number
}
export type Library = { campaigns: Campaign[]; job: Job | null }
export type Stamp = {
  frame: number
  run: number
  hours: number
  date: string
  delta_hours: number | null
  player: string
  bytes: number
  sha256: string
  version: string
  source: string
  wars: number
  fronts: number
}
export type Occurrence = {
  raid?: import('./raids').Raid
  episode?: import('./episodes').Episode
  frame: number
  kind: string
  importance: number
  a: string
  b: string
  province: number | null
  front: number | null
  value: number | null
  track?: number
  members?: string[]
  pairs?: [string, string][]
  capital_of?: string
  state?: number
  previous?: number
  returned?: number
}
export type Link = { frame: number; kind: string; from: number; to: number }
export type Meta = {
  frames: Stamp[]
  land: string
  factions: Dict<{ name: string; color: number; leader?: string }>
  tags: string[]
  events: Occurrence[]
  links: Link[]
}
export type Counts = {
  [name: string]: number
  divisions: number
  soldiers: number
  required: number
  tanks: number
  field_artillery: number
  planes: number
  wings: number
}
export type Section = {
  kind: 'ring' | 'salient' | 'lake' | 'bay' | 'third'
  side: string | null
  area: number
  gap: number | null
  joined: boolean
  edge: number
}
export type Front = {
  sections?: Section[]
  id: number
  a: string
  b: string
  track: number
  length: number
  edges: [number, number, number][]
  totals: Dict<Counts>
  regionStats?: Dict<[zone: number, power: number, losses: number | null][]>
  recentLosses?: Dict<[hour: number, lost: number][]>
}
export type FrontLines = Dict<[frame: number, edges: Front['edges']][]>
export type Track = {
  a: string
  b: string
  opponents?: [string, string]
  points: [number, number, Dict<Counts>][]
}
// A renamed faction can get a new code. Keep its side of a continuous
// front only when the other opponent identifies it unambiguously.
export function frontIdentities(track: Track, stamps: Pick<Stamp, 'run'>[]) {
  const aliases = new Map<string, string[]>()
  let previous: string[] = [],
    last = 0
  for (const [n, , totals] of track.points) {
    const codes = Object.keys(totals)
    const shared = codes.filter((c) => previous.includes(c))
    if (
      previous.length === 2 &&
      codes.length === 2 &&
      n === last + 1 &&
      stamps[n - 1].run === stamps[last - 1].run &&
      shared.length === 1
    ) {
      const old = previous.find((c) => c !== shared[0])!,
        next = codes.find((c) => c !== shared[0])!
      if (!aliases.has(next)) {
        const line = aliases.get(old)!
        line.push(next)
        aliases.set(next, line)
      }
    }
    for (const c of codes) if (!aliases.has(c)) aliases.set(c, [c])
    previous = codes
    last = n
  }
  // If two historical codes later face each other, keep the original series.
  for (const [, , totals] of track.points) {
    const [a, b] = Object.keys(totals)
    if (a && b && aliases.get(a) === aliases.get(b))
      for (const code of aliases.get(a)!) aliases.set(code, [code])
  }
  return aliases
}
type Posting = [
  start: number,
  until: number,
  tag: string,
  side: string,
  district: number,
  track: number,
  km: number,
  divs: number,
  soldiers: number,
  required: number,
  tanks: number,
  artillery: number,
  detail?: number[],
]
export type Series = {
  groundKeys?: string[]
  airKeys?: string[]
  frontKeys?: string[]
  postings: Posting[]
  supply?: number[][]
  fields: string[]
  values: Dict<((number | null)[] | null)[]>
  fronts: Dict<Track>
}
export type Area = [state: number, owner: string, controller: string, civ: number, mil: number, docks: number]
export type Nation = [
  side: string,
  war: number,
  rgb: number,
  capital: number,
  cosmetic: string,
  origin: string,
  party?: string,
]
export type Stack = [
  province: number,
  country: string,
  side: string,
  front: number,
  divisions: number,
  soldiers: number,
  required: number,
  tanks: number,
  artillery: number,
  wings: number,
  planes: number,
  ships: number,
  sailors: number,
  km: number,
  detail?: number[],
  airDetail?: number[],
]
export type War = [
  a: string,
  b: string,
  start: number,
  casualtiesA: number,
  casualtiesB: number,
  aStarted: number,
  missingA: number,
  missingB: number,
]
export type Frame = {
  frame: number
  nations: Dict<Nation>
  coalitions: Dict<string>
  areas: Area[]
  changes: [number, string][]
  stacks: Stack[]
  fronts: Front[]
  wars: War[]
}
export type Province = [
  id: number,
  x: number,
  y: number,
  state: number,
  continent: number,
  land: number,
  blocked: number,
  mass: number,
  terrain: string,
]
export type Atlas = {
  width: number
  height: number
  provinces: Province[]
  borders: Dict<number[]>
  colors: Dict<number>
  leaders?: Dict<[frame: number, tag: string][]>
}
export type Labels = {
  fallback?: boolean
  countries: Dict<string>
  states: Dict<string>
  cities: Dict<string>
  vp: Dict<number>
  equipment: Dict<string>
  factions: Dict<string>
  terms?: Dict<string>
  regions?: Dict<string>
  zone?: Dict<number>
}
export type Flags = { flags?: Dict<string>; divisions?: Dict<string>; ships?: Dict<string> }
export type Point = { x: number; y: number }
export type Camera = Point & { scale: number }
export type Moment = { left: Snapshot; right: Snapshot; t: number; clock: number }
export type Lens =
  | 'fronts'
  | 'political'
  | 'alliances'
  | 'ownership'
  | 'occupation'
  | 'density'
  | 'armor'
  | 'air'
  | 'navy'
  | 'industry'
  | 'victory'
  | 'terrain'
export type Options = {
  paperColors?: Dict<number>
  theme: 'neon' | 'paper'
  lens: Lens
  army: boolean
  garrisons: boolean
  air: boolean
  fleet: boolean
  episodes: boolean
  contacts: boolean
  labels: boolean
  industry: boolean
  cities: boolean
  relief: boolean
  borders: boolean
  grid: boolean
  filter: string
  strength: boolean
  counter: string
  extra: string[]
  compact: boolean
  frontScope: 'all' | 'major' | 'selected'
}
export const DEFAULT_OPTIONS: Options = {
  theme: 'paper',
  lens: 'fronts',
  army: false,
  garrisons: false,
  air: false,
  fleet: false,
  episodes: true,
  contacts: true,
  labels: false,
  industry: true,
  cities: false,
  relief: true,
  borders: false,
  grid: false,
  filter: '',
  strength: true,
  counter: 'soldiers',
  extra: ['tanks', 'field_artillery', 'planes'],
  compact: false,
  frontScope: 'all',
}
export type Selection =
  | { kind: 'front'; track: number }
  | { kind: 'province'; id: number }
  | { kind: 'country'; code: string }
  | { kind: 'garrison'; code: string; district: number }
  | { kind: 'summary' }
export const empty: Counts = {
  divisions: 0,
  soldiers: 0,
  required: 0,
  tanks: 0,
  planes: 0,
  wings: 0,
  field_artillery: 0,
}
export const axes = Object.keys(empty) as (keyof Counts)[]
export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export function blend(a: number | null | undefined, b: number | null | undefined, t: number): number | null {
  if (a == null) return null
  return t && b != null ? lerp(a, b, t) : a
}
export function mixTotals(a: Counts = empty, b: Counts = empty, t: number): Counts {
  if (!t) return a
  const v = { ...a }
  for (const k of axes) v[k] = lerp(a[k], b[k], t)
  return v
}
export async function request<T>(path: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    signal,
    ...(body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Replay': '1' },
          body: JSON.stringify(body),
        }),
  })
  if (!res.ok) {
    const e = await res.json().catch(() => null)
    throw Error(e?.error ? diagnostic(e.error) : msg.httpError(res.status))
  }
  return res.json()
}
export const getLibrary = (signal?: AbortSignal) => request<Library>('/api/library', signal)
export function playable(c: Campaign, job?: Job | null) {
  return !c.archived && !(job?.status === 'running' && job.id === c.id && job.action !== 'images')
}
export function api(c: Campaign, route: string) {
  const extra =
    c.camps && /^(forces|flights|economy|trade-history|inventory|losses|battles)\//.test(route)
      ? `${route.includes('?') ? '&' : '?'}camps=${encodeURIComponent(c.camps)}`
      : ''
  const path = `/api/${encodeURIComponent(c.id)}/${route}${extra}`
  return c.revision ? `${path}${path.includes('?') ? '&' : '?'}rev=${encodeURIComponent(c.revision)}` : path
}
export const urlParams = () => new URLSearchParams(location.hash.slice(1))
export function saveParams(params: Record<string, string | number | undefined>) {
  const p = urlParams()
  for (const [key, v] of Object.entries(params))
    if (v === undefined || v === '') p.delete(key)
    else p.set(key, String(v))
  history.replaceState(history.state, '', `#${p.toString()}`)
}
export function frameAt(c: Campaign) {
  const hash = urlParams()
  const id = Number(hash.get('frame'))
  return hash.get('id') === c.id && Number.isInteger(id) && id > 0 && id <= c.count ? id : c.featured
}
export function parseRaster(buf: ArrayBuffer) {
  const [w, h, size, mask] = new Uint32Array(buf, 0, 4),
    n = w * h
  const ids = size === 2 ? new Uint16Array(buf, 16, n) : new Uint32Array(buf, 16, n)
  const height = mask & 1 ? new Uint8Array(buf, 16 + n * size, n) : null
  const rivers = mask & 2 ? new Uint8Array(buf, 16 + n * (size + (mask & 1)), n) : null
  return { w, h, ids, height, rivers }
}
export type Raster = ReturnType<typeof parseRaster>
// Calendar in the save is fixed at 365 days. Never use JS leap years or a local timezone.
const months = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
export const monthNames = msg.months
export const pad = (n: number) => String(n).padStart(2, '0')
export function parts(date: string) {
  const [y, m, d, h] = date.split(/[- :]/).map(Number)
  return { y, m, d, h }
}
export function addHours(date: string, dt: number) {
  if (!dt) return date
  let { y, m, d, h } = parts(date)
  h += Math.floor(dt + 1e-7)
  d += Math.floor(h / 24)
  h %= 24
  while (d > months[m - 1]) {
    d -= months[m - 1]
    if (++m > 12) {
      m = 1
      y++
    }
  }
  return `${y}-${pad(m)}-${pad(d)} ${pad(h)}:00`
}
export function dateLabel(date: string, form: 'full' | 'short' | 'mini' | 'numbers' | 'month' = 'full') {
  const { y, m, d } = parts(date)
  if (form === 'numbers') return msg.numericDate(pad(d), pad(m), y)
  const name = (form === 'full' ? monthNames : msg.shortMonths)[m - 1] || ''
  if (form === 'month') return msg.monthYear(name, y)
  if (form === 'mini') return msg.dayMonth(d, name)
  return msg.calendarDate(d, name, y)
}
export const numFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 0, useGrouping: 'always' })
const decFmt = [0, 1, 2, 3, 4, 5].map(
  (maximumFractionDigits) => new Intl.NumberFormat(locale, { maximumFractionDigits, useGrouping: 'always' }),
)
export function fmt(n?: number | null, places = 0) {
  return n == null || !Number.isFinite(n) ? '—' : decFmt[places].format(n || 0).replaceAll('\u00a0', '\u202f')
}
export function compact(n?: number | null, places = 1) {
  if (n == null) return '—'
  const v = Math.abs(n)
  return v >= 1e9
    ? msg.billions(fmt(n / 1e9, places))
    : v >= 1e6
      ? msg.millions(fmt(n / 1e6, places))
      : v >= 1e4
        ? msg.thousands(fmt(n / 1e3, places))
        : fmt(n)
}
export const abbreviated = (n: number) =>
  Math.abs(n) >= 1e6
    ? msg.shortMillions(fmt(n / 1e6, 2))
    : Math.abs(n) >= 10000
      ? msg.shortThousands(fmt(n / 1e3, 1))
      : fmt(n)
export const signed = (n: number, places = 0) => (n > 0 ? '+' : '') + fmt(n, places)
export const keyText = (key: string) =>
  key?.replaceAll('_', ' ').replace(/^./u, (c) => c.toUpperCase()) || '—'
export const norm = (s: string) => s.toLocaleLowerCase(locale).replaceAll('ё', 'е')
export const matches = (s: string, q: string) => norm(s).includes(norm(q.trim()))
export const faction = (tag: string) => tag?.startsWith('F:')
export function runTime(frames: Stamp[]) {
  const x: number[] = [0]
  for (let i = 1; i < frames.length; i++)
    x[i] =
      x[i - 1] +
      (frames[i].run === frames[i - 1].run ? Math.max(1, frames[i].hours - frames[i - 1].hours) : 24)
  return x
}
export function locate(x: number[], clock: number) {
  let l = 0,
    r = x.length
  while (l < r - 1) {
    const m = (l + r) >> 1
    if (x[m] <= clock) l = m
    else r = m
  }
  return l
}
export function nearest(x: number[], clock: number) {
  const l = locate(x, clock)
  return l + Number(l + 1 < x.length && clock - x[l] > x[l + 1] - clock)
}

export const garrisonKey = (code: string, district: number) => `${code}/${district}`
export type Garrison = { code: string; district: number; n: Counts; stacks: Stack[]; center: number }
function groundUnits(n: Counts, v: Stack | Posting, offset: number) {
  n.divisions += v[offset] as number
  n.soldiers += v[offset + 1] as number
  n.required += v[offset + 2] as number
  n.tanks += v[offset + 3] as number
  n.field_artillery += v[offset + 4] as number
}
export function equipment(n: Counts, values: number[] | undefined, keys?: string[]) {
  if (!values || !keys) return
  for (let j = 0; j < keys.length; j++) {
    const qty = values[j],
      k = keys[j]
    if (qty) n[k] = (n[k] || 0) + qty
  }
}
function tally(n: Counts, v: Posting, keys: string[]) {
  groundUnits(n, v, 7)
  equipment(n, v[12], keys)
}
export function readCount(n: Counts, k: string, fields: Series): number | null {
  if (k === supplyKey) return supplyRatio(n)
  if (k === 'fill') return n.required ? (100 * n.soldiers) / n.required : null
  if (k === 'hardness' || k === 'mobile_share') {
    const value = k === 'hardness' ? n.hardness_sum : n.mobile_battalions
    return n.line_battalions ? (100 * (value || 0)) / n.line_battalions : null
  }
  return n[k] ?? (fields.groundKeys?.includes(k) || fields.airKeys?.includes(k) ? 0 : null)
}
const groundless = (n: Counts, fields: Series) => {
  const reset: Counts = { ...empty, wings: n.wings, planes: n.planes }
  for (const k of fields.airKeys || []) reset[k] = n[k] || 0
  // Combat history and missions belong to the line, independent of the unit cutoff.
  for (const k of fields.frontKeys || []) if (n[k] != null) reset[k] = n[k]
  if (n.air_gaps) reset.air_gaps = n.air_gaps
  return reset
}
export class Snapshot {
  legacyDamage?: Dict<number[]> | null
  readonly localSides?: Map<string, string>
  garrisons = new Map<string, Garrison>()
  origin: Stack[]
  radius = -1
  regroup(repo: Replay) {
    if (repo.radius === this.radius) return
    this.radius = repo.radius
    this.garrisons.clear()
    this.units.clear()
    const local = new Map<number, Front>()
    for (const f of this.data.fronts) {
      local.set(f.id, f)
      for (const side of [f.a, f.b]) f.totals[side] = groundless(f.totals[side] || empty, repo.series)
    }
    const largest = new Map<Garrison, number>()
    this.data.stacks = this.origin.map((stack) => {
      const u = stack[4] && stack[13] > repo.radius ? ([...stack] as Stack) : stack
      if (u !== stack) u[3] = 0
      const [p, , side, front, divisions] = u
      let at = this.units.get(p)
      if (!at) {
        at = []
        this.units.set(p, at)
      }
      at.push(u)
      if (!divisions) return u
      const af = local.get(front)?.totals[side]
      if (af) {
        groundUnits(af, u, 4)
        equipment(af, u[14], repo.series.groundKeys)
        return u
      }
      const district = repo.district(p),
        key = garrisonKey(side, district)
      let g = this.garrisons.get(key)
      if (!g) {
        g = { code: side, district, n: { ...empty }, stacks: [], center: p }
        this.garrisons.set(key, g)
      }
      g.stacks.push(u)
      groundUnits(g.n, u, 4)
      equipment(g.n, u[14], repo.series.groundKeys)
      if ((largest.get(g) || 0) < u[5]) {
        largest.set(g, u[5])
        g.center = p
      }
      return u
    })
    // Match the historical posting index after the same radius and camp mapping.
    if (repo.series.supply?.length) {
      for (const f of this.data.fronts)
        for (const code of [f.a, f.b]) repo.copySupply(f.totals[code], this.i, code, f.track)
      for (const g of this.garrisons.values()) repo.copySupply(g.n, this.i, g.code, 0, g.district)
    }
  }
  controller: Uint32Array
  owner: Uint32Array
  areas: Area[] = []
  tracks: Map<number, Front>
  capitals = new Map<number, string>()
  units = new Map<number, Stack[]>()
  stamp: Stamp
  i: number
  constructor(
    readonly data: Frame,
    repo: Replay,
  ) {
    if (repo.plan) this.localSides = groupFrame(data, repo.meta, repo.plan)
    this.i = data.frame - 1
    this.stamp = repo.meta.frames[this.i]
    this.tracks = new Map(data.fronts.map((f) => [f.track, f]))
    for (const f of data.fronts) {
      for (const code of [f.a, f.b]) {
        for (const k of repo.series.frontKeys || []) {
          if (ledgerKey(k) || k === weekPeople) {
            const value = repo.atIndex(code, k, this.i, f.track)
            if (value != null) f.totals[code][k] = value
          }
        }
      }
    }
    const ctrl = new Uint32Array(repo.prov.length),
      own = new Uint32Array(ctrl.length)
    for (const area of data.areas) this.areas[area[0]] = area
    for (const [id, , , state] of repo.atlas.provinces) {
      const a = this.areas[state]
      if (a) {
        ctrl[id] = repo.index[a[2]]
        own[id] = repo.index[a[1]]
      }
    }
    for (const [id, tag] of data.changes) ctrl[id] = repo.index[tag]
    for (const [id, , , , , land] of repo.atlas.provinces) if (!land) ctrl[id] = own[id] = 0
    this.controller = ctrl
    this.owner = own
    for (const [tag, n] of Object.entries(data.nations))
      if (n[3] && this.areas[n[3]]?.[1] === tag) {
        const id = repo.stateCities[n[3]]?.[0]
        if (id && ctrl[id] === repo.index[tag]) this.capitals.set(id, tag)
      }
    this.origin = data.stacks
    this.regroup(repo)
  }
}

export type FactoryConversion = { tag: string; end: number; points: [frame: number, total: number][] }
type ClashData = [frame: number, province: number, elapsed: number][]
const noClashes: readonly [number, number][] = []

export class Replay {
  readonly losses: CountryLosses
  prov: Province[] = []
  stateCities: number[][] = []
  cities: number[] = []
  index: Dict<number> = {}
  codes: string[] = ['']
  fields: Dict<number> = {}
  clock: number[]
  duration: number
  #cache = new Map<number, Snapshot>()
  #pending = new Map<number, Promise<Snapshot>>()
  #clashes: [number, number][][] = []
  #tracks = new Map<number, Map<number, [number, number, Dict<Counts>]>>()
  #identities = new Map<number, Map<string, string[]>>()
  radius = -1
  #groups = new Map<string, Map<number, Counts>>()
  clashesAt(i: number): readonly [province: number, hour: number][] {
    return this.#clashes[i] ?? noClashes
  }
  district(p: number) {
    const pr = this.prov[p]
    return pr?.[5] ? this.labels.zone?.[p] || -pr[3] || 0 : 0
  }
  zone(id: number) {
    return id === 0
      ? msg.inTransitOrPositionUnknown
      : id < 0
        ? this.state(-id)
        : this.labels.regions?.[id] || msg.regionId(id)
  }
  // Reuse the interval index when the user changes the cutoff. This is
  // intentionally independent of decoded map frames and the animation loop.
  setRadius(km: number) {
    if (this.radius === km) return
    this.radius = km
    this.#groups.clear()
    for (const f of Object.values(this.series.fronts))
      for (const [, , totals] of f.points) {
        for (const side of Object.keys(totals)) totals[side] = groundless(totals[side], this.series)
      }
    this.applyPostings(km, false)
  }
  private applyPostings(km: number, supplyOnly: boolean) {
    for (const [j, v] of this.series.postings.entries()) {
      const run = this.series.supply?.[j]
      const [from, to, , side, district, track, distance] = v
      const points = distance <= km && track ? this.#tracks.get(track) : null
      if (points) {
        for (let i = from; i < to; i++) {
          const totals = points.get(i)?.[2]
          const t = totals?.[side] ?? (this.plan && totals?.[campAt(this.plan, side, i + 1) ?? side])
          if (t) {
            if (!supplyOnly) tally(t, v, this.series.groundKeys || [])
            addSupply(t, run, i - from)
          }
        }
      } else {
        for (let i = from; i < to; i++) {
          const code = this.plan ? (campAt(this.plan, side, i + 1) ?? v[2]) : side
          const key = garrisonKey(code, district)
          let g = this.#groups.get(key)
          if (!g) {
            g = new Map()
            this.#groups.set(key, g)
          }
          let n = g.get(i)
          if (!n) {
            n = { ...empty }
            g.set(i, n)
          }
          if (!supplyOnly) tally(n, v, this.series.groundKeys || [])
          addSupply(n, run, i - from)
        }
      }
    }
    for (const s of this.#cache.values()) {
      if (supplyOnly) s.radius = -1
      s.regroup(this)
    }
  }
  copySupply(target: Counts, i: number, code: string, track: number, district = 0) {
    const n = track
      ? this.#tracks.get(track)?.get(i)?.[2][code]
      : this.#groups.get(garrisonKey(code, district))?.get(i)
    if (n && n.divisions === target.divisions) {
      for (const k of ['supply_need', 'supply_met', 'supply_gap']) if (n[k] != null) target[k] = n[k]
    } else if (target.divisions) target.supply_gap = 1
  }
  garrison(code: string, district: number, k: string, i: number) {
    return readCount(this.#groups.get(garrisonKey(code, district))?.get(i) || empty, k, this.series)
  }
  constructor(
    readonly c: Campaign,
    readonly meta: Meta,
    readonly atlas: Atlas,
    readonly labels: Labels,
    readonly series: Series,
    readonly raster: Raster,
    readonly flags: Flags,
    initial: Frame,
    clashes: ClashData = [],
    readonly plan?: CampPlan,
    costs?: LossData,
    readonly frontLines: FrontLines = {},
    navy?: NavalLedger,
    readonly conversions: FactoryConversion[] = [],
  ) {
    addFrontLosses(meta, series, costs)
    if (plan) groupReplay(meta, series, plan, (tag) => this.name(tag), c.campNames?.[plan.anchor])
    this.losses = new CountryLosses(meta, series, costs, plan, navy)
    this.clock = runTime(meta.frames)
    this.duration = this.clock.at(-1)!
    for (const tag of meta.tags) this.index[tag] = this.codes.push(tag) - 1
    series.fields.forEach((k, i) => (this.fields[k] = i))
    for (const row of atlas.provinces) this.prov[row[0]] = row
    // Offsets start at the preceding save, even after a rollback or repeated date.
    for (const row of Array.isArray(clashes) ? clashes : []) {
      if (!Array.isArray(row)) continue
      const [frame, province, elapsed] = row,
        i = frame - 1,
        left = meta.frames[i - 1],
        right = meta.frames[i]
      if (left && right && left.run === right.run && elapsed > 0 && elapsed <= right.hours - left.hours)
        (this.#clashes[i] ??= []).push([province, this.clock[i - 1] + elapsed])
    }
    this.cities = Object.keys(labels.cities)
      .map(Number)
      .filter((id) => this.prov[id]?.[3])
      .sort((a, b) => (labels.vp[b] || 0) - (labels.vp[a] || 0))
    for (const id of this.cities) (this.stateCities[this.prov[id][3]] ??= []).push(id)
    for (const [key, track] of Object.entries(series.fronts))
      this.#tracks.set(+key, new Map(track.points.map((p) => [p[0] - 1, p])))
    this.setRadius(clamp(Math.round(Number(urlParams().get('km') ?? 1000)) || 1000, 1, 50000))
    this.#cache.set(initial.frame - 1, new Snapshot(initial, this))
  }
  async loadSupply(signal: AbortSignal) {
    const data = await request<SupplyData>(api(this.c, 'supply?v=1'), signal).catch(() => undefined)
    if (
      this.series.supply?.length ||
      !data?.runs?.length ||
      data.runs.length !== this.series.postings.length ||
      signal.aborted
    )
      return
    this.series.supply = data.runs
    // A late response must never retally the divisions or the loss ledger.
    this.applyPostings(this.radius, true)
  }
  static async load(c: Campaign, signal: AbortSignal, deferSupply = false) {
    const get = <T>(k: string) => request<T>(api(c, k), signal)
    const raw = async () => {
      const res = await fetch(api(c, 'raster'), { signal })
      if (!res.ok) throw Error(msg.couldNotReadMap)
      return parseRaster(await res.arrayBuffer())
    }
    const initial = frameAt(c)
    const replay = new Replay(
      c,
      ...(await Promise.all([
        // Older imports can acquire new journal entries without changing the save data.
        get<Meta>(`meta?events=${c.events}`),
        get<Atlas>('atlas?palette=2'),
        get<Labels>(`labels?lang=${language}&countries=2`),
        get<Series>('series?combat=2&industry=1'),
        raw(),
        get<Flags>('flags?display=1'),
        get<Frame>(`frame/${initial}?combat=2`),
        get<ClashData>('clashes').catch(() => {
          signal.throwIfAborted()
          return []
        }),
        c.camps ? get<CampPlan>(`camps?anchor=${encodeURIComponent(c.camps)}`) : undefined,
        get<LossData>('replacement?v=4').catch(() => {
          signal.throwIfAborted()
          return undefined
        }),
        get<FrontLines>('front-lines').catch(() => {
          signal.throwIfAborted()
          return undefined
        }),
        get<NavalLedger>('naval?v=1').catch(() => {
          signal.throwIfAborted()
          return undefined
        }),
        get<FactoryConversion[]>('factory-conversions?v=1').catch(() => {
          signal.throwIfAborted()
          return []
        }),
      ])),
    )
    // Interactive playback can start while an old recording is being indexed.
    // Film exports wait so a given frame always shows the same values.
    replay.series.supply = []
    if (!deferSupply) await replay.loadSupply(signal)
    await Promise.all([
      replay.fetchWindow(initial - 1),
      replay.#withDamage(replay.#cache.get(initial - 1)!, signal),
    ])
    return replay
  }
  // Old indexes can reconstruct the visible saves from their frozen rules
  // without waiting for a full campaign scan or writing back to the library.
  async #withDamage(s: Snapshot, signal?: AbortSignal) {
    if (this.fields.capacity_civ != null && this.fields.damaged_civ == null)
      s.legacyDamage = await request<Dict<number[]> | null>(
        api(this.c, `factory-damage/${s.i + 1}?v=1`),
        signal,
      ).catch(() => null)
    return s
  }
  async fetchWindow(i: number) {
    // An unavailable neighbour must not make the source save inaccessible.
    const run = this.meta.frames[i]?.run
    await Promise.all(
      neighbourhood.map((k) =>
        this.meta.frames[i + k]?.run === run ? this.fetch(i + k).catch(() => {}) : undefined,
      ),
    )
  }
  has(i: number) {
    return this.#cache.has(i)
  }
  async fetch(i: number) {
    if (i < 0 || i >= this.c.count || this.has(i)) return
    if (!this.#pending.has(i))
      this.#pending.set(
        i,
        request<Frame>(api(this.c, `frame/${i + 1}?combat=2`)).then((d) =>
          this.#withDamage(new Snapshot(d, this)),
        ),
      )
    try {
      const frame = await this.#pending.get(i)!
      frame.regroup(this)
      this.#cache.set(i, frame)
      if (this.#cache.size > 64) {
        let far = i
        for (const k of this.#cache.keys()) if (Math.abs(k - i) > Math.abs(far - i)) far = k
        this.#cache.delete(far)
      }
    } finally {
      this.#pending.delete(i)
    }
  }
  lookAhead(i: number, speed: number) {
    if (this.#pending.size >= 4) return
    const n = clamp(Math.ceil(speed / 24), 6, 16)
    for (let j = i + 1; j <= i + n && this.#pending.size < 4; j++)
      if (!this.#pending.has(j)) void this.fetch(j).catch(() => {})
  }
  at(clock: number): Moment | null {
    const i = locate(this.clock, clock),
      left = this.#cache.get(i)
    if (!left) return null
    const step = this.clock[i + 1] - this.clock[i]
    const t =
      step > 0 && this.meta.frames[i + 1].run === left.stamp.run
        ? clamp((clock - this.clock[i]) / step, 0, 1)
        : 0
    const right = t > 0 ? this.#cache.get(i + 1) : left
    if (!right) return null
    return { left, right, t, clock }
  }
  date(clock: number) {
    const i = locate(this.clock, clock),
      a = this.meta.frames[i]
    return addHours(a.date, this.meta.frames[i + 1]?.run === a.run ? clock - this.clock[i] : 0)
  }
  name(code: string, s?: Snapshot) {
    if (!code) return '—'
    if (!faction(code)) return this.labels.countries[code] || code
    const k = s?.data.coalitions[code] || this.meta.factions[code]?.name
    return this.labels.factions[k] || k || code
  }
  city(id: number) {
    return this.labels.cities[id] || this.labels.states[this.prov[id]?.[3]] || `#${id}`
  }
  state(id: number) {
    return this.labels.states[id] || msg.stateId(id)
  }
  term(k: string) {
    return this.labels.terms?.[k] || this.labels.equipment[k] || keyText(k)
  }
  flag(code: string, s: Snapshot) {
    const n = s.data.nations[code]
    if (n) return this.nationalFlag(code, n[4], n[5], n[6])
  }
  nationalFlag(code: string, cosmetic: string, original: string, party?: string) {
    const flags = this.flags.flags
    if (!flags) return
    for (const k of [cosmetic, code, original])
      if (k) {
        const src = flags[`${k}_${party}`] || flags[k]
        if (src) return src
      }
  }
  frontIdentities(track: number) {
    if (!this.#identities.has(track))
      this.#identities.set(track, frontIdentities(this.series.fronts[track], this.meta.frames))
    return this.#identities.get(track)!
  }
  frontActor(track: number, code: string, i: number) {
    const totals = this.#tracks.get(track)?.get(i)?.[2]
    if (!totals || totals[code]) return code
    return (
      this.frontIdentities(track)
        .get(code)
        ?.find((c) => totals[c]) ?? code
    )
  }
  frontCodes(track: number, i?: number) {
    const points = this.series.fronts[track]?.points
    if (!points) return []
    if (i != null) {
      const point = this.#tracks.get(track)?.get(i) ?? (i < points[0][0] ? points[0] : points.at(-1)!)
      return Object.keys(point[2])
    }
    return Array.from(new Set(points.flatMap((point) => Object.keys(point[2]))))
  }
  atIndex(code: string, k: string, i: number, track?: number): number | null {
    if (!track && (k === weekPeople || ledgerKey(k))) return this.losses.value(code, k, i)
    if (!track) return this.series.values[code]?.[i]?.[this.fields[k]] ?? null
    const p = this.#tracks.get(track)?.get(i)
    if (!p) return null
    const totals = p[2][this.frontActor(track, code, i)]
    if (!totals) return null
    if (k === 'length') return p[1] * this.c.scale
    return readCount(totals, k, this.series)
  }
  value(m: Moment, code: string, k: string, track?: number) {
    if (track && k === supplyKey && m.t) {
      if (m.left.stamp.run !== m.right.stamp.run) return this.atIndex(code, k, m.left.i, track)
      const side = (i: number) =>
        this.#tracks.get(track)?.get(i)?.[2][this.frontActor(track, code, i)] ?? empty
      return mixSupply(side(m.left.i), side(m.right.i), m.t)
    }
    const a = this.atIndex(code, k, m.left.i, track)
    return m.t ? blend(a, this.atIndex(code, k, m.right.i, track), m.t) : a
  }
  title(f: Front, s: Snapshot) {
    const pair = [f.a, f.b].map((x) => s.data.coalitions[x] || x)
    if (
      pair.includes('faction_template_axis') &&
      pair.includes('faction_template_comintern') &&
      f.length > 250
    )
      return msg.easternFront
    const states = new Map<number, number>()
    for (const [, a, b] of f.edges)
      for (const p of [a, b]) {
        const id = this.prov[p][3]
        states.set(id, (states.get(id) || 0) + 1)
      }
    const names = [...states]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([id]) => this.state(id))
    return names.join(' · ') || msg.frontNumber(f.track)
  }
}
