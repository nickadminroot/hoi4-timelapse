import { msg, locale } from './i18n'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Anchor,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  MapPin,
  PackageMinus,
  Plane,
  Search,
  Shield,
  Snowflake,
  Swords,
  TrainFront,
  Users,
  X,
} from 'lucide-react'
import { addHours, api, dateLabel, faction, fmt, norm, pad, request, type Replay } from './data'
import type { ReportProps } from './report'
import { landscapes } from './style'
import './attrition.css'

type Design = {
  name?: string | null
  type?: string | null
  category?: string | null
  creator?: string | null
}
type Equipment = Design & {
  tag: string
  model: number
  reason: number
  amount: number
  first: number
  last: number
}
type HistoricalSides = { own?: number; hit?: number }
type Ship = HistoricalSides & {
  tag: string
  model: number
  name: string
  definition: string
  hours: number
  province: number
  battle: number
  killer_tag: string
  killer_name: string
  killer_definition: string
}
type Convoy = HistoricalSides & { owner: string; killer: string; month: number; convoys: number }
type Supply = {
  tag: string
  resource: string
  last_index: number
  slot: number
  amount_raw: number
  last_train_province: number
}
type Losses = { start: number; equipment: Equipment[]; ships: Ship[]; convoys: Convoy[]; supply: Supply[] }
type Side = { members?: string[]; tags: string[]; leader?: number; lost?: number; air?: number }
type Battle = {
  battle: number
  hours: number
  province: number
  defensive_victory: number
  snow: number
  attack: Side
  defense: Side
}
type BattleData = {
  equipment: { attacker: number; recovered: number; model: number; amount: number }[]
  models: Record<string, Design & { modules: [string, string][] }>
}

// Scope the entire subtree (including open reports and pending requests) to the exact URL.
function Read<T>({ url, children }: { url: string; children: (value: T) => ReactNode }) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    request<T>(url, signal)
      .then((value) => {
        if (!signal.aborted) setData(value)
      })
      .catch((e) => {
        if (!signal.aborted) setError(e.message || msg.couldNotLoadData)
      })
    return () => controller.abort()
  }, [url, retry])
  if (error)
    return (
      <div className="at-status" role="alert">
        {error}
        <button
          className="at-btn"
          onClick={() => {
            setError('')
            setRetry((n) => n + 1)
          }}
        >
          {msg.retry}
        </button>
      </div>
    )
  if (data === undefined)
    return (
      <div className="at-status" role="status">
        {msg.readingLog}
      </div>
    )
  if (data === null) return <div className="at-status">{msg.noDataInThisSave}</div>
  return children(data)
}

const sum = <T,>(xs: T[], value: (x: T) => number) => xs.reduce((n, x) => n + value(x), 0)
const amount = (n: number) => fmt(Math.round(n * 100000) / 100000, Math.abs(n) < 1 ? 5 : 2)
const quantity = (n: number) => (
  <span className="at-num" title={fmt(n, 5)}>
    {amount(n)}
  </span>
)
const belongs = ({ s, code }: ReportProps, tag: string) =>
  tag === code || (faction(code) && s.data.nations[tag]?.[0] === code)
const keywords = (query: string) => norm(query.trim()).split(/\s+/)
const includes = (index: string, words: string[]) => words.every((w) => index.includes(w))
const countryText = (repo: Replay, tag?: string | null) => (tag ? `${tag} ${repo.name(tag)}` : '')
const byCountry = (repo: Replay, tags: string[]) =>
  [...new Set(tags)].sort((a, b) => repo.name(a).localeCompare(repo.name(b), locale))
const place = (repo: Replay, id: number) =>
  repo.labels.cities[id] ||
  repo.labels.states[repo.prov[id]?.[3]] ||
  repo.labels.regions?.[repo.labels.zone?.[id] ?? -1] ||
  (id ? msg.provinceNumber(id) : msg.unknownLocation)
const day = (repo: Replay, frame: number) => repo.meta.frames[frame - 1]?.date
// Save hours start 5000 years before year zero. Use HOI4's calendar, also for pre-campaign history.
function when(hours: number) {
  if (!(hours > 0)) return '—'
  const date = addHours(`${Math.floor(hours / 8760) - 5000}-01-01 00:00`, hours % 8760)
  return `${dateLabel(date, 'numbers')} ${date.slice(-5)}`
}
function Flag({ p, tag }: { p: ReportProps; tag: string }) {
  const src = p.repo.flag(tag, p.s)
  return src ? <img className="at-flag" alt="" src={src} /> : null
}
function Country({ p, tag, full = false }: { p: ReportProps; tag?: string | null; full?: boolean }) {
  if (!tag || tag === '---') return <span className="at-note">—</span>
  return (
    <button
      className="at-country"
      disabled={!p.s.data.nations[tag] || p.code === tag}
      onClick={() => p.select(tag)}
      title={countryText(p.repo, tag)}
    >
      <Flag p={p} tag={tag} />
      {full ? p.repo.name(tag) : tag}
    </button>
  )
}
function MapLink({ p, id, children }: { p: ReportProps; id: number; children?: ReactNode }) {
  return (
    <button
      className="at-link"
      disabled={!p.repo.prov[id]}
      onClick={() => p.go(id)}
      title={msg.showProvinceOnMap(id)}
    >
      <MapPin size={14} />
      {children || place(p.repo, id)}
    </button>
  )
}
function Find({ value, set, hint }: { value: string; set: (s: string) => void; hint: string }) {
  return (
    <label className="at-find">
      <Search size={15} />
      <input
        type="search"
        value={value}
        aria-label={hint}
        placeholder={hint}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  )
}
function Countries({
  repo,
  tags,
  value,
  set,
}: {
  repo: Replay
  tags: string[]
  value: string
  set: (t: string) => void
}) {
  if (tags.length < 2) return null
  return (
    <select aria-label={msg.country} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{msg.allCountries}</option>
      {tags.map((tag) => (
        <option key={tag} value={tag}>
          {repo.name(tag)} · {tag}
        </option>
      ))}
    </select>
  )
}
function Pages<T>({
  rows,
  size = 8,
  summary,
  children,
}: {
  rows: T[]
  size?: number
  summary?: ReactNode
  children: (page: T[]) => ReactNode
}) {
  const [index, setIndex] = useState(0)
  const count = rows.length,
    last = Math.ceil(count / size) - 1
  if (!count) return <div className="at-status">{msg.noEntriesMatchTheseFilters}</div>
  const page = Math.min(last, index),
    start = page * size
  return (
    <>
      <div className="at-pager">
        <span>{summary}</span>
        <span className="at-controls">
          {last > 0 && (
            <button
              className="at-btn"
              disabled={!page}
              aria-label={msg.previousPage}
              onClick={() => setIndex(page - 1)}
            >
              <ChevronLeft size={16} />
            </button>
          )}
          <span className="at-num">
            {start + 1}–{Math.min(start + size, count)}
            {msg.of}
            {fmt(count)}
          </span>
          {last > 0 && (
            <button
              className="at-btn"
              disabled={page === last}
              aria-label={msg.nextPage}
              onClick={() => setIndex(page + 1)}
            >
              <ChevronRight size={16} />
            </button>
          )}
        </span>
      </div>
      {children(rows.slice(start, start + size))}
    </>
  )
}
function Meter({ a, b }: { a: number; b: number }) {
  return (
    <span className="at-meter" aria-hidden="true">
      <i style={{ width: `${a + b ? (100 * a) / (a + b) : 0}%` }} />
      <i style={{ width: `${a + b ? (100 * b) / (a + b) : 0}%` }} />
    </span>
  )
}

const classes: Record<string, string> = {
  tank: msg.tanks,
  tank_aa: msg.spAntiAir,
  tank_destroyer: msg.tankDestroyers,
  tank_artillery: msg.spArtillery,
  tank_flame: msg.flameTanks,
  tank_amphibious: msg.amphibiousTanks,
  anti_tank: msg.antiTankGuns,
  artillery: msg.artillery,
  aircraft: msg.aircraft,
  infantry_equipment: msg.infantryEquipment,
  support_equipment: msg.supportEquipment,
  motorized_equipment: msg.motorized,
  mechanized_equipment: msg.mechanized,
  anti_air_equipment: msg.antiAirGuns,
}
function category(repo: Replay, model: Design) {
  const k = model.category || model.type
  return k ? classes[k.replace(/_\d+$/, '')] || repo.term(k) : msg.unclassified
}
function modelName(repo: Replay, model?: Design) {
  const type = model?.type ? repo.term(model.type) : ''
  const name = model?.name ? repo.labels.equipment[model.name] || model.name : ''
  return { title: name || type || msg.unknownModel, subtitle: name && name !== type ? type : '' }
}
const reasons = [msg.combatLosses, msg.otherAttrition, msg.combatAttrition, msg.exercises]
const reasonName = (k: number) => reasons[k] || msg.unknownCause
function Seen({ p, frame }: { p: ReportProps; frame: number }) {
  const date = day(p.repo, frame)
  return (
    <button
      className="at-link at-num"
      disabled={!date || frame === p.s.stamp.frame}
      title={msg.goToDatedSave(frame, date)}
      onClick={() => p.jump(frame)}
    >
      {date ? dateLabel(date, 'numbers') : '—'}
    </button>
  )
}
function EquipmentLog({ p, items }: { p: ReportProps; items: Equipment[] }) {
  const { repo } = p
  const [query, setQuery] = useState(''),
    [group, setGroup] = useState(''),
    [tag, setTag] = useState('')
  const [reason, setReason] = useState<number | null>(null),
    [order, setOrder] = useState('amount')
  const { rows, tags, groups, causes } = useMemo(() => {
    const groups = new Map<string, number>(),
      causes = new Map<number, number>()
    const rows = items.map((x) => {
      const group = category(repo, x),
        { title, subtitle } = modelName(repo, x)
      groups.set(group, (groups.get(group) || 0) + x.amount)
      causes.set(x.reason, (causes.get(x.reason) || 0) + x.amount)
      const index = norm(
        [
          title,
          subtitle,
          group,
          `#${x.model}`,
          x.type,
          x.category,
          x.name,
          countryText(repo, x.tag),
          countryText(repo, x.creator),
          reasonName(x.reason),
        ].join(' '),
      )
      return { ...x, title, subtitle, index, group }
    })
    return {
      rows,
      tags: byCountry(
        repo,
        items.map((x) => x.tag),
      ),
      groups: [...groups].sort((a, b) => b[1] - a[1]),
      causes: [...causes].sort((a, b) => a[0] - b[0]),
    }
  }, [repo, items])
  if (!items.length) return <div className="at-status">{msg.noChangesInEquipmentLossesRecorded}</div>
  const words = keywords(query)
  const filtered = rows.filter(
    (x) =>
      (reason === null || x.reason === reason) &&
      (!group || group === x.group) &&
      (!tag || tag === x.tag) &&
      includes(x.index, words),
  )
  if (order === 'last') filtered.sort((a, b) => b.last - a.last)
  if (order === 'first') filtered.sort((a, b) => a.first - b.first)
  if (order === 'low') filtered.sort((a, b) => a.amount - b.amount)
  if (order === 'model') filtered.sort((a, b) => a.title.localeCompare(b.title, locale))
  const scale = Math.max(...causes.map(([, v]) => Math.abs(v)), 1)
  const reset = () => {
    setReason(null)
    setGroup('')
    setTag('')
    setQuery('')
  }
  return (
    <section>
      <div className="at-heading">
        <h3>
          <PackageMinus />
          {msg.equipmentLosses}
        </h3>
        <span>{msg.causesAreInferred}</span>
      </div>
      <div className="at-causes">
        {causes.map(([id, value]) => (
          <button key={id} aria-pressed={id === reason} onClick={() => setReason(reason === id ? null : id)}>
            <span>
              {reasonName(id)} <small>#{id}</small>
            </span>
            {quantity(value)}
            <span className="at-track">
              <i style={{ width: `${(100 * Math.abs(value)) / scale}%` }} />
            </span>
          </button>
        ))}
      </div>
      <div className="at-toolbar">
        <Find hint={msg.modelCountryId} value={query} set={setQuery} />
        <Countries repo={repo} tags={tags} value={tag} set={setTag} />
        <select aria-label={msg.equipmentClass} value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">{msg.allClasses}</option>
          {groups.map(([k, v]) => (
            <option value={k} key={k}>
              {k} · {amount(v)}
            </option>
          ))}
        </select>
        <select aria-label={msg.sortEquipment} value={order} onChange={(e) => setOrder(e.target.value)}>
          <option value="amount">{msg.mostLosses}</option>
          <option value="low">{msg.fewestLosses}</option>
          <option value="last">{msg.newestFirst}</option>
          <option value="first">{msg.oldestFirst}</option>
          <option value="model">{msg.byModel}</option>
        </select>
        {(query || group || tag || reason !== null) && (
          <button className="at-btn" aria-label={msg.resetEquipmentFilters} onClick={reset}>
            <X size={15} />
          </button>
        )}
      </div>
      <Pages
        key={JSON.stringify([query, group, tag, reason, order])}
        rows={filtered}
        size={7}
        summary={
          <>
            {msg.selected}
            <strong>{quantity(sum(filtered, (x) => x.amount))}</strong>
            {msg.units}
          </>
        }
      >
        {(page) => (
          <div className="at-scroll">
            <table className="at-equipment">
              <thead>
                <tr>
                  <th>{msg.owner}</th>
                  <th>{msg.modelDesigner}</th>
                  <th>{msg.cause}</th>
                  <th>{msg.changesFromAndTo}</th>
                  <th>{msg.lost}</th>
                </tr>
              </thead>
              <tbody>
                {page.map((x, i) => (
                  <tr key={i}>
                    <td>
                      <Country p={p} tag={x.tag} />
                    </td>
                    <td title={x.type || undefined}>
                      {x.title}
                      <small>{[x.subtitle, x.creator, `#${x.model}`].filter(Boolean).join(' · ')}</small>
                    </td>
                    <td>
                      {reasonName(x.reason)} <small>#{x.reason}</small>
                    </td>
                    <td>
                      <Seen p={p} frame={x.first} />
                      {x.first !== x.last && (
                        <>
                          {' '}
                          — <Seen p={p} frame={x.last} />
                        </>
                      )}
                    </td>
                    <td className={x.amount < 0 ? 'at-mint' : ''}>{quantity(x.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Pages>
      <p className="at-note">
        {msg.theTotalIncludesDifferentEquipmentTypes}
        {faction(p.code) && msg.factionMembershipIsTakenAtThe}
      </p>
    </section>
  )
}

function vessel(repo: Replay, key: string) {
  return key && key !== 'none' ? repo.term(key) : ''
}
// Kill records only identify an attacking ship by its country, name and class.
function TopShips({ p, ships, choose }: { p: ReportProps; ships: Ship[]; choose: (ship: Ship) => void }) {
  const groups = new Map<string, { ship: Ship; count: number }>()
  for (const ship of ships) {
    if (!ship.killer_name || !ship.killer_tag || !vessel(p.repo, ship.killer_definition)) continue
    const key = JSON.stringify([ship.killer_tag, ship.killer_name, ship.killer_definition])
    const group = groups.get(key)
    if (group) group.count++
    else groups.set(key, { ship, count: 1 })
  }
  const leaders = [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 4)
  if (!leaders.length) return null
  return (
    <div className="at-leaders">
      <span>{msg.byShipsSunk}</span>
      {leaders.map(({ ship, count }, i) => (
        <button
          key={i}
          onClick={() => choose(ship)}
          title={msg.entriesByName(
            countryText(p.repo, ship.killer_tag),
            vessel(p.repo, ship.killer_definition),
          )}
        >
          <Flag p={p} tag={ship.killer_tag} />
          {ship.killer_name}
          <b className="at-num">{fmt(count)}</b>
        </button>
      ))}
    </div>
  )
}
function Fleet({ p, ships, convoys }: { p: ReportProps; ships: Ship[]; convoys: Convoy[] }) {
  const { repo } = p
  const [query, setQuery] = useState(''),
    [side, setSide] = useState(''),
    [tag, setTag] = useState('')
  const [killer, setKiller] = useState<Ship | null>(null)
  const [mode, setMode] = useState(ships.length ? 'ships' : 'convoys'),
    [order, setOrder] = useState('latest')
  const { all, tags } = useMemo(() => {
    const all = [
      ...ships.map((ship) => {
        const { tag: owner, killer_tag: killer, province } = ship
        const label = when(ship.hours)
        return {
          owner,
          killer,
          ship,
          count: 1,
          time: ship.hours,
          label,
          own: !!(ship.own ?? belongs(p, owner)),
          hit: !!(ship.hit ?? belongs(p, killer)),
          index: norm(
            [
              label,
              countryText(repo, owner),
              countryText(repo, killer),
              ship.name,
              ship.killer_name,
              ship.definition,
              ship.killer_definition,
              vessel(repo, ship.definition),
              vessel(repo, ship.killer_definition),
              `#${ship.model}`,
              `#${ship.battle}`,
              `#${province}`,
              place(repo, province),
            ].join(' '),
          ),
        }
      }),
      ...convoys.map(({ owner, killer, month, convoys: count, own, hit }) => {
        const label = month > 0 ? `${pad((month % 12) + 1)}.${Math.floor(month / 12)}` : '—'
        return {
          owner,
          killer,
          ship: null,
          count,
          time: month,
          label,
          own: !!(own ?? belongs(p, owner)),
          hit: !!(hit ?? belongs(p, killer)),
          index: norm([label, countryText(repo, owner), countryText(repo, killer)].join(' ')),
        }
      }),
    ]
    return {
      all,
      tags: byCountry(
        repo,
        all.flatMap((x) => [x.owner, x.killer]).filter((t) => t && t !== '---'),
      ),
    }
  }, [repo, p, ships, convoys])
  if (!all.length) return <div className="at-status">{msg.noNavalHistoryEntries}</div>
  const modes = [
    { id: 'ships', name: msg.ships, check: (s: Ship | null) => !!s },
    { id: 'subs', name: msg.ofWhichSubmarines, check: (s: Ship | null) => s?.definition === 'submarine' },
    {
      id: 'attacker',
      name: msg.bySubmarineAttack,
      check: (s: Ship | null) => s?.killer_definition === 'submarine',
    },
    { id: 'convoys', name: msg.convoys, check: (s: Ship | null) => !s },
  ]
  const words = keywords(query),
    isConvoy = mode === 'convoys'
  const check = modes.find((x) => x.id === mode)!.check
  const matched = all.filter(
    (x) =>
      check(x.ship) &&
      (side === 'own' ? x.own : side === 'hit' ? x.hit : true) &&
      (!tag || x.owner === tag || x.killer === tag) &&
      includes(x.index, words),
  )
  const filtered = killer
    ? matched.filter(
        (x) =>
          x.killer === killer.killer_tag &&
          x.ship?.killer_name === killer.killer_name &&
          x.ship?.killer_definition === killer.killer_definition,
      )
    : matched
  filtered.sort((a, b) =>
    order === 'earliest'
      ? a.time - b.time
      : order === 'count'
        ? b.count - a.count || b.time - a.time
        : b.time - a.time,
  )
  return (
    <>
      <div className="at-navy">
        <div>
          <span>{msg.results}</span>
          <b className="at-red">{msg.lost}</b>
          <b className="at-mint">{msg.sunk}</b>
        </div>
        {modes.map((m) => {
          const subset = all.filter((x) => m.check(x.ship))
          return (
            <button
              key={m.id}
              aria-pressed={mode === m.id}
              onClick={() => {
                setMode(m.id)
                setOrder('latest')
                setQuery('')
                setTag('')
                setKiller(null)
              }}
            >
              <span>{m.name}</span>
              <b className="at-num at-red">{fmt(sum(subset, (x) => (x.own ? x.count : 0)))}</b>
              <b className="at-num at-mint">{fmt(sum(subset, (x) => (x.hit ? x.count : 0)))}</b>
            </button>
          )
        })}
      </div>
      <div className="at-toolbar">
        <Find value={query} set={setQuery} hint={isConvoy ? msg.monthCountry : msg.shipClassRegion} />
        <select value={side} aria-label={msg.lossesBySide} onChange={(e) => setSide(e.target.value)}>
          <option value="">{msg.bothSides}</option>
          <option value="own">{msg.ourLosses}</option>
          <option value="hit">{msg.sunkByUs}</option>
        </select>
        <Countries repo={repo} tags={tags} value={tag} set={setTag} />
        <select value={order} aria-label={msg.sortNavalHistory} onChange={(e) => setOrder(e.target.value)}>
          <option value="latest">{msg.newestFirst}</option>
          <option value="earliest">{msg.oldestFirst}</option>
          {isConvoy && <option value="count">{msg.mostLosses}</option>}
        </select>
      </div>
      {killer ? (
        <div className="at-leaders">
          <button onClick={() => setKiller(null)} aria-label={msg.clearShipFilter}>
            <Flag p={p} tag={killer.killer_tag} />
            {killer.killer_name}
            <X size={13} />
          </button>
        </div>
      ) : (
        !isConvoy && <TopShips p={p} ships={matched.flatMap((x) => x.ship || [])} choose={setKiller} />
      )}
      <Pages
        rows={filtered}
        key={JSON.stringify([mode, query, side, tag, order, killer])}
        size={6}
        summary={
          <>
            {isConvoy ? msg.attritionConvoys : msg.attritionShips}
            {msg.attritionSelected} <strong className="at-num">{fmt(sum(filtered, (x) => x.count))}</strong>
          </>
        }
      >
        {(page) => (
          <div className="at-scroll">
            <table className={isConvoy ? 'at-convoy' : 'at-ships'}>
              <thead>
                <tr>
                  <th>{isConvoy ? msg.month : msg.dateRegion}</th>
                  <th>{isConvoy ? msg.owner : msg.shipLost}</th>
                  <th>{msg.sunkBy}</th>
                  <th>{isConvoy ? msg.convoys : msg.navalBattle}</th>
                </tr>
              </thead>
              <tbody>
                {page.map(({ owner, killer, label, ship, count, own, hit }, i) => (
                  <tr key={i}>
                    <td>
                      <span className="at-num">{label}</span>
                      {ship && (
                        <small>
                          <MapLink p={p} id={ship.province} />
                        </small>
                      )}
                    </td>
                    <td>
                      <div className={own ? 'at-red' : ''}>
                        <Country p={p} tag={owner} full={isConvoy} /> {ship?.name}
                      </div>
                      {ship && (
                        <small>
                          {vessel(repo, ship.definition)}
                          {ship.model > 0 && ` · #${ship.model}`}
                        </small>
                      )}
                    </td>
                    <td>
                      <div className={hit ? 'at-mint' : ''}>
                        <Country p={p} tag={killer} full={isConvoy} /> {ship?.killer_name}
                      </div>
                      {ship && <small>{vessel(repo, ship.killer_definition)}</small>}
                    </td>
                    <td className="at-num">{ship ? (ship.battle ? `#${ship.battle}` : '—') : fmt(count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Pages>
      <p className="at-note">{msg.shipsIncludeSubmarinesConvoyEntriesShow}</p>
    </>
  )
}

const resources: Record<string, string> = {
  trains: msg.trains,
  railways: msg.railways,
  trucks_attrition: msg.trucksAttrition,
  trucks_killed: msg.trucksDestroyed,
}
function Logistics({ p, rows }: { p: ReportProps; rows: Supply[] }) {
  const [tag, setTag] = useState('')
  if (!rows.length) return <div className="at-status">{msg.noLossesInTheSupplyLog}</div>
  // supply_system_2 has a 30-slot daily ring in 1.20. Only nonzero slots are exported.
  // Align countries by age within their own ring, never by the raw slot ID.
  const slots = Math.max(30, ...rows.map((x) => Math.max(x.slot, x.last_index) + 1))
  const keys = [...new Set([...Object.keys(resources), ...rows.map((x) => x.resource)])]
  const columns = keys.map((key) => ({
    key,
    label: resources[key] || p.repo.term(key),
    values: Array<number>(slots).fill(0),
    total: 0,
  }))
  const trains = new Map<string, number>()
  let undated = false
  for (const x of rows) {
    if (tag && x.tag !== tag) continue
    const col = columns.find((c) => c.key === x.resource)!
    const n = x.amount_raw / 100000
    col.total += n
    if (x.last_index < 0 || x.slot < 0) undated = true
    else col.values[(x.last_index - x.slot + slots) % slots] += n
    if (x.last_train_province > 0) trains.set(x.tag, x.last_train_province)
  }
  const days = Array.from({ length: slots }, (_, i) => i)
  const label = (age: number) => (age ? msg.daysAgo(age) : msg.latest)
  return (
    <section>
      <div className="at-heading">
        <h3>
          <TrainFront />
          {msg.supply}
        </h3>
        <Countries
          repo={p.repo}
          tags={byCountry(
            p.repo,
            rows.map((x) => x.tag),
          )}
          set={setTag}
          value={tag}
        />
      </div>
      <p className="at-note">
        {msg.dailyLogFor}
        {slots}
        {msg.dailyLogHint}
      </p>
      <div className="at-supply">
        {columns.map((col) => {
          const peak = Math.max(...col.values.map(Math.abs))
          return (
            <div key={col.key}>
              <span>{col.label}</span>
              {quantity(col.total)}
              <div className="at-bars">
                {days.map((i) => {
                  const age = slots - i - 1,
                    n = col.values[age]
                  return (
                    <span key={i} title={`${label(age)} · ${fmt(n, 5)}`}>
                      <i style={{ height: n ? `${Math.max(7, (100 * Math.abs(n)) / peak)}%` : 0 }} />
                    </span>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      <details className="at-days">
        <summary>{msg.daysSinceLastEntry}</summary>
        {undated && <p className="at-note">{msg.someUndatedEntriesCountTowardsThe}</p>}
        <div className="at-scroll">
          <table>
            <thead>
              <tr>
                <th>{msg.day}</th>
                {columns.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((age) => (
                <tr key={age}>
                  <td>{label(age)}</td>
                  {columns.map((c) => (
                    <td key={c.key}>{c.values[age] ? quantity(c.values[age]) : '·'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {trains.size > 0 && (
        <div className="at-trains">
          <span>{msg.lastTrainLost}</span>
          {[...trains].map(([tag, id]) => (
            <span key={tag}>
              <Country p={p} tag={tag} /> <MapLink p={p} id={id} />
            </span>
          ))}
        </div>
      )}
    </section>
  )
}

function Period({ p, data }: { p: ReportProps; data: Losses }) {
  const { repo, code, s, plot } = p
  const first = data.start - 1
  const diff = (metric: string) => {
    const from = repo.atIndex(code, metric, first),
      to = repo.atIndex(code, metric, s.i)
    return from == null || to == null ? null : to - from
  }
  const cards = [
    {
      icon: Users,
      title: msg.manpower,
      value: diff('observed_casualties'),
      metric: 'observed_casualties',
      note: msg.byOpposingPair,
    },
    {
      icon: PackageMinus,
      title: msg.equipment,
      value: sum(data.equipment, (x) => x.amount),
      metric: 'observed_equipment',
      note: msg.allModelsUnits,
    },
    {
      icon: Plane,
      title: msg.aircraft,
      value: diff('loss_plane'),
      metric: 'loss_plane',
      note: msg.fromTheAirLog,
    },
  ]
  const from = repo.meta.frames[first]
  return (
    <section>
      <div className="at-heading">
        <h3>{msg.period}</h3>
        {from && (
          <span className="at-num">
            {dateLabel(from.date, 'numbers')} — {dateLabel(s.stamp.date, 'numbers')} ·{' '}
            {fmt((s.stamp.hours - from.hours) / 24, 2)}
            {msg.d}
          </span>
        )}
      </div>
      <div className="at-cards">
        {cards.map(({ icon: Icon, title, value, metric, note }) => (
          <button
            key={metric}
            disabled={repo.fields[metric] == null}
            title={msg.openChart(title)}
            onClick={() => plot(metric)}
          >
            <span>
              <Icon size={15} />
              {title}
              <ChartNoAxesCombined className="at-plot" size={16} />
            </span>
            <b className="at-num" title={fmt(value, 5)}>
              {value == null ? '—' : amount(value)}
            </b>
            <small>{value == null ? msg.noDataForThisPeriod : note}</small>
          </button>
        ))}
      </div>
      <p className="at-note">
        {msg.increaseSinceTheFirstSaveIn}
        {data.start !== p.start && msg.thePeriodStartsNoEarlierThan}
      </p>
    </section>
  )
}
export function Attrition(p: ReportProps) {
  const { repo, s, code, start } = p
  const url = api(
    repo.c,
    `losses/${s.stamp.frame}?code=${encodeURIComponent(code)}&start=${Math.min(start, s.stamp.frame)}`,
  )
  return (
    <div className="at-report">
      <Read<Losses> key={url} url={url}>
        {(data) => (
          <>
            <Period p={p} data={data} />
            <EquipmentLog p={p} items={data.equipment} />
            <section className="at-current">
              <div className="at-heading">
                <h3>
                  <Anchor />
                  {msg.navalHistory}
                </h3>
                <span>
                  {msg.saveFrom}
                  {dateLabel(s.stamp.date, 'short')}
                </span>
              </div>
              <p className="at-note">
                {msg.navalPeriodHint}
                {faction(code) && (repo.plan ? msg.campMembershipHint : msg.usesCurrentFactionMembership)}
              </p>
              <Fleet p={p} ships={data.ships} convoys={data.convoys} />
            </section>
            <Logistics p={p} rows={data.supply} />
          </>
        )}
      </Read>
    </div>
  )
}

function participants(p: ReportProps, side: Side) {
  return side.members ?? side.tags.filter((t) => belongs(p, t))
}

// A shared battle is counted once. Losses are reported for a whole side, without a split by participant.
function describe(p: ReportProps, b: Battle) {
  const { repo } = p
  const attack = participants(p, b.attack).length > 0,
    defense = participants(p, b.defense).length > 0
  const defended = !!b.defensive_victory
  const won = attack === defense ? null : defended === defense
  const [, , , state, , , , , terrain] = repo.prov[b.province] || []
  const land = landscapes[terrain]?.[0] || (terrain && repo.term(terrain))
  const location = place(repo, b.province),
    region = state && repo.state(state)
  const date = when(b.hours)
  const index = norm(
    [
      `#${b.battle}`,
      `#${b.province}`,
      date,
      location,
      land,
      terrain,
      region,
      b.attack.leader,
      b.defense.leader,
      ...[...b.attack.tags, ...b.defense.tags].map((t) => countryText(repo, t)),
    ].join(' '),
  )
  return {
    b,
    attack,
    defense,
    defended,
    won,
    land,
    location,
    region,
    date,
    index,
    lost: (b.attack.lost ?? 0) + (b.defense.lost ?? 0),
  }
}
type Report = ReturnType<typeof describe>

function SideMark({ p, side, win, label }: { p: ReportProps; side: Side; win: boolean; label: string }) {
  const title = side.tags.map((t) => p.repo.name(t)).join(', ')
  const tag = participants(p, side)[0] || side.tags[0]
  const others = side.tags.length - 1
  return (
    <span className="at-mark" data-label={label} title={title || undefined}>
      <span className={win ? 'at-mint' : ''}>
        {tag && <Flag p={p} tag={tag} />}
        {tag || '—'}
        {others > 0 && ` +${others}`}
      </span>
      <b className="at-num">{fmt(side.lost)}</b>
    </span>
  )
}
function SideSummary({
  p,
  side,
  attacking,
  win,
}: {
  p: ReportProps
  side: Side
  attacking: boolean
  win: boolean
}) {
  return (
    <div className="at-side">
      <div className="at-sidehead">
        {attacking ? <Swords /> : <Shield />}
        {attacking ? msg.offensive : msg.defence}
        {win && (
          <span className="at-victory">
            <Check />
            {msg.victory}
          </span>
        )}
      </div>
      <div className="at-participants">
        {side.tags.length
          ? side.tags.map((t) => <Country key={t} p={p} tag={t} full />)
          : msg.unknownCountries}
      </div>
      <div className="at-facts">
        <span>
          {msg.casualties}
          <b className="at-num">{fmt(side.lost)}</b>
        </span>
        <span title={msg.airFactorInTheBattleReport}>
          {msg.airFactor}
          <b className="at-num">{fmt(side.air, 5)}</b>
        </span>
        <span>
          {msg.commander}
          <b className="at-num">{side.leader ? `#${side.leader}` : '—'}</b>
        </span>
      </div>
    </div>
  )
}
function EquipmentSide({
  p,
  data,
  attacking,
  query,
}: {
  p: ReportProps
  data: BattleData
  attacking: boolean
  query: string
}) {
  const { repo } = p
  const [expanded, setExpanded] = useState(false)
  const items = new Map<number, { lost: number; recovered: number }>()
  for (const row of data.equipment) {
    if (!!row.attacker !== attacking) continue
    const item = items.get(row.model) || { lost: 0, recovered: 0 }
    item[row.recovered ? 'recovered' : 'lost'] += row.amount
    items.set(row.model, item)
  }
  const words = keywords(query)
  const rows = [...items]
    .map(([id, count]) => {
      const model = data.models[id],
        { title, subtitle } = modelName(repo, model)
      const index = norm(
        [
          `#${id}`,
          title,
          subtitle,
          model?.type,
          model?.category,
          countryText(repo, model?.creator),
          ...(model?.modules || []).map(([, m]) => `${m} ${repo.term(m)}`),
        ].join(' '),
      )
      return { id, model, title, subtitle, ...count, index }
    })
    .filter((x) => includes(x.index, words))
    .sort((a, b) => b.lost - a.lost || b.recovered - a.recovered)
  return (
    <div className="at-armory">
      <div className="at-armrow">
        <b>{attacking ? msg.attack : msg.defence}</b>
        <span>{msg.losses}</span>
        <span>{msg.recovered}</span>
      </div>
      {!rows.length ? (
        <p className="at-note">{msg.noEntries}</p>
      ) : (
        <>
          <div className="at-armrow at-armtotal">
            <span>{query ? msg.attritionSelectedLabel : msg.totalUnits}</span>
            {quantity(sum(rows, (x) => x.lost))}
            {quantity(sum(rows, (x) => x.recovered))}
          </div>
          {(expanded ? rows : rows.slice(0, 5)).map(({ id, model, title, subtitle, lost, recovered }) => {
            const name = (
              <>
                {title}
                <small>{[subtitle, model?.creator, `#${id}`].filter(Boolean).join(' · ')}</small>
              </>
            )
            return (
              <div className="at-armrow" key={id}>
                {model?.modules.length ? (
                  <details>
                    <summary title={msg.showModules}>{name}</summary>
                    {model.modules.map(([slot, m], i) => (
                      <small key={i} title={`${slot} · ${m}`}>
                        {repo.term(m)}
                      </small>
                    ))}
                  </details>
                ) : (
                  <span title={model?.type || undefined}>{name}</span>
                )}
                {quantity(lost)}
                <span className={recovered ? 'at-mint' : 'at-dim'}>
                  {recovered ? quantity(recovered) : '·'}
                </span>
              </div>
            )
          })}
          {rows.length > 5 && (
            <button className="at-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? msg.showFirstFive : msg.allModels(fmt(rows.length))}
              <ChevronDown size={14} />
            </button>
          )}
        </>
      )}
    </div>
  )
}
function BattleEquipment({ p, data }: { p: ReportProps; data: BattleData }) {
  const [query, setQuery] = useState('')
  if (!data.equipment.length) return <p className="at-note">{msg.noEquipmentEntriesInThisReport}</p>
  return (
    <>
      <div className="at-heading">
        <h4>{msg.lossesAndRecovery}</h4>
        {data.equipment.length > 6 && <Find hint={msg.modelModuleId} value={query} set={setQuery} />}
      </div>
      <div className="at-pair">
        <EquipmentSide p={p} data={data} attacking query={query} />
        <EquipmentSide p={p} data={data} attacking={false} query={query} />
      </div>
      <p className="at-note">{msg.recoveryHint}</p>
    </>
  )
}
function BattleSheet({ p, row }: { p: ReportProps; row: Report }) {
  const { b, defended, region, location, land } = row
  const url = api(p.repo.c, `battle/${p.s.stamp.frame}?number=${b.battle}`)
  return (
    <div className="at-sheet">
      <div className="at-heading">
        <span>
          {msg.battle}
          {b.battle}
          {msg.province}
          {b.province}
          {region && region !== location ? ` · ${region}` : ''}
          {land ? ` · ${land}` : ''}
          {!!b.snow && msg.snow}
        </span>
        <MapLink p={p} id={b.province}>
          {msg.onMap}
        </MapLink>
      </div>
      <div className="at-pair">
        <SideSummary p={p} side={b.attack} attacking win={!defended} />
        <SideSummary p={p} side={b.defense} attacking={false} win={defended} />
      </div>
      <Read<BattleData> key={url} url={url}>
        {(data) => <BattleEquipment p={p} data={data} />}
      </Read>
    </div>
  )
}
function BattlePage({ p, page }: { p: ReportProps; page: Report[] }) {
  const [open, setOpen] = useState<number | null>(page[0]?.b.battle ?? null)
  return (
    <div className="at-battles">
      <div className="at-battlegrid at-headrow">
        <span>{msg.time}</span>
        <span>{msg.location}</span>
        <span>{msg.attackerLosses}</span>
        <span>{msg.defenderLosses}</span>
        <span>{msg.victory}</span>
      </div>
      {page.map((row) => {
        const { b, won, defended, date, location } = row,
          active = open === b.battle
        return (
          <article className="at-battle" key={b.battle}>
            <button
              className="at-battlegrid at-toggle"
              aria-expanded={active}
              onClick={(e) => {
                const button = e.currentTarget
                setOpen(active ? null : b.battle)
                // Collapsing a previous long report can move this row out of view.
                if (!active)
                  requestAnimationFrame(() => button.scrollIntoView({ block: 'start', inline: 'nearest' }))
              }}
            >
              <span className="at-num">{date}</span>
              <span className="at-place">
                {!!b.snow && <Snowflake size={14} />}
                {location}
              </span>
              <SideMark label={msg.attackerLosses} p={p} side={b.attack} win={!defended} />
              <SideMark label={msg.defenderLosses} p={p} side={b.defense} win={defended} />
              <span
                data-label={msg.victory}
                className={'at-result ' + (won == null ? '' : won ? 'at-mint' : 'at-red')}
              >
                {defended ? <Shield size={14} /> : <Swords size={14} />}
                {defended ? msg.defence : msg.attack}
              </span>
              <ChevronDown size={16} />
            </button>
            {active && <BattleSheet p={p} row={row} />}
          </article>
        )
      })}
    </div>
  )
}
function BattleTotals({ p, rows }: { p: ReportProps; rows: Report[] }) {
  const victories = rows.filter((x) => x.won).length,
    defeats = rows.filter((x) => x.won === false).length
  const relative = p.code && victories + defeats === rows.length
  const left = relative ? victories : rows.filter((x) => !x.defended).length
  const right = rows.length - left
  const a = sum(rows, (x) => (relative && x.defense ? x.b.defense : x.b.attack).lost ?? 0)
  const b = sum(rows, (x) => (relative && x.defense ? x.b.attack : x.b.defense).lost ?? 0)
  const complete = rows.every((x) => x.b.attack.lost != null && x.b.defense.lost != null)
  return (
    <div className="at-outcomes">
      <div>
        <div>
          <span>
            {relative ? msg.victories : msg.attackerVictories} <b className="at-num">{fmt(left)}</b>
          </span>
          <span>
            <b className="at-num">{fmt(right)}</b> {relative ? msg.defeats : msg.defenderVictories}
          </span>
        </div>
        <Meter a={left} b={right} />
        <small>
          {fmt((100 * left) / rows.length, 1)}% {relative ? msg.winsInSelection : msg.successfulAttacks}
        </small>
      </div>
      <div>
        <div>
          <span>
            {relative ? msg.ourSide : msg.attritionAttackerLosses} <b className="at-num">{fmt(a)}</b>
          </span>
          <span>
            <b className="at-num">{fmt(b)}</b> {relative ? msg.enemy : msg.attritionDefenderLosses}
          </span>
        </div>
        <Meter a={a} b={b} />
        <small>
          {msg.totalCasualties}
          {fmt(a + b)}
          {msg.troops}
          {!complete && msg.incompleteData}
        </small>
      </div>
    </div>
  )
}
function BattleLog({ p, items }: { p: ReportProps; items: Battle[] }) {
  const [query, setQuery] = useState(''),
    [result, setResult] = useState(''),
    [role, setRole] = useState('')
  const [order, setOrder] = useState('latest'),
    [snow, setSnow] = useState(false)
  const rows = useMemo(() => items.map((b) => describe(p, b)), [items, p])
  if (!rows.length)
    return (
      <div className="at-status">
        <Crosshair size={16} />
        {msg.noBattleReportsInThisSave} {p.province ? msg.inProvince : msg.forSelectedSide}
      </div>
    )
  const words = keywords(query)
  const filtered = rows.filter(
    (x) =>
      (!role || (role === 'attack' ? x.attack : x.defense)) &&
      (!snow || x.b.snow) &&
      (!result ||
        (result === 'win'
          ? x.won === true
          : result === 'loss'
            ? x.won === false
            : result === 'defended'
              ? x.defended
              : !x.defended)) &&
      includes(x.index, words),
  )
  if (order === 'earliest') filtered.sort((a, b) => a.b.hours - b.b.hours)
  if (order === 'heavy') filtered.sort((a, b) => b.lost - a.lost)
  if (order === 'attack') filtered.sort((a, b) => (b.b.attack.lost || 0) - (a.b.attack.lost || 0))
  if (order === 'defense') filtered.sort((a, b) => (b.b.defense.lost || 0) - (a.b.defense.lost || 0))
  const reset = () => {
    setQuery('')
    setRole('')
    setResult('')
    setSnow(false)
  }
  return (
    <section>
      <div className="at-heading">
        <h3>
          <Swords />
          {msg.battleReports}
        </h3>
        <span>
          {msg.inSave}
          {fmt(rows.length)}
        </span>
      </div>
      <p className="at-note">{msg.battleReportHint}</p>
      <div className="at-toolbar">
        <Find hint={msg.locationCountryBattleNo} value={query} set={setQuery} />
        {p.code && (
          <select aria-label={msg.battleRole} value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">{msg.bothRoles}</option>
            <option value="attack">{msg.weAttack}</option>
            <option value="defense">{msg.weDefend}</option>
          </select>
        )}
        <select aria-label={msg.outcome} value={result} onChange={(e) => setResult(e.target.value)}>
          <option value="">{msg.allOutcomes}</option>
          {p.code && (
            <>
              <option value="win">{msg.ourVictories}</option>
              <option value="loss">{msg.ourDefeats}</option>
            </>
          )}
          <option value="attacked">{msg.attackerVictory}</option>
          <option value="defended">{msg.defenderVictory}</option>
        </select>
        <select aria-label={msg.sortBattles} value={order} onChange={(e) => setOrder(e.target.value)}>
          <option value="latest">{msg.newestFirst}</option>
          <option value="earliest">{msg.oldestFirst}</option>
          <option value="heavy">{msg.totalLosses}</option>
          <option value="attack">{msg.attritionAttackerLosses}</option>
          <option value="defense">{msg.attritionDefenderLosses}</option>
        </select>
        {rows.some((x) => x.b.snow) && (
          <button
            className="at-btn"
            title={msg.snowBattlesOnly}
            aria-label={msg.snowBattlesOnly}
            aria-pressed={snow}
            onClick={() => setSnow(!snow)}
          >
            <Snowflake size={16} />
          </button>
        )}
        {(query || role || result || snow) && (
          <button className="at-btn" aria-label={msg.resetBattleFilters} onClick={reset}>
            <X size={15} />
          </button>
        )}
      </div>
      {!!filtered.length && <BattleTotals p={p} rows={filtered} />}
      <Pages
        key={JSON.stringify([query, role, result, snow, order])}
        rows={filtered}
        size={10}
        summary={msg.battlesSelected}
      >
        {(page) => <BattlePage key={page[0].b.battle} p={p} page={page} />}
      </Pages>
    </section>
  )
}
export function Battles(p: ReportProps) {
  const query = p.province ? `province=${p.province}` : `code=${encodeURIComponent(p.code)}`
  const url = api(p.repo.c, `battles/${p.s.stamp.frame}?${query}`)
  return (
    <div className="at-report">
      <Read<Battle[]> url={url} key={url}>
        {(items) => <BattleLog p={p} items={items} />}
      </Read>
    </div>
  )
}
