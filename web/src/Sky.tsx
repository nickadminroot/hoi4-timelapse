import { msg, locale } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Anchor,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Bomb,
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Crosshair,
  Gauge,
  MapPin,
  Plane,
  PlaneTakeoff,
  Radar,
  RotateCw,
  Route,
  ScanEye,
  Search,
  Shield,
  Ship,
  Target,
  Truck,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { api, clamp, dateLabel, faction, fmt, keyText, norm, request } from './data'
import type { Replay } from './data'
import type { ReportProps } from './report'
import './sky.css'

type Zone = number | null
type Activity = {
  planes: number
  effective_planes: number | null
  superiority: number | null
  wings: number
  superiority_wings: number
}
type Mission = Activity & { region: Zone; executing: string }
type Wing = Pick<Mission, 'region' | 'executing' | 'planes' | 'effective_planes' | 'superiority'> & {
  tag: string
  unit: number
  mission: number
  effectiveness: number | null
  role: string
  name: string
  name_type: number | null
  name_order: number | null
  capacity: number | null
  base_state: number | null
  carrier: number | null
}
type Losses = Record<
  'total' | 'air_combat' | 'aa' | 'accident' | 'bombed' | 'armored_train' | 'kamikaze',
  number
>
type Damage = Record<'buildings' | 'divisions' | 'ships' | 'trains' | 'trucks' | 'railway_guns', number>
type Score = { own: Losses; enemy: Losses }
type History = Score & { dealt: Damage; taken: Damage }
type Region = History & { region: number }
type Gap = { frame: number; tag: string; region: number; reason: string }
type Flights = History & {
  available: true
  start: number
  frame: number
  gaps: Gap[]
  classes: (Score & { aircraft: string })[]
  regions: Region[]
  active: Activity
  missions: Mission[]
  wings: Wing[]
}
type Response = Flights | { available: false }
type Context = { report: ReportProps; data: Flights; centers: Map<number, number> }

// Some tokens also name units or equipment in the general dictionary (e.g. recon).
const tasks: Record<string, [string, LucideIcon, string]> = {
  air_superiority: [msg.airSuperiority, Plane, 'var(--mint)'],
  cas: [msg.skyCloseAirSupport, Target, 'var(--amber)'],
  interception: [msg.interception, Shield, 'var(--blue)'],
  strategic_bomber: [msg.strategicBombing, Bomb, 'var(--red)'],
  naval_bomber: [msg.navalStrike, Ship, '#7edaf9'],
  naval_patrol: [msg.navalPatrol, Radar, 'var(--mint)'],
  naval_kamikaze: [msg.kamikazeStrike, Plane, 'var(--red)'],
  naval_mine_planting: [msg.navalMinelaying, Anchor, 'var(--amber)'],
  naval_mine_sweeping: [msg.navalMinesweeping, Anchor, 'var(--blue)'],
  port_strike: [msg.portStrike, Anchor, 'var(--red)'],
  attack_logistics: [msg.logisticsStrike, Truck, '#f499b8'],
  air_supply: [msg.airSupply, PlaneTakeoff, '#7edaf9'],
  training: [msg.airExercises, PlaneTakeoff, 'var(--blue)'],
  recon: [msg.airRecon, ScanEye, '#b7a3ff'],
  paradrop: [msg.paradrop, PlaneTakeoff, 'var(--amber)'],
  drop_nuke: [msg.nuclearStrike, Bomb, 'var(--red)'],
}
const roles: Record<string, string> = {
  fighter: msg.lossesFighters,
  heavy_fighter: msg.heavyFighters,
  bomber: msg.bombers,
  cas: msg.closeAirSupport,
  cv_cas: msg.carrierCas,
  cv_fighter: msg.carrierFighters,
  nav_bomber: msg.metricsNavalBombers,
  cv_nav_bomber: msg.carrierBombers,
  strat_bomber: msg.strategicBombers,
  tac_bomber: msg.tacticalBombers,
  scout: msg.scoutPlanes,
  scout_plane: msg.scoutPlanes,
  transport: msg.transportPlanes,
  transport_plane: msg.transportPlanes,
  maritime_patrol_plane: msg.maritimePatrolAircraft,
  jet_fighter: msg.jetFighters,
  jet_strat_bomber: msg.jetStrategicBombers,
  jet_tac_bomber: msg.jetTacticalBombers,
}
// Bits observed alongside a matching execution token. Keep any remaining bits visible.
const orders: [number, string][] = [
  [1, 'air_superiority'],
  [2, 'cas'],
  [4, 'interception'],
  [8, 'strategic_bomber'],
  [16, 'naval_bomber'],
  [256, 'port_strike'],
  [512, 'attack_logistics'],
  [1024, 'air_supply'],
  [16384, 'recon'],
  [32768, 'naval_patrol'],
]
const gaps: Record<string, string> = {
  no_history: msg.noAirWarHistory,
  unsupported_queue: msg.unknownHistoryFormat,
  no_baseline: msg.noStartingValues,
  history_expired: msg.previousDataOverwritten,
  inconsistent_counters: msg.countersDisagree,
  history_removed: msg.regionHistoryRemoved,
}
const causes: [keyof Losses, string, string, string?][] = [
  ['air_combat', msg.skyAirCombat, 'air_fight_lost', 'air_victories'],
  ['aa', msg.skyAntiAirFire, 'air_aa_lost', 'aa_victories'],
  ['accident', msg.accidents, 'air_accidents'],
  ['bombed', msg.skyBombing, 'air_bombed_lost'],
  ['armored_train', msg.armouredTrains, 'air_train_lost'],
  ['kamikaze', msg.kamikaze, 'air_kamikaze'],
]
const targets: [keyof Damage, string][] = [
  ['buildings', msg.skyBuildings],
  ['divisions', msg.skyTroops],
  ['ships', msg.ships],
  ['trains', msg.trains],
  ['trucks', msg.trucks],
  ['railway_guns', msg.railwayGuns],
]
const taskName = (repo: Replay, token: string) =>
  repo.labels.terms?.[`AIRWING_MISSION_TYPE_${token.toUpperCase()}`] || tasks[token]?.[0] || repo.term(token)
const roleName = (repo: Replay, token: string) => roles[token] || repo.term(token)
const zoneName = (repo: Replay, id: Zone) =>
  id == null ? msg.regionUnspecified : repo.labels.regions?.[id] || msg.regionId(id)
const rate = (n: number | null, d: number) => (n == null || !d ? null : n / d)
const pct = (n: number | null) => (n == null ? '—' : `${fmt(n * 100, 1)} %`)
const exchange = (v: Score) => rate(v.enemy.air_combat, v.own.air_combat)
const exchangeHint = msg.airRatioHint
const date = (repo: Replay, frame: number) => {
  const stamp = repo.meta.frames[frame - 1]
  return stamp ? dateLabel(stamp.date, 'numbers') : `№${frame}`
}
function period(repo: Replay, from: number, to: number) {
  const begin = date(repo, from),
    end = date(repo, to)
  const a = repo.meta.frames[from - 1]?.date.slice(11, 16),
    b = repo.meta.frames[to - 1]?.date.slice(11, 16)
  if (from === to) return begin
  if (begin === end && a && b) return `${begin} · ${a}–${b}`
  return `${begin} — ${end}`
}
function assignment(repo: Replay, mask: number) {
  if (!mask) return msg.noOrderCode
  const names: string[] = []
  let rest = mask
  for (const [bit, name] of orders)
    if (mask & bit) {
      rest -= bit
      names.push(taskName(repo, name))
    }
  if (rest) names.push(msg.orderCode(rest))
  return names.join(' + ')
}

// Navigate to a province near the region's center, including sea zones at the map seam.
function locateZones(repo: Replay) {
  const groups = new Map<number, number[]>()
  for (const [id, region] of Object.entries(repo.labels.zone || {})) {
    if (!repo.prov[+id]) continue
    const ids = groups.get(region)
    if (ids) ids.push(+id)
    else groups.set(region, [+id])
  }
  const centers = new Map<number, number>()
  for (const [region, ids] of groups) {
    const origin = repo.prov[ids[0]][1],
      width = repo.atlas.width
    const x = (id: number) => {
      const dx = repo.prov[id][1] - origin
      return dx - Math.round(dx / width) * width
    }
    const cx = ids.reduce((sum, id) => sum + x(id), 0) / ids.length
    const cy = ids.reduce((sum, id) => sum + repo.prov[id][2], 0) / ids.length
    const d = (id: number) => (x(id) - cx) ** 2 + (repo.prov[id][2] - cy) ** 2
    centers.set(
      region,
      ids.reduce((best, id) => (d(id) < d(best) ? id : best)),
    )
  }
  return centers
}
function ZoneLink({ ctx, id }: { ctx: Context; id: Zone }) {
  const province = id == null ? undefined : ctx.centers.get(id)
  const name = zoneName(ctx.report.repo, id)
  return province ? (
    <button className="sky-location" title={msg.showRegionOnMap(id!)} onClick={() => ctx.report.go(province)}>
      <MapPin size={13} />
      {name}
    </button>
  ) : (
    <span>{name}</span>
  )
}
function Stat({
  ctx,
  metric,
  hint,
  children,
}: {
  ctx: Context
  metric?: string
  hint: string
  children: ReactNode
}) {
  const { repo, plot } = ctx.report
  return metric && repo.series.fields.includes(metric) ? (
    <button className="sky-stat" title={msg.openMetricChart(hint)} onClick={() => plot(metric)}>
      {children}
      <ChartNoAxesCombined size={13} />
    </button>
  ) : (
    <span className="sky-stat" title={hint}>
      {children}
    </span>
  )
}
function Summary({ ctx }: { ctx: Context }) {
  const {
    data,
    report: { repo, s },
  } = ctx
  const { active: a, own, enemy } = data
  return (
    <div className="sky-summary">
      <section className="sky-instrument">
        <div className="sky-title">
          <Radar size={17} />
          {msg.onMission}
          <small>
            {date(repo, data.frame)} · {s.stamp.date.slice(11, 16)}
          </small>
        </div>
        <div className="sky-values">
          <Stat ctx={ctx} metric="mission_planes" hint={msg.participatingAircraftAndTheirShareOf}>
            <span>{msg.aircraft}</span>
            <strong>{fmt(a.effective_planes)}</strong>
            <small>
              {msg.skyOf}
              {fmt(a.planes, 2)} · {pct(rate(a.effective_planes, a.planes))}
            </small>
          </Stat>
          <Stat ctx={ctx} metric="mission_wings" hint={msg.wingsOnActiveMissions}>
            <span>{msg.wings}</span>
            <strong>{fmt(a.wings)}</strong>
            <small>
              {msg.regions}
              {fmt(new Set(data.missions.flatMap((m) => (m.region == null ? [] : [m.region]))).size)}
            </small>
          </Stat>
          <Stat ctx={ctx} metric="mission_superiority" hint={msg.totalKnownAirSuperiorityPointsThe}>
            <span>
              <span className="sky-wide">{msg.superiority}</span>
              <span className="sky-short">{msg.contribution}</span>
            </span>
            <strong>{fmt(a.superiority, 2)}</strong>
            <small>
              {fmt(a.superiority_wings)}
              {msg.of}
              {fmt(a.wings)}
              {msg.skyWings}
            </small>
          </Stat>
        </div>
      </section>
      <section className="sky-instrument sky-period">
        <div className="sky-title">
          <Crosshair size={17} />
          {msg.losses}
          <small>{period(repo, data.start, data.frame)}</small>
        </div>
        {data.start === data.frame ? (
          <p className="sky-empty">{msg.chooseAnEarlierSaveToStart}</p>
        ) : (
          <div className="sky-values">
            <Stat ctx={ctx} metric="loss_plane" hint={msg.allFriendlyLossesDuringThePeriod}>
              <span>{msg.friendly}</span>
              <strong className="sky-bad">{fmt(own.total)}</strong>
              <small>
                {msg.inCombat}
                {fmt(own.air_combat)}
              </small>
            </Stat>
            <Stat ctx={ctx} hint={msg.allCreditedEnemyLossesAirCombat}>
              <span>{msg.enemy}</span>
              <strong>{fmt(enemy.total)}</strong>
              <small>
                {msg.inCombat}
                {fmt(enemy.air_combat)}
              </small>
            </Stat>
            <Stat ctx={ctx} hint={exchangeHint}>
              <span>{msg.combatRatio}</span>
              <strong className="sky-ratio">{fmt(exchange(data), 2)}</strong>
              <small>
                {fmt(enemy.air_combat)} / {fmt(own.air_combat)}
              </small>
            </Stat>
          </div>
        )}
      </section>
    </div>
  )
}

function Gaps({ ctx }: { ctx: Context }) {
  const {
    report: { repo, jump },
    data,
  } = ctx
  const [limit, setLimit] = useState(12)
  if (!data.gaps.length) return null
  return (
    <details className="sky-warning">
      <summary>
        <CircleAlert size={15} />
        {msg.periodTotalsIncompleteGaps}
        {fmt(data.gaps.length)}
      </summary>
      <p>{msg.onlyKnownLossesAndDamageAre}</p>
      {data.gaps.slice(0, limit).map((g, i) => (
        <div key={i}>
          <button title={msg.frame(g.frame)} onClick={() => jump(g.frame)}>
            {date(repo, g.frame)}
          </button>
          <span>
            {[
              g.tag && repo.name(g.tag),
              g.region && zoneName(repo, g.region),
              gaps[g.reason] || keyText(g.reason),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
      ))}
      {limit < data.gaps.length && (
        <button onClick={() => setLimit(limit + 30)}>{msg.libraryShowMore}</button>
      )}
    </details>
  )
}

type SortValue = string | number | null
type Sorters<T> = Record<string, (item: T) => SortValue>
const collate = new Intl.Collator(locale, { numeric: true })
function sorted<T>(items: T[], get: (row: T) => SortValue, ascending: boolean) {
  return items.toSorted((a, b) => {
    const x = get(a),
      y = get(b)
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return (ascending ? 1 : -1) * (typeof x === 'string' ? collate.compare(x, String(y)) : x - Number(y))
  })
}
function SearchBox({ value, change, label }: { value: string; change: (v: string) => void; label: string }) {
  return (
    <div className="sky-search">
      <Search size={15} />
      <input value={value} aria-label={label} placeholder={label} onChange={(e) => change(e.target.value)} />
      {value && (
        <button type="button" aria-label={msg.clearSearch} onClick={() => change('')}>
          <X size={14} />
        </button>
      )}
    </div>
  )
}
function Sort({
  names,
  name,
  choose,
  asc,
  flip,
}: {
  names: string[]
  name: string
  choose: (key: string) => void
  asc: boolean
  flip: () => void
}) {
  return (
    <div className="sky-sort">
      <select aria-label={msg.sortBy} value={name} onChange={(e) => choose(e.target.value)}>
        {names.map((n) => (
          <option key={n}>{n}</option>
        ))}
      </select>
      <button title={asc ? msg.ascendingChange : msg.descendingChange} onClick={flip}>
        {asc ? <ArrowUpNarrowWide size={16} /> : <ArrowDownWideNarrow size={16} />}
      </button>
    </div>
  )
}
function Pages({ children }: { children: ReactNode[] }) {
  const first = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(0)
  const turn = (next: number) => {
    setAt(next)
    first.current?.scrollIntoView({ block: 'nearest' })
  }
  const size = 24,
    count = children.length,
    start = Math.min(at, Math.floor((count - 1) / size) * size)
  if (!count) return <p className="sky-empty">{msg.noMatchesForTheseFilters}</p>
  const pages = (top: boolean) =>
    count > size && (
      <div className="sky-pages" ref={top ? first : undefined}>
        <span>
          {fmt(start + 1)}–{fmt(Math.min(count, start + size))}
          {msg.of}
          {fmt(count)}
        </span>
        <button title={msg.back} disabled={!start} onClick={() => turn(start - size)}>
          <ChevronLeft size={16} />
        </button>
        <button title={msg.next} disabled={start + size >= count} onClick={() => turn(start + size)}>
          <ChevronRight size={16} />
        </button>
      </div>
    )
  return (
    <>
      {pages(true)}
      {children.slice(start, start + size)}
      {pages(false)}
    </>
  )
}

function groupMissions(missions: Mission[], group: keyof Scope) {
  const totals = new Map<string, Activity>()
  for (const m of missions) {
    const key = group === 'task' ? m.executing : String(m.region)
    const a = totals.get(key)
    if (!a) totals.set(key, { ...m })
    else {
      a.wings += m.wings
      a.planes += m.planes
      a.effective_planes =
        a.effective_planes == null || m.effective_planes == null
          ? null
          : a.effective_planes + m.effective_planes
      if (m.superiority != null) a.superiority = (a.superiority ?? 0) + m.superiority
      a.superiority_wings += m.superiority_wings
    }
  }
  return [...totals].sort((a, b) => b[1].planes - a[1].planes)
}
function Task({ repo, token }: { repo: Replay; token: string }) {
  const [, Icon, color] = tasks[token] || ['', Plane, 'var(--blue)']
  return (
    <span className="sky-task" title={token}>
      <Icon size={16} color={color} />
      {taskName(repo, token)}
    </span>
  )
}
function TaskList({ ctx, scope, filter }: { ctx: Context; scope: Scope; filter: (v: Scope) => void }) {
  const [group, setGroup] = useState<keyof Scope>('task')
  const [expanded, expand] = useState(false)
  const list = useMemo(() => groupMissions(ctx.data.missions, group), [ctx.data.missions, group])
  const max = list[0]?.[1].planes || 1
  const { repo } = ctx.report
  const byTask = group === 'task'
  return (
    <>
      <div className="sky-caption">
        <div className="sky-group" role="group" aria-label={msg.forceDistribution}>
          <button aria-pressed={byTask} onClick={() => setGroup('task')}>
            {msg.byMission}
          </button>
          <button aria-pressed={!byTask} onClick={() => setGroup('zone')}>
            {msg.byRegion}
          </button>
        </div>
        <span>{msg.aircraftParticipatingInWings}</span>
      </div>
      <div className="sky-tasks">
        {list.slice(0, expanded ? list.length : 6).map(([token, a]) => (
          <button
            key={token}
            aria-pressed={scope[group] === token}
            onClick={() => filter({ ...scope, [group]: scope[group] === token ? '' : token })}
            title={msg.superiorityFilter(fmt(a.superiority, 5), fmt(a.superiority_wings), fmt(a.wings))}
          >
            {byTask ? (
              <Task repo={repo} token={token} />
            ) : (
              <span className="sky-task">
                <MapPin size={15} color="var(--blue)" />
                {zoneName(repo, token === 'null' ? null : +token)}
              </span>
            )}
            <span className="sky-totals">
              <span>
                {msg.skyWingsLabel}
                <b>{fmt(a.wings)}</b>
              </span>
              <span>
                <b>{fmt(a.effective_planes)}</b> / {fmt(a.planes, 2)}
              </span>
            </span>
            <span className="sky-scale">
              <span style={{ width: pctWidth(a.planes / max) }}>
                <i
                  style={{
                    width: pctWidth(rate(a.effective_planes, a.planes)),
                    background: tasks[token]?.[2] || 'var(--mint)',
                  }}
                />
              </span>
            </span>
          </button>
        ))}
      </div>
      {list.length > 6 && (
        <button className="sky-link sky-more" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? msg.collapse : msg.showAllCount(fmt(list.length))}
        </button>
      )}
    </>
  )
}
const pctWidth = (n: number | null) => `${clamp(n ?? 0, 0, 1) * 100}%`
function Participation({ row }: { row: Wing | Mission }) {
  const share = rate(row.effective_planes, row.planes)
  return (
    <span
      className="sky-cell"
      title={msg.participationCount(fmt(row.effective_planes), fmt(row.planes, 5), pct(share))}
    >
      <small>
        {msg.participating}
        <span className="sky-wide">{msg.skyTotal}</span>
      </small>
      <span className="sky-number">
        <b>{fmt(row.effective_planes)}</b> / {fmt(row.planes, 2)}
      </span>
      <span className="sky-meter">
        <i style={{ width: pctWidth(share) }} />
      </span>
    </span>
  )
}
function Superiority({ row }: { row: Wing | Mission }) {
  return (
    <span className="sky-cell" title={msg.knownSuperiority(fmt(row.superiority, 5))}>
      <small>
        <span className="sky-wide">{msg.superiority}</span>
        <span className="sky-short">{msg.contribution}</span>
      </small>
      <b>{fmt(row.superiority, 2)}</b>
      {'wings' in row && (
        <span className="sky-sub">
          {fmt(row.superiority_wings)}
          {msg.of}
          {fmt(row.wings)}
          {msg.skyWings}
        </span>
      )}
    </span>
  )
}
function WingRow({ ctx, wing: w }: { ctx: Context; wing: Wing }) {
  const { repo, s, route, select, code, go } = ctx.report
  const flag = repo.flag(w.tag, s)
  const base = w.base_state && repo.stateCities[w.base_state]?.[0]
  const order = assignment(repo, w.mission)
  const title = w.name || msg.wingId(w.name_order || w.unit)
  return (
    <article className="sky-wing sky-row">
      <div className="sky-unit">
        <div>
          {code !== w.tag && (
            <button
              className="sky-country"
              onClick={() => select(w.tag)}
              title={msg.openDossierFor(repo.name(w.tag, s))}
            >
              {flag && <img alt="" src={flag} />}
              {w.tag}
            </button>
          )}
          <button className="sky-link" onClick={() => route('W', w.unit)} title={msg.wingRoute(w.unit)}>
            {title}
          </button>
        </div>
        <span className="sky-sub" title={w.role}>
          {roleName(repo, w.role)}
          {w.name || w.name_order ? ` · №${w.unit}` : null}
        </span>
        <div className="sky-sub">
          {msg.skyBase}{' '}
          {w.carrier ? (
            <button className="sky-link" title={msg.carrierRoute} onClick={() => route('S', w.carrier!)}>
              {msg.carrier}
              {w.carrier}
            </button>
          ) : w.base_state ? (
            base ? (
              <button className="sky-link" title={msg.showBaseState} onClick={() => go(base)}>
                {repo.state(w.base_state)}
              </button>
            ) : (
              repo.state(w.base_state)
            )
          ) : (
            '—'
          )}
        </div>
      </div>
      <div className="sky-orders">
        <Task repo={repo} token={w.executing} />
        <ZoneLink ctx={ctx} id={w.region} />
        <span className="sky-sub" title={msg.orderMask(w.mission, order)}>
          {order === taskName(repo, w.executing)
            ? msg.orderMatches(w.mission)
            : w.mission
              ? msg.orderDetails(order, w.mission)
              : order}
        </span>
      </div>
      <div className="sky-strength">
        <Participation row={w} />
        <span className="sky-sub">
          {msg.skyRequired}
          {fmt(w.capacity)}
        </span>
      </div>
      <span className="sky-cell" title={msg.wingEfficiency(fmt(w.effectiveness, 5))}>
        <small>
          <span className="sky-wide">{msg.efficiency}</span>
          <span className="sky-short">{msg.skyEff}</span>
        </small>
        <b>{pct(w.effectiveness)}</b>
      </span>
      <Superiority row={w} />
      <button className="sky-icon" title={msg.wingRouteOnMap(w.unit)} onClick={() => route('W', w.unit)}>
        <Route size={17} />
      </button>
    </article>
  )
}
function wingText(ctx: Context, w: Wing) {
  const { repo, s } = ctx.report
  return norm(
    [
      w.name,
      w.unit,
      w.name_order,
      w.role,
      roleName(repo, w.role),
      w.tag,
      repo.name(w.tag, s),
      w.base_state && repo.state(w.base_state),
      w.carrier && msg.carrierName(w.carrier),
      w.region,
      zoneName(repo, w.region),
      w.executing,
      taskName(repo, w.executing),
      assignment(repo, w.mission),
      w.mission,
    ].join(' '),
  )
}
type Scope = { task: string; zone: string }
const all: Scope = { task: '', zone: '' }
type Mode = 'ops' | 'wings' | 'history'
function Operations({
  ctx,
  wings,
  scope,
  filter,
  show,
}: {
  ctx: Context
  wings: boolean
  scope: Scope
  filter: (scope: Scope) => void
  show: (view: Mode, scope: Scope) => void
}) {
  const {
    data,
    report: { repo, s },
  } = ctx
  const [query, setQuery] = useState('')
  const [tag, setTag] = useState('')
  const [sort, setSort] = useState(msg.participating)
  const [asc, setAsc] = useState(false)
  const names = useMemo(() => (wings ? data.wings.map((w) => wingText(ctx, w)) : []), [data, wings, repo, s])
  const tags = [...new Set(data.wings.map((w) => w.tag))].sort()
  const zones = [...new Set(data.missions.map((m) => m.region))].sort((a, b) =>
    collate.compare(zoneName(repo, a), zoneName(repo, b)),
  )
  const words = norm(query).trim().split(/\s+/)
  const match = (row: Mission | Wing) =>
    (!scope.task || row.executing === scope.task) && (!scope.zone || String(row.region) === scope.zone)
  const ops = wings
    ? []
    : data.missions.filter(
        (m) =>
          match(m) &&
          words.every((q) =>
            norm(
              `${zoneName(repo, m.region)} ${m.region} ${taskName(repo, m.executing)} ${m.executing}`,
            ).includes(q),
          ),
      )
  const units = wings
    ? data.wings.filter(
        (w, i) => match(w) && (!tag || w.tag === tag) && words.every((q) => names[i].includes(q)),
      )
    : []
  const common: Sorters<Mission | Wing> = {
    [msg.participating]: (m) => m.effective_planes,
    [msg.aircraft]: (m) => m.planes,
    [msg.superiority]: (m) => m.superiority,
    [msg.region]: (m) => zoneName(repo, m.region),
    [msg.skyMission]: (m) => taskName(repo, m.executing),
  }
  const byTask: Sorters<Mission> = {
    ...common,
    [msg.wings]: (m) => m.wings,
    [msg.participationRate]: (m) => rate(m.effective_planes, m.planes),
  }
  const byWing: Sorters<Wing> = {
    ...common,
    [msg.efficiency]: (w) => w.effectiveness,
    [msg.name]: (w) => w.name,
    [msg.type]: (w) => roleName(repo, w.role),
    [msg.country]: (w) => repo.name(w.tag, s),
    [msg.skyRequiredLabel]: (w) => w.capacity,
  }
  const list = wings ? units : ops
  const effective = list.every((m) => m.effective_planes != null)
    ? list.reduce((sum, m) => sum + (m.effective_planes ?? 0), 0)
    : null
  const filtered = !!(query || tag || scope.task || scope.zone)
  if (!data.wings.length) return <p className="sky-empty">{msg.noWingsOnActiveMissionsIn}</p>
  return (
    <section className="sky-section">
      {!wings && <TaskList ctx={ctx} scope={scope} filter={filter} />}
      <div className="sky-filters">
        <SearchBox label={wings ? msg.wingTypeBase : msg.regionOrMission} value={query} change={setQuery} />
        <select
          aria-label={msg.missionRegion}
          value={scope.zone}
          onChange={(e) => filter({ ...scope, zone: e.target.value })}
        >
          <option value="">{msg.allRegions}</option>
          {zones.map((id) => (
            <option key={String(id)} value={String(id)}>
              {zoneName(repo, id)}
            </option>
          ))}
        </select>
        {(wings || scope.task) && (
          <select
            aria-label={msg.activeMission}
            value={scope.task}
            onChange={(e) => filter({ ...scope, task: e.target.value })}
          >
            <option value="">{msg.allMissions}</option>
            {[...new Set(data.missions.map((m) => m.executing))].map((t) => (
              <option key={t} value={t}>
                {taskName(repo, t)}
              </option>
            ))}
          </select>
        )}
        {wings && tags.length > 1 && (
          <select aria-label={msg.wingCountry} value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">{msg.allCountries}</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {repo.name(t, s)}
              </option>
            ))}
          </select>
        )}
        <Sort
          names={Object.keys(wings ? byWing : byTask)}
          name={sort}
          choose={(n) => {
            setSort(n)
            setAsc([msg.skyMission, msg.region, msg.country, msg.type, msg.name].includes(n))
          }}
          asc={asc}
          flip={() => setAsc(!asc)}
        />
      </div>
      <div className="sky-caption">
        <span>
          {wings ? msg.skyWingsLabelText : msg.operations} <b>{fmt(list.length)}</b>
          {msg.skyParticipating}
          <b>{fmt(effective)}</b>
          {msg.skyOfSuffix}{' '}
          {fmt(
            list.reduce((sum, m) => sum + m.planes, 0),
            2,
          )}{' '}
          {msg.skyAircraft}
        </span>
        {filtered && (
          <button
            className="sky-link"
            onClick={() => {
              filter(all)
              setTag('')
              setQuery('')
            }}
          >
            <X size={13} />
            {msg.resetFilters}
          </button>
        )}
      </div>
      <div className="sky-list">
        <Pages key={JSON.stringify([scope, tag, query, sort, asc])}>
          {wings
            ? sorted(units, byWing[sort], asc).map((w) => (
                <WingRow key={`${w.tag}-${w.unit}`} wing={w} ctx={ctx} />
              ))
            : sorted(ops, byTask[sort], asc).map((m) => (
                <article key={`${m.region}-${m.executing}`} className="sky-row sky-mission">
                  <div className="sky-place">
                    <ZoneLink ctx={ctx} id={m.region} />
                    {m.region != null && data.regions.some((r) => r.region === m.region) && (
                      <button
                        className="sky-link sky-sub"
                        onClick={() => show('history', { zone: String(m.region), task: '' })}
                      >
                        {msg.regionTotals}
                        <ChevronRight size={12} />
                      </button>
                    )}
                  </div>
                  <Task repo={repo} token={m.executing} />
                  <Participation row={m} />
                  <span className="sky-cell">
                    <small>
                      {msg.share}
                      <span className="sky-wide">{msg.participation}</span>
                    </small>
                    <b>{pct(rate(m.effective_planes, m.planes))}</b>
                  </span>
                  <Superiority row={m} />
                  <button
                    className="sky-open"
                    title={msg.showAirWingsInThisOperation}
                    onClick={() => show('wings', { task: m.executing, zone: String(m.region) })}
                  >
                    {msg.skyWingsLabel}
                    <b>{fmt(m.wings)}</b>
                    <ChevronRight size={14} />
                  </button>
                </article>
              ))}
        </Pages>
      </div>
      <p className="sky-note">
        {msg.includesWingsOnActiveMissions} {wings ? msg.efficiencyComesFromEachWingS : msg.participationHint}{' '}
        {msg.airSuperiorityHint}
      </p>
    </section>
  )
}

function Pair({
  ctx,
  label,
  left,
  right,
  leftMetric,
  rightMetric,
  max,
  damage,
}: {
  ctx: Context
  label: string
  left: number
  right: number
  leftMetric?: string
  rightMetric?: string
  max: number
  damage?: boolean
}) {
  const number = (n: number) => fmt(n, damage ? 5 : 0)
  return (
    <div className="sky-pair">
      <Stat
        ctx={ctx}
        metric={leftMetric}
        hint={`${damage ? msg.taken : msg.ourLosses} · ${label} · ${number(left)}`}
      >
        {number(left)}
      </Stat>
      <div>
        <span>{label}</span>
        <div className="sky-rails">
          <span>
            <i style={{ width: pctWidth(rate(left, max)) }} />
          </span>
          <span>
            <i style={{ width: pctWidth(rate(right, max)) }} />
          </span>
        </div>
      </div>
      <Stat
        ctx={ctx}
        metric={rightMetric}
        hint={`${damage ? msg.dealt : msg.enemyLosses} · ${label} · ${number(right)}`}
      >
        {number(right)}
      </Stat>
    </div>
  )
}
function Causes({ ctx, score }: { ctx: Context; score: Score }) {
  const max = Math.max(...causes.flatMap(([key]) => [score.own[key], score.enemy[key]]))
  const global = score === ctx.data
  return (
    <section className="sky-compare">
      <h4>{msg.causesOfLosses}</h4>
      <div className="sky-legend">
        <span>
          {msg.skyFriendly}
          {fmt(score.own.total)}
        </span>
        <span>
          {msg.skyEnemy}
          {fmt(score.enemy.total)}
        </span>
      </div>
      {causes.map(([key, label, own, enemy]) => (
        <Pair
          key={key}
          ctx={ctx}
          label={label}
          max={max}
          left={score.own[key]}
          right={score.enemy[key]}
          leftMetric={global ? own : undefined}
          rightMetric={global ? enemy : undefined}
        />
      ))}
    </section>
  )
}
function Results({ ctx, history }: { ctx: Context; history: History }) {
  return (
    <div className="sky-comparisons">
      <Causes ctx={ctx} score={history} />
      <section className="sky-compare">
        <h4>{msg.damageByTarget}</h4>
        <div className="sky-legend">
          <span>{msg.taken}</span>
          <span>{msg.dealt}</span>
        </div>
        {targets.map(([key, label]) => (
          <Pair
            key={key}
            ctx={ctx}
            label={label}
            damage
            left={history.taken[key]}
            right={history.dealt[key]}
            max={Math.max(history.dealt[key], history.taken[key])}
          />
        ))}
      </section>
    </div>
  )
}
function ScoreCells({ score }: { score: Score }) {
  return (
    <>
      <span className="sky-cell">
        <small>{msg.friendly}</small>
        <b className="sky-bad">{fmt(score.own.total)}</b>
      </span>
      <span className="sky-cell">
        <small>{msg.enemy}</small>
        <b className="sky-good">{fmt(score.enemy.total)}</b>
      </span>
      <span className="sky-cell">
        <small>{msg.inBattle}</small>
        <span className="sky-number">
          <span className="sky-bad">{fmt(score.own.air_combat)}</span> /{' '}
          <span className="sky-good">{fmt(score.enemy.air_combat)}</span>
        </span>
      </span>
      <span className="sky-cell" title={exchangeHint}>
        <small>{msg.ratio}</small>
        <b>{fmt(exchange(score), 2)}</b>
      </span>
    </>
  )
}
function RegionList({ ctx, show }: { ctx: Context; show: (view: Mode, scope: Scope) => void }) {
  const {
    data,
    report: { repo },
  } = ctx
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(msg.ourLosses)
  const [asc, setAsc] = useState(false)
  const by: Sorters<Region> = {
    [msg.ourLosses]: (r) => r.own.total,
    [msg.skyEnemyLosses]: (r) => r.enemy.total,
    [msg.combatVictories]: (r) => r.enemy.air_combat,
    [msg.combatRatio]: exchange,
    [msg.region]: (r) => zoneName(repo, r.region),
  }
  for (const [key, label] of targets) {
    by[msg.dealtByTarget(label)] = (r) => r.dealt[key]
    by[msg.takenByTarget(label)] = (r) => r.taken[key]
  }
  const rows = data.regions.filter((r) =>
    norm(`${zoneName(repo, r.region)} ${r.region}`).includes(norm(query.trim())),
  )
  return (
    <section className="sky-section">
      <div className="sky-caption">
        <h3>
          {msg.skyByRegion}
          {fmt(rows.length)}
        </h3>
        <span>{msg.inCombatFriendlyEnemy}</span>
      </div>
      <div className="sky-filters">
        <SearchBox value={query} change={setQuery} label={msg.regionNameOrNumber} />
        <Sort
          names={Object.keys(by)}
          name={sort}
          choose={(k) => {
            setSort(k)
            setAsc(k === msg.region)
          }}
          asc={asc}
          flip={() => setAsc(!asc)}
        />
      </div>
      <div className="sky-list">
        <Pages key={JSON.stringify([sort, asc, query])}>
          {sorted(rows, by[sort], asc).map((r) => (
            <details key={r.region} className="sky-result">
              <summary className="sky-row sky-score">
                <span>
                  <ChevronRight size={15} />
                  {zoneName(repo, r.region)}
                </span>
                <ScoreCells score={r} />
                {sort.includes(' · ') && (
                  <span className="sky-cell">
                    <small>{sort}</small>
                    <b>{fmt(Number(by[sort](r)), 5)}</b>
                  </span>
                )}
              </summary>
              <div className="sky-caption">
                <ZoneLink ctx={ctx} id={r.region} />
                {data.missions.some((m) => m.region === r.region) && (
                  <button
                    className="sky-link"
                    onClick={() => show('ops', { zone: String(r.region), task: '' })}
                  >
                    {msg.currentOperations}
                    <ChevronRight size={14} />
                  </button>
                )}
              </div>
              <Results ctx={ctx} history={r} />
            </details>
          ))}
        </Pages>
      </div>
    </section>
  )
}
function Outcomes({
  ctx,
  zone,
  show,
}: {
  ctx: Context
  zone: string
  show: (view: Mode, scope: Scope) => void
}) {
  const {
    data,
    report: { repo, code },
  } = ctx
  const area = data.regions.find((r) => String(r.region) === zone)
  if (data.start === data.frame) return <p className="sky-empty">{msg.comparisonRequiresTwoSavesFromThe}</p>
  if (!data.regions.length && !data.classes.length)
    return <p className="sky-empty">{msg.noLossOrDamageEntriesFor}</p>
  return (
    <section className="sky-section">
      <div className="sky-caption">
        <h3>{area ? <ZoneLink ctx={ctx} id={area.region} /> : msg.allRegions}</h3>
        {area ? (
          <button className="sky-link" onClick={() => show('history', all)}>
            <X size={14} />
            {msg.allRegions}
          </button>
        ) : (
          <span>{faction(code) ? msg.basedOnFactionMembershipAtThe : msg.basedOnTheSelectedCountryS}</span>
        )}
      </div>
      <Results ctx={ctx} history={area || data} />
      <p className="sky-note">{msg.airPeriodHint}</p>
      {area ? (
        <button className="sky-link" onClick={() => show('ops', { zone, task: '' })}>
          {msg.goToOperationsInRegion}
          <ChevronRight size={14} />
        </button>
      ) : (
        <>
          {!!data.classes.length && (
            <section className="sky-section">
              <div className="sky-caption">
                <h3>{msg.byAircraftClass}</h3>
                <span>{msg.inCombatFriendlyEnemy}</span>
              </div>
              <div className="sky-list">
                {sorted(data.classes, (c) => c.own.total, false).map((c) => (
                  <details key={c.aircraft} className="sky-result">
                    <summary className="sky-row sky-score">
                      <span>
                        <ChevronRight size={15} />
                        {roleName(repo, c.aircraft)}
                      </span>
                      <ScoreCells score={c} />
                    </summary>
                    <Causes ctx={ctx} score={c} />
                  </details>
                ))}
              </div>
            </section>
          )}
          {!!data.regions.length && <RegionList ctx={ctx} show={show} />}
        </>
      )}
    </section>
  )
}

function SkyContent({
  ctx,
  mode,
  choose,
}: {
  ctx: Context
  mode: Mode | null
  choose: (value: Mode) => void
}) {
  const { data, report } = ctx
  const [scope, filter] = useState<Scope>(all)
  const view = mode ?? (data.wings.length || !data.regions.length ? 'ops' : 'history')
  const tabs = useRef<HTMLDivElement>(null)
  const show = (v: Mode, next: Scope) => {
    filter(next)
    choose(v)
    tabs.current?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <>
      <Summary ctx={ctx} />
      {data.start > report.start && (
        <p className="sky-note">
          {msg.calculationStartsAtTheFirstSave}
          {date(report.repo, data.start)}
        </p>
      )}
      <Gaps ctx={ctx} />
      <div className="sky-tabs" ref={tabs} role="group" aria-label={msg.airForceSection}>
        <button aria-pressed={view === 'ops'} onClick={() => show('ops', all)}>
          {msg.skyOperations}
          <b>{fmt(data.missions.length)}</b>
        </button>
        <button aria-pressed={view === 'wings'} onClick={() => show('wings', all)}>
          {msg.skyAirWings}
          <b>{fmt(data.wings.length)}</b>
        </button>
        <button aria-pressed={view === 'history'} onClick={() => show('history', all)}>
          {msg.lossesAndDamage}
        </button>
      </div>
      {view === 'history' ? (
        <Outcomes ctx={ctx} zone={scope.zone} show={show} />
      ) : (
        <Operations key={view} ctx={ctx} wings={view === 'wings'} scope={scope} filter={filter} show={show} />
      )}
    </>
  )
}
function SkyPanel({ report }: { report: ReportProps }) {
  const { repo, s, code, start } = report
  const path = api(repo.c, `flights/${s.stamp.frame}?code=${encodeURIComponent(code)}&start=${start}`)
  const [result, setResult] = useState<{ path: string; data?: Response; error?: string }>()
  const [mode, choose] = useState<Mode | null>(null)
  const [attempt, retry] = useState(0)
  const centers = useMemo(() => locateZones(repo), [repo])
  useEffect(() => {
    const controller = new AbortController()
    request<Response>(path, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ path, data })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResult({ path, error: error instanceof Error ? error.message : msg.requestError })
      })
    return () => controller.abort()
  }, [path, attempt])
  if (result?.path !== path)
    return (
      <p className="sky-empty" role="status">
        <Gauge size={17} />
        {msg.loadingAirData}
      </p>
    )
  if (result.error)
    return (
      <div className="sky-empty" role="alert">
        {result.error}
        <button
          className="sky-link"
          onClick={() => {
            setResult(undefined)
            retry(attempt + 1)
          }}
        >
          <RotateCw size={14} />
          {msg.retry}
        </button>
      </div>
    )
  if (!result.data?.available) return <p className="sky-empty">{msg.thisArchiveHasNoAirOperations}</p>
  return <SkyContent key={path} ctx={{ report, data: result.data, centers }} mode={mode} choose={choose} />
}
export function Sky(report: ReportProps) {
  return (
    <div className="sky">
      <SkyPanel key={`${report.repo.c.id}/${report.code}`} report={report} />
    </div>
  )
}
