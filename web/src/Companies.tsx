import { msg, locale } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Anchor,
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Crosshair,
  Layers3,
  MapPin,
  PackageOpen,
  Plane,
  Route,
  Search,
  Shield,
  Ship,
  Users,
  X,
} from 'lucide-react'
import { api, faction, fmt, keyText, norm, request } from './data'
import type { Dict, Replay } from './data'
import type { ReportProps } from './report'
import './companies.css'

type Design = {
  revision: number
  parent: number | null
  name: string
  type: string
  creator: string
  category: string
  modules: [string, string][]
}
type Template = {
  revision: number
  name: string
  country: string
  name_group: string
  battalions: [string, string][]
}
type BaseUnit = {
  id: number
  name: string
  name_type: number | null
  name_order: number | null
  type: string
  tag: string
  logical: string | null
  side: string
  province: number | null
  people: number
  required: number
  strength: number
  organisation: number
  experience: number
  stock: [number, number][]
}
type Posted = BaseUnit & {
  front: number | null
  nearest_front?: number
  reason: string
  distance_px: number | null
  fuel: number
  combat_tag: string
  combat_side: string
  origin_side: string
  tanks: number
  artillery: number
  planes: number
}
type Division = Posted & { template: number | null; personnel: [string, number, number][] }
type Wing = Posted & {
  base: number | null
  pool: number | null
  capacity: number
  transferring_to: number | null
  deployment: number
  base_state: number | null
  carrier: number | null
  carrier_province: number | null
  base_capacity: number | null
}
type Vessel = BaseUnit & {
  model: number | null
  model_name: string
  exile_tag: string
  critical_damage: number
  sunk_convoys: number
  fleet: number | null
  fleet_name: string | null
  force_type: number
  task_force: number | null
  task_force_name: string | null
  home_base: number | null
  mission: number | null
  activity: string | null
  repair_target: number | null
  task_force_fuel: number | null
  task_force_requested: number | null
}
type Unit = (Division & { kind: 'D' }) | (Wing & { kind: 'W' }) | (Vessel & { kind: 'S' })
type Kind = Unit['kind']
type View = Kind | 'M'
type Forces = {
  divisions: Division[]
  wings: Wing[]
  ships: Vessel[]
  templates: Dict<Template>
  models: Dict<Design>
}

const views = {
  M: [msg.companiesEquipment, Layers3],
  D: [msg.divisions, Shield],
  W: [msg.airWings, Plane],
  S: [msg.ships, Ship],
} as const
const categories = {
  tank: msg.tanks,
  gun: msg.artillery,
  air: msg.aircraft,
  ship: msg.ships,
  at: msg.at,
  aa: msg.aa,
  armor: msg.specialArmour,
  truck: msg.transport,
  infantry: msg.infantry,
  support: msg.support,
  other: msg.other,
}
type Category = keyof typeof categories
const order = Object.keys(categories) as Category[]
const reasons: Dict<string> = {
  no_base: msg.noBase,
  no_airport: msg.noAirfield,
  no_location: msg.unknownPosition,
  neutral: msg.neutral,
  impassable: msg.impassableTerrain,
  at_sea: msg.atSea,
  no_eligible_front: msg.noEligibleFront,
  distance: msg.outsideRadius,
  assigned: msg.atTheFront,
}
// Save enum in the order documented by MIN_NAVAL_MISSION_PRIO_TO_ASSIGN.
const missions = [
  msg.holdPosition,
  msg.patrol,
  msg.strikeForce,
  msg.convoyRaiding,
  msg.convoyEscort,
  msg.minelaying,
  msg.minesweeping,
  msg.exercises,
  msg.reserve,
  msg.navalInvasionSupport,
]
const activities: Dict<string> = {
  refitting: msg.refitting,
  reinforcing: msg.reinforcement,
  repairing: msg.repair,
}
const mission = (n: number | null) => (n == null ? msg.unknownMission : missions[n] || msg.mission(n))
const taskId = (u: Vessel) => (u.task_force == null ? '' : `${u.force_type}/${u.task_force}`)
const taskName = (u: Vessel) =>
  u.task_force_name || (u.task_force != null ? msg.taskForce(u.task_force) : msg.noTaskForce)
// Shorten only the generated Russian patterns in the roster. Keep saved names in the details.
const shortTask = (u: Vessel) =>
  taskName(u).replace(/^Оперативное соединение (\d+)(?: \(.+\))?$/, msg.shortTaskForce)
const shortFleet = (u: Vessel) =>
  u.fleet_name?.replace(/^(\d+ флот) государства .+$/, '$1') || (u.fleet ? msg.fleet(u.fleet) : '')
function ratio(n: number, d: number) {
  if (d <= 0) return '—'
  const share = (n / d) * 100
  if (n > 0 && share < 0.05) return `<${fmt(0.1, 1)} %`
  if (n < d && share >= 99.95) return `>${fmt(99.9, 1)} %`
  return `${fmt(share, 1)} %`
}
const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
const fold = (s: string) =>
  norm(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(?:№|#)\s*/g, '#')
    .replace(/[_\s\-–.]+/g, ' ')
    .trim()
const terms = (q: string) =>
  fold(q)
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .split(' ')
    .filter(Boolean)
const sum = <T,>(items: T[], value: (t: T) => number) => items.reduce((a, t) => a + value(t), 0)
// The save uses fixed-point equipment. Add the raw quantities, including fractional remainders.
const factor = 100_000
const quantity = (raw: number) => fmt(raw / factor, 5)

function category(kind: Kind, m?: Design): Category {
  if (kind === 'W') return 'air'
  if (kind === 'S') return 'ship'
  if (!m) return 'other'
  const { type: t, category: c } = m
  // Same exclusions as replay.forces.is_artillery. A tank destroyer is not a tank.
  if (c === 'tank') return 'tank'
  if (c === 'tank_destroyer' || c === 'anti_tank' || t.includes('anti_tank')) return 'at'
  if (c === 'tank_aa' || c === 'anti_air' || t.includes('anti_air')) return 'aa'
  if (
    c === 'artillery' ||
    c === 'tank_artillery' ||
    /^(artillery_equipment|rocket_artillery_equipment|motorized_rocket_equipment)/.test(t)
  )
    return 'gun'
  if (/^(armored_|armoured_|tank_)/.test(t) || c.startsWith('tank_')) return 'armor'
  if (/^(motorized_|mechanized_|truck_|train_)/.test(t)) return 'truck'
  if (t.startsWith('infantry_equipment')) return 'infantry'
  if (t.startsWith('support_equipment')) return 'support'
  return 'other'
}
function position(repo: Replay, id: number | null) {
  if (!id) return msg.unknownPosition
  const zone = repo.labels.zone?.[id]
  return (
    repo.labels.cities[id] ||
    repo.labels.states[repo.prov[id]?.[3]] ||
    (zone && repo.labels.regions?.[zone]) ||
    msg.provinceId(id)
  )
}
function designation(repo: Replay, u: Unit, t?: Template) {
  if (u.name) return u.name
  const suffix = `${u.name_type}:${u.name_order}`
  if (u.kind === 'D') return repo.flags.divisions?.[`${t?.name_group}:${suffix}`]
  if (u.kind === 'S') return repo.flags.ships?.[`${u.id}:${suffix}`]
}
function distance(r: RecordRow) {
  if (r.unit.kind === 'S' || r.unit.distance_px == null) return ''
  return r.km == null ? msg.pixels(fmt(r.unit.distance_px, 1)) : msg.kilometres(fmt(r.km, 1))
}

type Gear = { id: number; group: Category; title: string; type: string; design?: Design; search: string }
type Stock = { gear: Gear; raw: number }
type RecordRow = {
  unit: Unit
  name: string
  restored: boolean
  type: string
  template?: Template
  location: string
  assignment: string
  km: number | null
  stock: Stock[]
  search: string
}
function prepare(p: ReportProps, data: Forces) {
  const { repo, s, code, front } = p
  const scale = repo.c.scale
  const fronts = new Map(s.data.fronts.map((f) => [f.id, `${repo.title(f, s)} · №${f.track}`]))
  const gear = new Map<string, Gear>()
  const country = (tag: string) => `${tag} ${repo.name(tag, s)}`
  function model(kind: Kind, id: number) {
    const key = `${kind}/${id}`
    const cached = gear.get(key)
    if (cached) return cached
    const d = data.models[id],
      group = category(kind, d)
    const type = d?.type ? repo.term(d.type) : msg.unknownType
    const title = d?.name || (d?.type ? type : msg.modelNumber(id))
    const modules = d?.modules.map(([slot, m]) => `${slot} ${m} ${repo.term(slot)} ${repo.term(m)}`).join(' ')
    const search = fold(
      [
        `#${id}`,
        categories[group],
        title,
        type,
        d?.type,
        d?.category,
        d?.creator && country(d.creator),
        modules,
      ].join(' '),
    )
    const result = { id, group, title, type, design: d, search }
    gear.set(key, result)
    return result
  }
  function row(u: Unit): RecordRow {
    const t = u.kind === 'D' && u.template != null ? data.templates[u.template] : undefined
    const label = designation(repo, u, t)
    const name =
      label || `${u.kind === 'S' ? msg.ship : u.kind === 'W' ? msg.airWing : msg.division} №${u.id}`
    const type = u.kind === 'D' ? t?.name || u.type || msg.noTemplate : repo.term(u.type)
    const location = position(repo, u.province)
    const km = u.kind !== 'S' && u.distance_px != null && scale ? u.distance_px * scale : null
    const assignment =
      u.kind === 'S'
        ? (u.activity && (activities[u.activity] || keyText(u.activity))) || mission(u.mission)
        : u.front != null
          ? fronts.get(u.front) || msg.frontNumber(u.front)
          : reasons[u.reason] || keyText(u.reason)
    const amounts = new Map<number, number>()
    for (const [id, n] of u.stock) amounts.set(id, (amounts.get(id) || 0) + Math.round(n * factor))
    const stock = Array.from(amounts, ([id, raw]) => ({ gear: model(u.kind, id), raw })).sort(
      (a, b) => b.raw - a.raw,
    )
    const search = fold(
      [
        name,
        `#${u.id}`,
        type,
        u.type,
        location,
        `#${u.province}`,
        assignment,
        country(u.tag),
        u.province && repo.labels.states[repo.prov[u.province]?.[3]],
        u.kind === 'S'
          ? `${u.fleet_name} ${taskName(u)} ${taskId(u)} ${mission(u.mission)}`
          : country(u.combat_side),
        u.kind === 'D' ? t?.battalions.map(([, k]) => repo.term(k)).join(' ') : '',
      ].join(' '),
    )
    return {
      unit: u,
      name,
      restored: !!label && !u.name,
      type,
      template: t,
      location,
      assignment,
      km,
      stock,
      search,
    }
  }
  // A plain code in a front request filters by origin on the server. Volunteers follow combat_side here.
  const posted = (u: Posted) => front == null || !code || u.combat_side === code
  const D = data.divisions.filter(posted).map((u) => row({ ...u, kind: 'D' }))
  const W = data.wings.filter(posted).map((u) => row({ ...u, kind: 'W' }))
  const S = data.ships.map((u) => row({ ...u, kind: 'S' }))
  const all = [...D, ...W, ...S]
  const models = Array.from(gear.values())
  const soldiers = sum(D, (r) => r.unit.people),
    required = sum(D, (r) => r.unit.required)
  const airCrew = sum(W, (r) => r.unit.people),
    sailors = sum(S, (r) => r.unit.people)
  const totals = new Map<Category, number>()
  for (const r of all)
    for (const { gear: g, raw } of r.stock) totals.set(g.group, (totals.get(g.group) || 0) + raw)
  return { D, W, S, all, models, totals, soldiers, required, airCrew, sailors, fronts }
}
type Roster = ReturnType<typeof prepare>

function Flag({ p, tag }: { p: ReportProps; tag: string }) {
  const src = p.repo.flag(tag, p.s)
  return src ? (
    <img className="co-flag" alt={tag} title={p.repo.name(tag, p.s)} src={src} />
  ) : (
    <span className="co-code">{tag}</span>
  )
}
function Country({ p, tag }: { p: ReportProps; tag: string }) {
  return (
    <button className="co-link" onClick={() => p.select(tag)} title={msg.openDossierFor(tag)}>
      {!faction(tag) && <Flag p={p} tag={tag} />}
      {p.repo.name(tag, p.s)}
    </button>
  )
}
function Place({ p, id }: { p: ReportProps; id: number | null }) {
  return id && p.repo.prov[id] ? (
    <button className="co-link" onClick={() => p.go(id)} title={msg.showOnMap}>
      <MapPin size={14} />
      {position(p.repo, id)} <span className="co-code">#{id}</span>
    </button>
  ) : (
    <span>{position(p.repo, id)}</span>
  )
}
function Meter({ part, total }: { part: number; total: number }) {
  return (
    <span className="co-meter">
      <i style={{ width: `${total > 0 ? Math.max(0, Math.min(100, (100 * part) / total)) : 0}%` }} />
    </span>
  )
}
function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
}) {
  return (
    <label className="co-search">
      <Search size={15} />
      <input
        type="search"
        aria-label={placeholder}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
function Owner({
  p,
  rows,
  owner,
  change,
}: {
  p: ReportProps
  rows: RecordRow[]
  owner: string
  change: (tag: string) => void
}) {
  const tags = [...new Set(rows.map((r) => r.unit.tag))].sort((a, b) =>
    collator.compare(p.repo.name(a, p.s), p.repo.name(b, p.s)),
  )
  return tags.length > 1 ? (
    <select aria-label={msg.unitCountry} value={owner} onChange={(e) => change(e.target.value)}>
      <option value="">{msg.allCountries}</option>
      {tags.map((t) => (
        <option key={t} value={t}>
          {p.repo.name(t, p.s)}
        </option>
      ))}
    </select>
  ) : null
}
function Sort({
  options,
  value,
  change,
}: {
  options: Dict<string>
  value: string
  change: (v: string) => void
}) {
  const key = value.replace(/^-/, '')
  const desc = value.startsWith('-')
  return (
    <div className="co-sort">
      <select
        aria-label={msg.sort}
        value={key}
        onChange={(e) =>
          change((['name', 'place', 'distance', 'task'].includes(e.target.value) ? '' : '-') + e.target.value)
        }
      >
        {Object.entries(options).map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
      <button title={desc ? msg.ascending : msg.descending} onClick={() => change(desc ? key : '-' + key)}>
        {desc ? <ArrowDownWideNarrow size={16} /> : <ArrowUpWideNarrow size={16} />}
      </button>
    </div>
  )
}
function Page<T>({
  items,
  children,
  reset,
  summary,
}: {
  items: T[]
  children: (item: T) => ReactNode
  reset: () => void
  summary: ReactNode
}) {
  const [page, setPage] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const size = 24,
    count = Math.ceil(items.length / size),
    offset = page * size
  function move(to: number) {
    setPage(to)
    ref.current?.scrollIntoView({ block: 'start' })
  }
  const pager = count > 1 && (
    <div className="co-pages">
      <span>
        {fmt(offset + 1)}–{fmt(Math.min(offset + size, items.length))}
        {msg.of}
        {fmt(items.length)}
      </span>
      <button disabled={!page} title={msg.previousPage} onClick={() => move(page - 1)}>
        <ChevronLeft size={15} />
      </button>
      <select aria-label={msg.page} value={page} onChange={(e) => move(+e.target.value)}>
        {Array.from({ length: count }, (_, i) => (
          <option key={i} value={i}>
            {i + 1} / {count}
          </option>
        ))}
      </select>
      <button disabled={page + 1 === count} title={msg.nextPage} onClick={() => move(page + 1)}>
        <ChevronRight size={15} />
      </button>
    </div>
  )
  return (
    <div className="co-page" ref={ref}>
      <div className="co-overview">
        {summary}
        {pager}
      </div>
      {items.length ? (
        <div className="co-list" key={page}>
          {items.slice(offset, offset + size).map(children)}
        </div>
      ) : (
        <div className="co-message">
          <Search size={16} />
          {msg.noMatches}{' '}
          <button className="co-link" onClick={reset}>
            {msg.resetFilters}
          </button>
        </div>
      )}
      {pager}
    </div>
  )
}
function Disclosure({
  label,
  children,
  compact = false,
}: {
  label: ReactNode
  children: ReactNode
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`co-entry${compact ? ' co-nested' : ''}${open ? ' co-open' : ''}`}>
      <button className="co-expand" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <ChevronDown size={15} />
      </button>
      {open && <div className="co-detail">{children}</div>}
    </div>
  )
}

type Lot = { title: string; raw: number; holders: Map<RecordRow, number> }
type ModelLot = Lot & { gear: Gear }
type GroupLot = Lot & { key: string; group: Category; models: ModelLot[] }
function add(lot: Lot, r: RecordRow, amount: number) {
  lot.raw += amount
  lot.holders.set(r, (lot.holders.get(r) || 0) + amount)
}
function roleOf(g: Gear, r: RecordRow) {
  const model = g.design
  if (g.group === 'tank') {
    const weights: Dict<string> = {
      light: msg.light,
      medium: msg.medium,
      heavy: msg.heavy,
      super: msg.superHeavy,
      modern: msg.modern,
      amphibious: msg.amphibious,
    }
    return weights[model?.type.split('_')[0] || ''] || msg.otherTanks
  }
  if (g.group === 'gun') {
    if (model?.category === 'tank_artillery') return msg.selfPropelledArtillery
    if (model?.type.includes('rocket')) return msg.rocketArtillery
    if (model?.type.startsWith('artillery_equipment')) return msg.towedArtillery
    return msg.otherArtillery
  }
  if (g.group === 'air' || g.group === 'ship') return r.type
  return ''
}
function catalogue(
  rows: RecordRow[],
  group: Category | '',
  byType: boolean,
  owner: string,
  role: string,
  q: string,
) {
  const words = terms(q),
    models = new Map<Gear, ModelLot>(),
    amounts = new Map<Category, number>(),
    roles = new Map<string, number>()
  for (const r of rows) {
    if (owner && r.unit.tag !== owner) continue
    for (const { gear: g, raw } of r.stock) {
      amounts.set(g.group, (amounts.get(g.group) || 0) + raw)
      if (group && g.group !== group) continue
      const roleName = group && roleOf(g, r)
      if (roleName) {
        roles.set(roleName, (roles.get(roleName) || 0) + raw)
        const fighter = group === 'air' && r.unit.type.includes('fighter')
        if (fighter) roles.set(msg.allFighters, (roles.get(msg.allFighters) || 0) + raw)
        if (role && roleName !== role && !(role === msg.allFighters && fighter)) continue
      }
      if (words.length && !words.every((w) => g.search.includes(w) || r.search.includes(w))) continue
      let lot = models.get(g)
      if (!lot) {
        lot = { title: g.title, gear: g, raw: 0, holders: new Map() }
        models.set(g, lot)
      }
      add(lot, r, raw)
    }
  }
  const groups = new Map<string, GroupLot>()
  for (const m of models.values()) {
    const g = m.gear,
      type = byType ? g.design?.type : null
    const key = `${g.group}/${type || g.id}`
    let lot = groups.get(key)
    if (!lot) {
      lot = { key, group: g.group, title: type ? g.type : g.title, raw: 0, models: [], holders: new Map() }
      groups.set(key, lot)
    }
    lot.models.push(m)
    for (const [r, n] of m.holders) add(lot, r, n)
  }
  for (const lot of groups.values()) lot.models.sort((a, b) => b.raw - a.raw)
  return { items: [...groups.values()], amounts, roles, modelCount: models.size }
}
function DesignInfo({ p, g }: { p: ReportProps; g: Gear }) {
  const d = g.design
  if (!d)
    return (
      <p className="co-muted">
        {msg.design}
        {g.id}
        {msg.isMissingFromThisSave}
      </p>
    )
  return (
    <>
      <div className="co-line">
        <b>{g.type}</b>
        {d.creator && (
          <span>
            {msg.companiesDesigner}
            <Country p={p} tag={d.creator} />
          </span>
        )}
        <span>
          {msg.model}
          {g.id}
        </span>
        <span>
          {msg.companiesRevision}
          {d.revision}
        </span>
        {!!d.parent && (
          <span>
            {msg.companiesBase}
            {d.parent}
          </span>
        )}
      </div>
      <div className="co-keys">
        {d.type}
        {d.category !== d.type && ` · ${d.category}`}
      </div>
      {!!d.modules.length && (
        <div className="co-modules">
          {d.modules.map(([slot, m], i) => (
            <div key={i} title={`${slot} · ${m}`}>
              <span>{p.repo.term(slot)}</span>
              <b>{p.repo.term(m)}</b>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
function StockLabel({ p, item }: { p: ReportProps; item: Stock }) {
  const g = item.gear,
    creator = g.design?.creator
  return (
    <span className="co-stock-label">
      {creator && <Flag p={p} tag={creator} />}
      <span>
        {g.title} <small>№{g.id}</small>
      </span>
      <strong>{quantity(item.raw)}</strong>
    </span>
  )
}
function Holders({ p, lot, drill }: { p: ReportProps; lot: Lot; drill: (l: Lot) => void }) {
  const countries = new Map<string, number>(),
    roles = new Map<string, number>()
  for (const [r, n] of lot.holders) {
    countries.set(r.unit.tag, (countries.get(r.unit.tag) || 0) + n)
    if (r.unit.kind !== 'D') roles.set(r.type, (roles.get(r.type) || 0) + n)
  }
  return (
    <div className="co-holders">
      <button className="co-action" onClick={() => drill(lot)}>
        {msg.showUnits}
        {fmt(lot.holders.size)}
        <ChevronRight size={15} />
      </button>
      <div className="co-line">
        {[...countries]
          .sort((a, b) => b[1] - a[1])
          .map(([tag, n]) => (
            <span key={tag}>
              <Country p={p} tag={tag} /> <strong>{quantity(n)}</strong>
            </span>
          ))}
        {[...roles].map(([name, n]) => (
          <span key={name}>
            {name} <strong>{quantity(n)}</strong>
          </span>
        ))}
      </div>
    </div>
  )
}
function ModelList({
  p,
  data,
  group,
  choose,
  drill,
}: {
  p: ReportProps
  data: Roster
  group: Category | ''
  choose: (g: Category | '') => void
  drill: (l: Lot) => void
}) {
  const [q, setQuery] = useState(''),
    [owner, setOwner] = useState(''),
    [sort, setSort] = useState('-group')
  const [byType, setByType] = useState(false),
    [role, setRole] = useState('')
  const {
    items: unsorted,
    amounts,
    roles,
    modelCount,
  } = useMemo(() => catalogue(data.all, group, byType, owner, role, q), [data, group, byType, owner, role, q])
  const desc = sort.startsWith('-') ? -1 : 1,
    key = sort.replace(/^-/, '')
  const items = unsorted.toSorted((a, b) => {
    if (key === 'group' && a.group !== b.group) return order.indexOf(a.group) - order.indexOf(b.group)
    const diff =
      key === 'name'
        ? collator.compare(a.title, b.title)
        : key === 'units'
          ? a.holders.size - b.holders.size
          : a.raw - b.raw
    return desc * diff || a.models[0].gear.id - b.models[0].gear.id
  })
  const reset = () => {
    setQuery('')
    setOwner('')
    setRole('')
    choose('')
  }
  const noId = data.S.filter((r) => !r.stock.length && (!owner || owner === r.unit.tag)).length
  const available = order.filter((k) => data.totals.has(k) || group === k)
  const pick = (value: Category | '') => {
    choose(value)
    setRole('')
  }
  const roleLabel = group === 'air' ? msg.allRoles : msg.allClasses
  return (
    <>
      <div className="co-filters co-categories">
        <button aria-pressed={!group} onClick={() => pick('')}>
          {msg.all}
        </button>
        {available.map((k) => (
          <button key={k} aria-pressed={group === k} onClick={() => pick(group === k ? '' : k)}>
            {categories[k]} <strong>{quantity(amounts.get(k) || 0)}</strong>
          </button>
        ))}
      </div>
      <div className="co-tools">
        <select
          className="co-category-select"
          aria-label={msg.equipmentCategory}
          value={group}
          onChange={(e) => pick(e.target.value as Category | '')}
        >
          <option value="">{msg.allEquipment}</option>
          {available.map((k) => (
            <option key={k} value={k}>
              {categories[k]} · {quantity(amounts.get(k) || 0)}
            </option>
          ))}
        </select>
        <SearchBox value={q} onChange={setQuery} placeholder={msg.modelModuleCountryUnit} />
        <Owner
          p={p}
          rows={data.all}
          owner={owner}
          change={(v) => {
            setOwner(v)
            setRole('')
          }}
        />
        {(roles.size > 1 || role) && (
          <select
            aria-label={group === 'air' ? msg.wingRole : msg.equipmentClass}
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            <option value="">{roleLabel}</option>
            {[...roles]
              .sort((a, b) => b[1] - a[1])
              .map(([t, n]) => (
                <option key={t} value={t}>
                  {t} · {quantity(n)}
                </option>
              ))}
          </select>
        )}
        <Sort
          value={sort}
          change={setSort}
          options={{
            group: msg.byCategory,
            amount: msg.byQuantity,
            units: msg.byUnitCount,
            name: msg.byName,
          }}
        />
        <div className="co-switch">
          {[msg.models, msg.types].map((title, i) => (
            <button key={title} aria-pressed={byType === !!i} onClick={() => setByType(!!i)}>
              {title}
            </button>
          ))}
        </div>
      </div>
      <Page
        items={items}
        key={JSON.stringify([q, owner, group, sort, byType, role])}
        reset={reset}
        summary={
          <div className="co-line co-result">
            <span>
              {msg.bureauModels}
              <strong>{fmt(modelCount)}</strong>
            </span>
            {byType && (
              <span>
                {msg.companiesTypes}
                <strong>{fmt(items.length)}</strong>
              </span>
            )}
            {!!group && (
              <span>
                {msg.selected}
                <strong>{quantity(sum(items, (l) => l.raw))}</strong>
              </span>
            )}
            <span>{byType ? msg.categoryShare : msg.designerFlagCategoryShare}</span>
            {group === 'gun' && <span>{msg.includesSpGunsAndRocketLaunchers}</span>}
            {(group === 'ship' || !group) && !!noId && (
              <span className="co-warn">
                {msg.noDesign}
                {fmt(noId)}
                {msg.companiesShips}
              </span>
            )}
            {!!(owner || q || role || group) && (
              <button className="co-link" onClick={reset}>
                {msg.reset}
              </button>
            )}
          </div>
        }
      >
        {(lot) => {
          const g = lot.models[0].gear,
            creator = g.design?.creator,
            total = amounts.get(lot.group) || 0
          return (
            <Disclosure
              key={lot.key}
              label={
                <span className="co-gear-row" data-group={lot.group}>
                  <span className="co-gear-title">
                    <b>{lot.title}</b>
                    <small>
                      {categories[lot.group]}
                      {!byType && g.title !== g.type ? ` · ${g.type}` : ''}
                      {!byType && ` · №${g.id}`}
                    </small>
                  </span>
                  <span className="co-creator">
                    {byType ? (
                      <span>
                        {msg.bureauModels}
                        <strong>{fmt(lot.models.length)}</strong>
                      </span>
                    ) : creator ? (
                      <>
                        <Flag p={p} tag={creator} />
                        {p.repo.name(creator, p.s)}
                      </>
                    ) : (
                      '—'
                    )}
                  </span>
                  <span className="co-unit-count">
                    <small>{msg.companiesUnits}</small> <strong>{fmt(lot.holders.size)}</strong>
                  </span>
                  <span className="co-amount">
                    <strong>{quantity(lot.raw)}</strong>
                    <small>{ratio(lot.raw, total)}</small>
                    <Meter part={lot.raw} total={total} />
                  </span>
                </span>
              }
            >
              <Holders p={p} lot={lot} drill={drill} />
              {byType ? (
                <div className="co-stock">
                  {lot.models.map((m) => (
                    <Disclosure compact key={m.gear.id} label={<StockLabel p={p} item={m} />}>
                      <Holders p={p} lot={m} drill={drill} />
                      <DesignInfo p={p} g={m.gear} />
                    </Disclosure>
                  ))}
                </div>
              ) : (
                <DesignInfo p={p} g={g} />
              )}
            </Disclosure>
          )
        }}
      </Page>
    </>
  )
}

function Fact({ name, children, warn = false }: { name: string; children: ReactNode; warn?: boolean }) {
  return (
    <div>
      <span>{name}</span>
      <b className={warn ? 'co-warn' : undefined}>{children}</b>
    </div>
  )
}
function TemplateInfo({ p, t, u }: { p: ReportProps; t?: Template; u: Division }) {
  return (
    <>
      {t && (
        <section>
          <h4>
            {msg.template}
            {t.name || `№${u.template}`}
          </h4>
          <div className="co-line">
            {t.country && <Country p={p} tag={t.country} />}
            <span>
              №{u.template}
              {msg.companiesRevisionSuffix}
              {t.revision}
            </span>
          </div>
          {(['line', 'support'] as const).map((kind) => {
            const parts = t.battalions.filter(([k]) => k === kind).map(([, v]) => v)
            const counts = new Map<string, number>()
            for (const k of parts) counts.set(k, (counts.get(k) || 0) + 1)
            return (
              !!parts.length && (
                <div className="co-battalions" key={kind}>
                  <b>
                    {kind === 'line' ? msg.battalions : msg.supportCompanies} · {fmt(parts.length)}
                  </b>
                  {[...counts].map(([k, n]) => (
                    <span key={k} title={k}>
                      {p.repo.term(k)} <strong>×{fmt(n)}</strong>
                    </span>
                  ))}
                </div>
              )
            )
          })}
        </section>
      )}
      {!!u.personnel.length && (
        <div className="co-line">
          <span>{msg.manpowerByCountryActualRequired}</span>
          {u.personnel.map(([tag, n, max], i) => (
            <span key={i}>
              <Country p={p} tag={tag} />{' '}
              <strong>
                {fmt(n)} / {fmt(max)}
              </strong>
            </span>
          ))}
        </div>
      )}
    </>
  )
}
function FleetInfo({ p, u, data }: { p: ReportProps; u: Vessel; data: Roster }) {
  const peers = taskId(u) ? data.S.filter((r) => r.unit.kind === 'S' && taskId(r.unit) === taskId(u)) : []
  const wings = data.W.filter((r) => r.unit.kind === 'W' && r.unit.carrier === u.id)
  return (
    <>
      <section>
        <h4>
          {u.fleet_name || (u.fleet ? msg.fleet(u.fleet) : msg.navy)} · {taskName(u)}
        </h4>
        <div className="co-line">
          {taskId(u) && (
            <span>
              {msg.companiesTaskForce}
              {taskId(u)}
            </span>
          )}
          {!!peers.length && (
            <span>
              {msg.shipsSelected}
              <strong>{fmt(peers.length)}</strong>
            </span>
          )}
          {!!u.home_base && (
            <span>
              {msg.companiesBaseLabel}
              <Place p={p} id={u.home_base} />
            </span>
          )}
          {!!u.repair_target && (
            <span>
              {msg.repairPort}
              <Place p={p} id={u.repair_target} />
            </span>
          )}
          {u.exile_tag && (
            <span>
              {msg.companiesInExile}
              <Country p={p} tag={u.exile_tag} />
            </span>
          )}
        </div>
        <div className="co-facts">
          <Fact name={msg.taskForceMission}>
            {mission(u.mission)}
            {u.mission != null && ` · ${u.mission}`}
          </Fact>
          {u.activity && <Fact name={msg.status}>{activities[u.activity] || keyText(u.activity)}</Fact>}
          <Fact
            name={msg.taskForceFuelDemand}
            warn={
              u.task_force_fuel != null &&
              u.task_force_requested != null &&
              u.task_force_fuel < u.task_force_requested
            }
          >
            {fmt(u.task_force_fuel, 3)} / {fmt(u.task_force_requested, 3)}
          </Fact>
          <Fact name={msg.convoysSunk}>{fmt(u.sunk_convoys)}</Fact>
          <Fact name={msg.criticalDamage} warn={u.critical_damage > 0}>
            {fmt(u.critical_damage)}
          </Fact>
        </div>
      </section>
      {!!wings.length && (
        <div className="co-line">
          <span>{msg.onBoard}</span>
          {wings.map(
            ({ unit: w, name }) =>
              w.kind === 'W' && (
                <button key={w.id} className="co-link" onClick={() => p.route('W', w.id)}>
                  <Plane size={14} />
                  {name} · {fmt(w.planes, 5)}
                </button>
              ),
          )}
        </div>
      )}
    </>
  )
}
function BaseInfo({ p, u, data }: { p: ReportProps; u: Wing; data: Roster }) {
  const carrier = u.carrier && data.S.find((r) => r.unit.id === u.carrier)
  return (
    <div className="co-line">
      {u.base != null && (
        <span>
          {msg.companiesBaseLabelId}
          {u.base}
        </span>
      )}
      {!!u.base_state && <span>{p.repo.state(u.base_state)}</span>}
      {u.carrier ? (
        <button className="co-link" onClick={() => p.route('S', u.carrier!)}>
          <Anchor size={14} />
          {carrier ? carrier.name : msg.carrierId(u.carrier)}
        </button>
      ) : null}
      {u.base_capacity != null && (
        <span>
          {msg.baseCapacity}
          <strong>{fmt(u.base_capacity)}</strong>
        </span>
      )}
      {u.pool != null && (
        <span>
          {msg.group}
          {u.pool}
        </span>
      )}
      {!!u.transferring_to && (
        <span className="co-warn">
          {msg.rebasingBase}
          {u.transferring_to}
        </span>
      )}
      {!!u.deployment && (
        <span className="co-warn">
          {msg.deployment}
          {fmt(u.deployment)}
        </span>
      )}
    </div>
  )
}
function UnitInfo({ p, r, data }: { p: ReportProps; r: RecordRow; data: Roster }) {
  const u = r.unit,
    nearest = u.kind !== 'S' ? u.nearest_front : null
  const side = u.kind === 'S' ? u.side : u.combat_side
  const state = u.province && p.repo.prov[u.province]?.[3]
  return (
    <>
      <div className="co-actions">
        <button className="co-action" onClick={() => p.route(u.kind, u.id)}>
          <Route size={15} />
          {msg.unitHistory}
        </button>
        {u.province && p.repo.prov[u.province] ? (
          <button className="co-action" onClick={() => p.go(u.province!)}>
            <MapPin size={15} />
            {msg.companiesOnMap}
            {u.province}
          </button>
        ) : null}
        <span className="co-code">
          {u.kind} #{u.id}
        </span>
        {r.restored && (
          <span className="co-muted">
            {u.kind === 'S' ? msg.nameFromHistoricalDesign : msg.nameFromTemplateList}
          </span>
        )}
      </div>
      <div className="co-line">
        <span>
          {msg.companiesCountry}
          <Country p={p} tag={u.tag} />
        </span>
        {u.kind !== 'S' && u.combat_tag && u.combat_tag !== u.tag && (
          <span>
            {msg.fightsFor}
            <Country p={p} tag={u.combat_tag} />
          </span>
        )}
        {side && (
          <span>
            {u.kind === 'S' ? msg.side : msg.combatSide} <Country p={p} tag={side} />
          </span>
        )}
        {u.kind !== 'S' && u.origin_side && u.origin_side !== side && (
          <span>
            {msg.countrySide}
            <Country p={p} tag={u.origin_side} />
          </span>
        )}
        {u.logical && u.logical !== u.tag && (
          <span>
            {msg.command}
            <Country p={p} tag={u.logical} />
          </span>
        )}
      </div>
      <div className="co-line">
        <Place p={p} id={u.province} />
        {!!state && p.repo.state(state) !== r.location && <span>{p.repo.state(state)}</span>}
        {u.kind !== 'S' && (
          <>
            <span className={u.reason === 'distance' ? 'co-warn' : undefined}>{r.assignment}</span>
            {!!nearest && (
              <span>
                {msg.nearest}
                {data.fronts.get(nearest) || msg.companiesFront(nearest)}
              </span>
            )}
            {distance(r) && (
              <span>
                {u.kind === 'W' ? msg.baseToFront : msg.toFront} <strong>{distance(r)}</strong>
              </span>
            )}
            {u.kind === 'D' && u.reason === 'distance' && (
              <span>
                {msg.radius}
                <strong>
                  {fmt(p.radius)}
                  {msg.km}
                </strong>
              </span>
            )}
          </>
        )}
      </div>
      <div className="co-facts">
        <Fact name={u.kind === 'D' ? msg.manpowerRequired : u.kind === 'W' ? msg.manpower : msg.crewRequired}>
          {fmt(u.people)}
          {u.kind !== 'W' && ` / ${u.required > 0 ? fmt(u.required) : '—'}`}
        </Fact>
        {u.kind !== 'W' && u.required > u.people && (
          <Fact name={msg.manpowerShortage} warn>
            {fmt(u.required - u.people)}
          </Fact>
        )}
        {u.kind === 'W' ? (
          <Fact name={msg.aircraftWingSize}>
            {fmt(u.planes, 5)} / {fmt(u.capacity)}
          </Fact>
        ) : (
          <>
            <Fact name={msg.strengthHp}>{fmt(u.strength, 2)}</Fact>
            <Fact name={msg.organization}>{fmt(u.organisation, 2)}</Fact>
          </>
        )}
        <Fact name={msg.experience}>{fmt(u.experience, 2)}</Fact>
        {u.kind === 'D' && <Fact name={msg.fuel}>{fmt(u.fuel, 3)}</Fact>}
      </div>
      {u.kind === 'D' && <TemplateInfo p={p} t={r.template} u={u} />}
      {u.kind === 'S' && <FleetInfo p={p} u={u} data={data} />}
      {u.kind === 'W' && <BaseInfo p={p} u={u} data={data} />}
      <section>
        <h4>{u.kind === 'S' ? msg.shipDesign : msg.equipmentModels(fmt(r.stock.length))}</h4>
        {r.stock.length ? (
          <div className="co-stock">
            {r.stock.map((item) => (
              <Disclosure compact key={item.gear.id} label={<StockLabel p={p} item={item} />}>
                <DesignInfo p={p} g={item.gear} />
              </Disclosure>
            ))}
          </div>
        ) : (
          <p className="co-muted">{u.kind === 'S' ? msg.noDesignSpecified : msg.noEquipmentEntries}</p>
        )}
      </section>
    </>
  )
}

function UnitLabel({ p, r, amount }: { p: ReportProps; r: RecordRow; amount?: number }) {
  const u = r.unit,
    short = u.kind !== 'W' && u.required > u.people
  return (
    <span className="co-unit-row">
      <span className="co-title">
        <Flag p={p} tag={u.tag} />
        <span>
          <b>{r.name}</b>
          <small>
            {r.type}
            {u.kind === 'S' && u.model_name && ` · ${u.model_name}`}
          </small>
        </span>
      </span>
      <span className="co-station">
        <b>
          {r.location}
          {!!u.province && !r.location.endsWith(`№${u.province}`) && (
            <span className="co-code"> #{u.province}</span>
          )}
        </b>
        <small className={u.kind !== 'S' && u.reason === 'distance' ? 'co-warn' : undefined}>
          {distance(r) && `${distance(r)} · `}
          {r.assignment}
        </small>
      </span>
      <span className="co-crew">
        <strong>{fmt(u.people)}</strong>
        {u.kind !== 'W' && u.required > 0 && <span> / {fmt(u.required)}</span>}
        <small className={short ? 'co-warn' : undefined}>
          {u.kind === 'S' ? msg.crew : u.kind === 'D' ? msg.manpower : msg.personnel}{' '}
          {u.kind !== 'W' && u.required > 0 && ratio(u.people, u.required)}
        </small>
      </span>
      <span className="co-unit-stat">
        {amount != null ? (
          <>
            <strong>{quantity(amount)}</strong>
            <small>{msg.inUnit}</small>
          </>
        ) : u.kind === 'D' ? (
          <>
            <span>
              <strong>{fmt(u.tanks, 5)}</strong>
              {msg.boardTanks}
            </span>
            <span>
              <strong>{fmt(u.artillery, 5)}</strong>
              {msg.guns}
            </span>
          </>
        ) : u.kind === 'W' ? (
          <>
            <strong>{fmt(u.planes, 5)}</strong>
            <small className={u.transferring_to || u.deployment ? 'co-warn' : undefined}>
              {u.transferring_to
                ? msg.rebasing
                : u.deployment
                  ? msg.companiesDeployment
                  : u.carrier
                    ? msg.onBoard
                    : msg.companiesAircraft}
            </small>
          </>
        ) : (
          <>
            <b title={taskName(u)}>{shortTask(u)}</b>
            <small title={u.fleet_name || ''}>{shortFleet(u)}</small>
          </>
        )}
      </span>
    </span>
  )
}
const templateKey = (u: Unit) => (u.kind === 'D' ? String(u.template) : u.type)
const terrain = (p: ReportProps, u: Unit) => (u.province ? p.repo.prov[u.province]?.[5] : undefined)
function unitSort(r: RecordRow, key: string, lot?: Lot) {
  const u = r.unit
  switch (key) {
    case 'name':
      return r.name
    case 'place':
      return r.location
    case 'task':
      return u.kind === 'S' ? `${u.tag} ${shortFleet(u)} ${taskName(u)} ${taskId(u)}` : r.assignment
    case 'distance':
      return u.kind === 'S' ? null : u.distance_px
    case 'people':
      return u.people
    case 'short':
      return u.required - u.people
    case 'strength':
      return u.strength
    case 'org':
      return u.organisation
    case 'exp':
      return u.experience
    case 'sunk':
      return u.kind === 'S' ? u.sunk_convoys : null
    case 'tanks':
      return u.kind === 'D' ? u.tanks : null
    case 'gun':
      return u.kind === 'D' ? u.artillery : null
    case 'planes':
      return u.kind === 'W' ? u.planes : null
    case 'amount':
      return lot?.holders.get(r) ?? null
    default:
      return u.id
  }
}
function unitOptions(kind: Kind, lot?: Lot) {
  const options: Dict<string> = {}
  if (lot) options.amount = msg.inUnit
  Object.assign(options, { name: msg.companiesByName, place: msg.byPosition, people: msg.byManpower })
  if (kind === 'D') Object.assign(options, { tanks: msg.byTanks, gun: msg.byArtillery })
  if (kind === 'W') options.planes = msg.byAircraft
  if (kind === 'S') Object.assign(options, { task: msg.byTaskForce, sunk: msg.byConvoys })
  if (kind !== 'W')
    Object.assign(options, {
      short: msg.byManpowerShortage,
      strength: msg.byStrength,
      org: msg.byOrganization,
    })
  if (kind !== 'S') options.distance = msg.toFront
  return { ...options, exp: msg.byExperience, id: msg.byNumber }
}
function UnitList({
  p,
  data,
  kind,
  lot,
  back,
}: {
  p: ReportProps
  data: Roster
  kind: Kind
  lot?: Lot
  back: () => void
}) {
  const [q, setQuery] = useState(''),
    [owner, setOwner] = useState(''),
    [type, setType] = useState('')
  const [status, setStatus] = useState(''),
    [task, setTask] = useState(''),
    [station, setStation] = useState('')
  const [sort, setSort] = useState(
    lot ? '-amount' : kind === 'D' ? '-people' : kind === 'W' ? '-planes' : 'task',
  )
  const rows = lot ? [...lot.holders.keys()] : data[kind]
  const available = rows.filter((r) => !owner || r.unit.tag === owner)
  const types = new Map<string, { label: string; n: number }>(),
    tasks = new Map<string, { label: string; n: number }>()
  const stations = new Map<string, { label: string; n: number }>()
  function stationKey(r: RecordRow) {
    const u = r.unit
    if (u.kind === 'S') return String(u.mission)
    if (u.kind === 'W') return String(u.base)
    return String(u.front || u.reason)
  }
  for (const r of available) {
    const u = r.unit,
      k = stationKey(r)
    if (!stations.has(k)) {
      const label =
        u.kind === 'S'
          ? mission(u.mission)
          : u.kind === 'W' && u.base != null
            ? msg.unitAtBase(r.location, u.base)
            : u.kind === 'W'
              ? msg.noBase
              : r.assignment
      stations.set(k, { label, n: 0 })
    }
    stations.get(k)!.n++
    const id = templateKey(u)
    if (!types.has(id))
      types.set(id, { label: r.type + (u.kind === 'D' && u.template != null ? ` №${id}` : ''), n: 0 })
    types.get(id)!.n++
    if (u.kind === 'S' && taskId(u)) {
      const key = taskId(u)
      if (!tasks.has(key))
        tasks.set(key, { label: `${shortFleet(u)} · ${shortTask(u)} · ${r.location} · ${key}`, n: 0 })
      tasks.get(key)!.n++
    }
  }
  const filters: [string, (u: Unit) => boolean][] = []
  if (kind === 'D')
    filters.push(
      [msg.withTanks, (u) => u.kind === 'D' && u.tanks > 0],
      [msg.withArtillery, (u) => u.kind === 'D' && u.artillery > 0],
    )
  if (kind !== 'W') filters.push([msg.understrength, (u) => u.people < u.required])
  if (kind !== 'S')
    filters.push(
      [msg.atTheFront, (u) => u.kind !== 'S' && !!u.front],
      [msg.offFront, (u) => u.kind !== 'S' && !u.front],
      [msg.fightingForAnotherCountry, (u) => u.kind !== 'S' && !!u.combat_tag && u.combat_tag !== u.tag],
    )
  if (kind === 'W')
    filters.push(
      [msg.carrierBased, (u) => u.kind === 'W' && !!u.carrier],
      [msg.rebasing, (u) => u.kind === 'W' && !!u.transferring_to],
      [msg.noAircraft, (u) => u.kind === 'W' && !u.planes],
    )
  if (kind === 'S')
    filters.push(
      [msg.atSea, (u) => terrain(p, u) === 0],
      [msg.inPort, (u) => terrain(p, u) === 1],
      [msg.inReserve, (u) => u.kind === 'S' && u.mission === 8],
      [
        msg.repairAndRefit,
        (u) =>
          u.kind === 'S' && !!(u.repair_target || u.activity === 'repairing' || u.activity === 'refitting'),
      ],
      [msg.criticalDamage, (u) => u.kind === 'S' && u.critical_damage > 0],
    )
  const words = terms(q)
  const base = available.filter((r) => {
    const u = r.unit
    if (station && stationKey(r) !== station) return false
    if (type && templateKey(u) !== type) return false
    if (task && (u.kind !== 'S' || taskId(u) !== task)) return false
    return words.every((w) => r.search.includes(w) || r.stock.some((a) => a.gear.search.includes(w)))
  })
  const check = filters.find(([k]) => k === status)?.[1]
  const selected = check ? base.filter((r) => check(r.unit)) : base
  const desc = sort.startsWith('-') ? -1 : 1,
    key = sort.replace(/^-/, '')
  selected.sort((a, b) => {
    const x = unitSort(a, key, lot),
      y = unitSort(b, key, lot)
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    const cmp =
      typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
    return desc * cmp || a.unit.id - b.unit.id
  })
  const reset = () => {
    setQuery('')
    setType('')
    setTask('')
    setStation('')
    setOwner('')
    setStatus('')
  }
  const options = (m: typeof types) =>
    [...m]
      .sort((a, b) => b[1].n - a[1].n || collator.compare(a[1].label, b[1].label))
      .map(([v, a]) => (
        <option key={v} value={v}>
          {a.label} · {fmt(a.n)}
        </option>
      ))
  const count = sum(selected, (r) => r.unit.people),
    required = sum(selected, (r) => r.unit.required)
  return (
    <>
      {lot && (
        <button className="co-back" onClick={back}>
          <ChevronLeft size={16} />
          {msg.backToEquipment}
          <b>{lot.title}</b>
          <X size={14} />
        </button>
      )}
      <div className="co-tools">
        <SearchBox value={q} onChange={setQuery} placeholder={msg.nameNumberPlaceModel} />
        <Owner
          p={p}
          rows={rows}
          owner={owner}
          change={(tag) => {
            setOwner(tag)
            setType('')
            setTask('')
            setStation('')
            setStatus('')
          }}
        />
        {types.size > 1 && (
          <select aria-label={msg.unitType} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">
              {kind === 'D' ? msg.allTemplates : kind === 'W' ? msg.allRoles : msg.allClasses}
            </option>
            {options(types)}
          </select>
        )}
        {stations.size > 1 && (
          <select
            aria-label={kind === 'S' ? msg.navalMission : kind === 'W' ? msg.airBase : msg.frontAssignment}
            value={station}
            onChange={(e) => setStation(e.target.value)}
          >
            <option value="">
              {kind === 'S' ? msg.allMissions : kind === 'W' ? msg.allBases : msg.allAssignments}
            </option>
            {options(stations)}
          </select>
        )}
        {tasks.size > 1 && (
          <select
            aria-label={msg.companiesTaskForceLabel}
            value={task}
            onChange={(e) => setTask(e.target.value)}
          >
            <option value="">{msg.allTaskForces}</option>
            {options(tasks)}
          </select>
        )}
        <Sort options={unitOptions(kind, lot)} value={sort} change={setSort} />
      </div>
      <div className="co-filters">
        {filters.map(([k, test]) => {
          const n = base.filter((r) => test(r.unit)).length
          if ((!n || n === base.length) && status !== k) return null
          return (
            <button key={k} aria-pressed={status === k} onClick={() => setStatus(status === k ? '' : k)}>
              {k} <strong>{fmt(n)}</strong>
            </button>
          )
        })}
      </div>
      <Page
        items={selected}
        key={JSON.stringify([q, type, task, status, station, owner, sort])}
        reset={reset}
        summary={
          <div className="co-line co-result">
            <span>
              {msg.attritionSelectedLabel}{' '}
              <strong>
                {fmt(selected.length)}
                {msg.of}
                {fmt(rows.length)}
              </strong>
            </span>
            <span>
              {kind === 'S' ? msg.crews : msg.manpower}{' '}
              <strong>
                {fmt(count)}
                {kind !== 'W' && required > 0 && ` / ${fmt(required)}`}
              </strong>
            </span>
            {kind === 'D' && (
              <>
                <span>
                  {msg.tanks}{' '}
                  <strong>
                    {quantity(
                      sum(selected, (r) => (r.unit.kind === 'D' ? Math.round(r.unit.tanks * factor) : 0)),
                    )}
                  </strong>
                </span>
                <span>
                  {msg.companiesGuns}{' '}
                  <strong>
                    {quantity(
                      sum(selected, (r) => (r.unit.kind === 'D' ? Math.round(r.unit.artillery * factor) : 0)),
                    )}
                  </strong>
                </span>
              </>
            )}
            {kind === 'W' && (
              <span>
                {msg.aircraft}{' '}
                <strong>
                  {quantity(
                    sum(selected, (r) => (r.unit.kind === 'W' ? Math.round(r.unit.planes * factor) : 0)),
                  )}
                </strong>
              </span>
            )}
            {kind === 'S' && (
              <span>
                {msg.convoysSunk}{' '}
                <strong>{fmt(sum(selected, (r) => (r.unit.kind === 'S' ? r.unit.sunk_convoys : 0)))}</strong>
              </span>
            )}
            {lot && (
              <span>
                {msg.companiesSelected}
                <strong>{quantity(sum(selected, (r) => lot.holders.get(r) || 0))}</strong>
              </span>
            )}
            {!!(q || type || task || station || status || owner) && (
              <button className="co-link" onClick={reset}>
                {msg.reset}
              </button>
            )}
          </div>
        }
      >
        {(r) => (
          <Disclosure key={r.unit.id} label={<UnitLabel p={p} r={r} amount={lot?.holders.get(r)} />}>
            <UnitInfo p={p} data={data} r={r} />
          </Disclosure>
        )}
      </Page>
    </>
  )
}

function Summary({ p, data, show }: { p: ReportProps; data: Roster; show: (v: View, g?: Category) => void }) {
  const { D, W, S, soldiers, required, totals, airCrew, sailors, models } = data
  const formations = new Set(S.map((r) => (r.unit.kind === 'S' ? taskId(r.unit) : '')).filter(Boolean)).size
  const fighters = sum(W, (r) =>
    r.unit.kind === 'W' && r.unit.type.includes('fighter') ? Math.round(r.unit.planes * factor) : 0,
  )
  const charts = p.front == null && p.district == null && p.province == null && !!p.code
  const modelCount = (g: Category) => fmt(models.filter((m) => m.group === g).length)
  function stat(
    metric: string,
    title: string,
    icon: ReactNode,
    value: string,
    note: string,
    to: View,
    group?: Category,
  ) {
    const target = group && data.totals.has(group) ? categories[group] : views[to][0]
    return (
      <div className="co-card" data-group={group}>
        <button className="co-card-main" onClick={() => show(to, group)} title={msg.show(target)}>
          <span>
            {icon}
            {title}
          </span>
          <strong>{value}</strong>
          <small>{note}</small>
        </button>
        {charts && p.repo.fields[metric] != null && (
          <button className="co-chart" title={msg.chartFor(title)} onClick={() => p.plot(metric)}>
            <ChartNoAxesCombined size={16} />
          </button>
        )}
      </div>
    )
  }
  return (
    <>
      <div className="co-cards">
        {!!D.length && (
          <>
            {stat(
              'soldiers',
              msg.inDivisions,
              <Users size={14} />,
              fmt(soldiers),
              required > 0
                ? msg.requiredAndActual(fmt(required), ratio(soldiers, required))
                : msg.requiredStrengthUnknown,
              'D',
            )}
            {stat(
              'tanks',
              msg.tanks,
              <Shield size={14} />,
              quantity(totals.get('tank') || 0),
              msg.companiesModels(modelCount('tank')),
              'M',
              'tank',
            )}
            {stat(
              'field_artillery',
              msg.artillery,
              <Crosshair size={14} />,
              quantity(totals.get('gun') || 0),
              msg.companiesModels(modelCount('gun')),
              'M',
              'gun',
            )}
          </>
        )}
        {!!W.length &&
          stat(
            'planes',
            msg.aircraft,
            <Plane size={14} />,
            quantity(totals.get('air') || 0),
            fighters ? msg.fighters(quantity(fighters)) : msg.companiesPersonnel(fmt(airCrew)),
            'M',
            'air',
          )}
        {!!S.length &&
          stat(
            'ships',
            msg.ships,
            <Ship size={14} />,
            fmt(S.length),
            D.length ? msg.companiesCrews(fmt(sailors)) : msg.taskForces(fmt(formations)),
            'S',
            'ship',
          )}
        {!D.length &&
          !!S.length &&
          stat(
            'sailors',
            msg.sailors,
            <Anchor size={14} />,
            fmt(sailors),
            msg.requiredCount(fmt(sum(S, (r) => r.unit.required))),
            'S',
          )}
      </div>
      {p.front != null && (
        <div className="co-note">
          {msg.companiesDivisionsWithin}
          {fmt(p.radius)}
          {msg.km}
          {!!W.length && msg.airWingsAssignedToTheNearest}
        </div>
      )}
      {p.district != null && (
        <div className="co-note">
          {msg.divisionsOffFrontAssignmentRadius}
          {fmt(p.radius)}
          {msg.km}
        </div>
      )}
    </>
  )
}
function Composition({
  p,
  forces,
  preferred,
  prefer,
}: {
  p: ReportProps
  forces: Forces
  preferred: View
  prefer: (v: View) => void
}) {
  const data = useMemo(() => prepare(p, forces), [p.repo, p.s, p.front, p.code, forces])
  const [group, setGroup] = useState<Category | ''>('')
  const [lot, setLot] = useState<Lot>()
  const [catalogueKey, setCatalogueKey] = useState(0)
  const tabs = useRef<HTMLDivElement>(null)
  const source = useRef<HTMLElement | null>(null)
  const counts = { M: data.models.length, D: data.D.length, W: data.W.length, S: data.S.length }
  const available = (Object.keys(views) as View[]).filter((k) => counts[k])
  if (!data.all.length)
    return (
      <div className="co-message">
        <PackageOpen size={20} />
        {msg.noUnitsHereInThisSave}
      </div>
    )
  const view = counts[preferred] ? preferred : available[0]
  const kind: Kind | undefined = lot?.holders.keys().next().value?.unit.kind
  const active = kind || view
  function show(v: View, g?: Category) {
    setLot(undefined)
    if (v === 'M') setCatalogueKey((k) => k + 1)
    if (g && v === 'M' && !data.totals.has(g)) v = g === 'air' ? 'W' : 'D'
    setGroup(v === 'M' ? g || '' : '')
    prefer(v)
  }
  function drill(l: Lot) {
    source.current = document.activeElement as HTMLElement | null
    setLot(l)
    requestAnimationFrame(() => tabs.current?.scrollIntoView({ block: 'start' }))
  }
  function back() {
    setLot(undefined)
    requestAnimationFrame(() => {
      source.current?.focus({ preventScroll: true })
      source.current?.scrollIntoView({ block: 'nearest' })
    })
  }
  return (
    <>
      <Summary p={p} data={data} show={show} />
      <div className="co-tabs" ref={tabs}>
        {available.map((k) => {
          const [title, Icon] = views[k]
          return (
            <button key={k} aria-pressed={active === k} onClick={() => show(k)}>
              <Icon size={16} />
              {title}
              <strong>{fmt(counts[k])}</strong>
            </button>
          )
        })}
      </div>
      {view === 'M' && (
        <div hidden={!!lot}>
          <ModelList p={p} data={data} key={catalogueKey} group={group} choose={setGroup} drill={drill} />
        </div>
      )}
      {active !== 'M' && (
        <UnitList
          p={p}
          data={data}
          key={active + (lot ? 'subset' : 'all')}
          kind={active}
          lot={lot}
          back={back}
        />
      )}
    </>
  )
}
function LoadForces({
  p,
  url,
  preferred,
  prefer,
}: {
  p: ReportProps
  url: string
  preferred: View
  prefer: (v: View) => void
}) {
  const [forces, setForces] = useState<Forces>()
  const [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    request<Forces>(url, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setForces(data)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : msg.loadingError)
      })
    return () => controller.abort()
  }, [url, attempt])
  if (error)
    return (
      <div className="co-message" role="alert">
        <CircleAlert size={18} />
        {msg.compositionUnavailable}
        {error}
        <button
          className="co-link"
          onClick={() => {
            setError('')
            setAttempt(attempt + 1)
          }}
        >
          {msg.retry}
        </button>
      </div>
    )
  if (!forces)
    return (
      <div className="co-message" role="status">
        <Layers3 size={18} />
        {msg.loadingForces}
      </div>
    )
  return <Composition p={p} forces={forces} preferred={preferred} prefer={prefer} />
}
export function Companies(p: ReportProps) {
  const [view, setView] = useState<View>('M')
  const { repo, s, front, district, code, province, radius } = p
  const params = new URLSearchParams({ radius: String(radius) })
  if (province != null) params.set('province', String(province))
  else if (code && (front == null || faction(code))) params.set('code', code)
  if (front != null) params.set('front', String(front))
  if (district != null) params.set('district', String(district))
  const url = api(repo.c, `forces/${s.stamp.frame}?${params}`)
  // The URL key discards the previous save synchronously, before the next fetch effect runs.
  return (
    <div className="co-report">
      <LoadForces key={`${url}/${code}`} p={p} url={url} preferred={view} prefer={setView} />
    </div>
  )
}
