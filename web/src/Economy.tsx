import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Anchor,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Construction,
  Factory,
  Globe2,
  Hammer,
  MapPin,
  PackageCheck,
  Pickaxe,
  Search,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { addHours, api, dateLabel, faction, fmt, keyText, norm, request, signed } from './data'
import type { Replay } from './data'
import type { ReportProps } from './report'
import './economy.css'

type Kind = 'M' | 'N' | 'C'
type Slot = [index: number, efficiency: number, estimatedIC: number | null]
type Line = {
  tag: string
  kind: Kind
  line: number
  priority: number
  model: number | null
  manufacturer: number | null
  name: string | null
  type: string | null
  category: string | null
  creator: string | null
  active: number
  requested: number
  queued: number
  remaining: number
  speed: number
  progress: number
  cost: number
  building: string
  location: number | null
  repair: number
  conversion: number
  allied: number
  ic_per_factory: number | null
  units_per_day: number | null
  slots?: Slot[]
  resources: [key: string, amount: number, need: number][]
}
type Model = { name: string; type: string; modules: [string, string][] }
type Building = {
  tag: string
  state: number
  building: string
  level: number
  healthy: number
  partial: number
}
type Contract = { buyer: string; seller: string }
type Payment = Contract & { start_hours: number; required_cic: number; lent_cic: number }
type Trade = Payment & {
  receiver: string
  contract: number
  resource: string
  delivered: number
  efficiency: number
  convoy_efficiency: number
}
type License = Payment & { model: number }
type Market = Contract & {
  contract: number
  speed: number
  cic: number
  days: number
  completed: number
  progress: number
  transfer: number
  collected: number
}
type Report = {
  tag: string
  kind: string
  category: string
  total: number
  report_hours: number
  report_index: number
  days: number
}
type EconomyData = {
  lines: Line[]
  models: Record<string, Model>
  reports: Report[]
  buildings: Building[]
  trade: Trade[]
  licenses: License[]
  market: Market[]
}
const empty: EconomyData = {
  lines: [],
  models: {},
  reports: [],
  buildings: [],
  trade: [],
  licenses: [],
  market: [],
}
const industries = [
  {
    key: 'M',
    name: 'Военные заводы',
    short: 'Заводы',
    icon: Factory,
    total: 'military',
    part: 'mil',
    ic: 'mil_ic',
    rate: 'mil_rate',
    unit: 'Заводы',
  },
  {
    key: 'N',
    name: 'Верфи',
    short: 'Верфи',
    icon: Anchor,
    total: 'dockyards',
    part: 'dock',
    ic: 'naval_ic',
    rate: 'naval_rate',
    unit: 'Верфи',
  },
  {
    key: 'C',
    name: 'Гражданские фабрики',
    short: 'Стройки',
    icon: Construction,
    total: 'civilian',
    part: 'civ',
    ic: 'civ_ic',
    rate: 'civ_rate',
    unit: 'Фабрики',
  },
] as const
const context = createContext<
  (ReportProps & { data: EconomyData; tags: string[]; coalition: boolean }) | null
>(null)
function useEconomy() {
  return useContext(context)!
}
function sum<T>(rows: T[], value: (item: T) => number) {
  return rows.reduce((n, row) => n + value(row), 0)
}
function ratio(a: number, b: number) {
  return b > 0 ? a / b : null
}
function percent(value: number | null, places = 1) {
  return value == null ? '—' : `${fmt(value, places)}%`
}
function decimal(value: number | null, places = 2) {
  if (value != null && value !== 0 && Math.abs(value) < 10 ** -places) return fmt(value, 5)
  return fmt(value, places)
}
function meanEfficiency(slots: Slot[]) {
  return ratio(
    sum(slots, (slot) => slot[1]),
    slots.length,
  )
}
function groupBy<T>(items: T[], key: (item: T) => string) {
  const result = new Map<string, T[]>()
  for (const row of items) {
    const k = key(row)
    if (!result.has(k)) result.set(k, [])
    result.get(k)!.push(row)
  }
  return result
}
// HOI4 uses a 365-day calendar with a 5000-year offset. Year 1 marks an uninitialized report.
function gameDate(hours: number) {
  if (!hours || hours < 5002 * 365 * 24) return '—'
  const y = Math.floor(hours / (365 * 24)) - 5000
  return dateLabel(addHours(`${y}-01-01 00:00`, hours % (365 * 24)), 'numbers')
}
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })
function matchesAll(query: string, ...fields: (string | number | null | undefined)[]) {
  if (!query.trim()) return true
  const text = norm(fields.join(' '))
  return norm(query.trim())
    .split(/\s+/)
    .every((word) => text.includes(word))
}
function Section({
  title,
  icon: Icon,
  aside,
  children,
  open = false,
}: {
  title: string
  icon: LucideIcon
  aside?: ReactNode
  children: ReactNode
  open?: boolean
}) {
  return (
    <details className="eco-section" open={open}>
      <summary>
        <Icon size={16} />
        <h3>{title}</h3>
        <span>{aside}</span>
        <ChevronDown size={16} />
      </summary>
      <div className="eco-body">{children}</div>
    </details>
  )
}
function SearchBox({
  value,
  change,
  placeholder,
}: {
  value: string
  change: (s: string) => void
  placeholder: string
}) {
  return (
    <label className="eco-search">
      <Search size={14} />
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      {value && (
        <button aria-label="Очистить поиск" onClick={() => change('')}>
          <X size={14} />
        </button>
      )}
    </label>
  )
}
function Nation({ tag, short = false }: { tag: string; short?: boolean }) {
  const { repo, s, select, code } = useEconomy()
  const src = repo.flag(tag, s),
    name = repo.name(tag, s)
  const label = (
    <>
      {src && <img src={src} alt="" />}
      {short ? tag : name}
    </>
  )
  const title = `${name} · ${tag}`
  return tag === code || !s.data.nations[tag] ? (
    <span className="eco-nation" title={title}>
      {label}
    </span>
  ) : (
    <button className="eco-nation" title={title} onClick={() => select(tag)}>
      {label}
    </button>
  )
}
function TagSelect({ tag, onChange }: { tag: string; onChange: (value: string) => void }) {
  const { repo, s, tags, coalition } = useEconomy()
  return coalition ? (
    <select aria-label="Страна альянса" value={tag} onChange={(e) => onChange(e.target.value)}>
      <option value="">Все страны</option>
      {tag && !tags.includes(tag) && <option value={tag}>{repo.name(tag, s)} · вне альянса</option>}
      {tags.map((t) => (
        <option key={t} value={t}>
          {repo.name(t, s)} · {t}
        </option>
      ))}
    </select>
  ) : null
}
function Plot({ metric, label, children }: { metric: string; label: string; children: ReactNode }) {
  const { plot, repo } = useEconomy()
  return metric in repo.fields ? (
    <button className="eco-plot" title={`График · ${label}`} onClick={() => plot(metric)}>
      {children}
      <ChartNoAxesCombined size={13} />
    </button>
  ) : (
    <>{children}</>
  )
}
function Bar({ value, max = 100 }: { value: number; max?: number }) {
  return (
    <span className="eco-bar" aria-hidden="true">
      <span style={{ width: `${max ? Math.max(0, Math.min(100, (100 * value) / max)) : 0}%` }} />
    </span>
  )
}

type Value = string | number | null
type Column<T> = {
  label: string
  value: (item: T) => Value
  cell?: (item: T) => ReactNode
  title?: string
  left?: boolean
  up?: boolean
  action?: boolean
}
function amount<T>(label: string, value: (item: T) => number | null, places = 0, title?: string): Column<T> {
  return { label, value, title, cell: (item) => decimal(value(item), places) }
}
function country<T extends { tag: string }>(repo: Replay, short = false): Column<T> {
  return {
    label: 'Страна',
    left: true,
    up: true,
    value: (r) => repo.name(r.tag),
    cell: (r) => <Nation tag={r.tag} short={short} />,
  }
}
const pageSize = 10
function Grid<T>({
  items,
  columns,
  rowKey,
  initial,
  detail,
  label,
  scope = '',
}: {
  items: T[]
  columns: Column<T>[]
  rowKey: (item: T) => string
  initial: string
  label: string
  detail?: (item: T) => ReactNode
  scope?: string
}) {
  const [sorting, setSorting] = useState<{ label: string; up: boolean }>()
  const [expanded, setExpanded] = useState('')
  const [cursor, setCursor] = useState({ scope, page: 0 })
  const root = useRef<HTMLDivElement>(null)
  const current =
    columns.find((c) => c.label === sorting?.label) || columns.find((c) => c.label === initial) || columns[0]
  const up = current.label === sorting?.label ? sorting.up : !!current.up
  const sorted = items.slice().sort((a, b) => {
    const x = current.value(a),
      y = current.value(b)
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    const order =
      typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
    return up ? order : -order
  })
  if (!items.length) return <p className="eco-note eco-empty">Нет записей для этого выбора</p>
  const last = Math.ceil(items.length / pageSize) - 1
  const page = cursor.scope === scope ? Math.min(last, cursor.page) : 0
  const offset = page * pageSize
  function turn(page: number) {
    setCursor({ scope, page })
    setExpanded('')
    root.current?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <div ref={root} className="eco-grid">
      <div className="eco-scroll">
        <table aria-label={label}>
          <thead>
            <tr>
              {columns.map((c, i) => {
                if (c.action) return <th key={c.label}>{c.label}</th>
                const active = c === current,
                  Icon = active ? (up ? ArrowUp : ArrowDown) : ChevronsUpDown
                return (
                  <th
                    key={c.label}
                    className={c.left ? 'eco-left' : ''}
                    aria-sort={active ? (up ? 'ascending' : 'descending') : 'none'}
                  >
                    <button
                      title={c.title || `Сортировать · ${c.label}`}
                      onClick={() => {
                        setSorting({ label: c.label, up: active ? !up : !!c.up })
                        setCursor({ scope, page: 0 })
                      }}
                    >
                      {i === 0 && detail && <span className="eco-indent" />}
                      {c.label}
                      <Icon size={11} />
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(offset, offset + pageSize).map((item) => {
              const id = rowKey(item),
                show = detail && expanded === id
              const toggle = () => setExpanded(show ? '' : id)
              return (
                <Fragment key={id}>
                  <tr
                    className={detail ? `eco-expandable${show ? ' eco-expanded' : ''}` : ''}
                    onClick={
                      detail
                        ? (e) => {
                            if (!(e.target as Element).closest('button')) toggle()
                          }
                        : undefined
                    }
                  >
                    {columns.map((c, i) => {
                      const content = c.cell ? c.cell(item) : (c.value(item) ?? '—')
                      return (
                        <td key={c.label} className={c.left ? 'eco-left' : ''}>
                          {i === 0 && detail ? (
                            <button className="eco-toggle" onClick={toggle} aria-expanded={!!show}>
                              <ChevronRight size={14} />
                              <span>{content}</span>
                            </button>
                          ) : (
                            content
                          )}
                        </td>
                      )
                    })}
                  </tr>
                  {show && (
                    <tr>
                      <td className="eco-detail" colSpan={columns.length}>
                        {detail(item)}
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      {last > 0 && (
        <div className="eco-pages">
          <span>
            {fmt(offset + 1)}–{fmt(Math.min(offset + pageSize, items.length))} из {fmt(items.length)}
          </span>
          <button aria-label="Предыдущая страница" disabled={!page} onClick={() => turn(page - 1)}>
            <ChevronLeft size={15} />
          </button>
          <select aria-label="Страница" value={page} onChange={(e) => turn(Number(e.target.value))}>
            {Array.from({ length: last + 1 }, (_, i) => (
              <option key={i} value={i}>
                {i + 1} / {last + 1}
              </option>
            ))}
          </select>
          <button aria-label="Следующая страница" disabled={page === last} onClick={() => turn(page + 1)}>
            <ChevronRight size={15} />
          </button>
        </div>
      )}
    </div>
  )
}

function Summary() {
  const { repo, s, code, data } = useEconomy()
  const metric = (key: string) => repo.atIndex(code, key, s.i)
  const total = metric('total_ic')
  const efficiency = meanEfficiency(data.lines.flatMap((l) => l.slots ?? []))
  return (
    <div className="eco-overview">
      <div className="eco-heading">
        <h3>Выработка</h3>
        <Plot metric="total_ic" label="Суммарная выработка">
          {decimal(total)} IC/сут
        </Plot>
        <span className="eco-grow" />
        <span>Предприятий</span>
        <Plot metric="factories" label="Все предприятия">
          {fmt(metric('factories'))}
        </Plot>
      </div>
      <div className="eco-stack" aria-hidden="true">
        {industries.map((ind) => (
          <span
            key={ind.key}
            data-kind={ind.key}
            style={{ flexGrow: total ? (metric(ind.ic) ?? 0) / total : 0 }}
          />
        ))}
      </div>
      <div className="eco-cards">
        {industries.map(({ key, name, icon: Icon, total: count, part, ic, rate }) => {
          const speed = metric(ic)
          return (
            <div key={key} className="eco-card" data-kind={key}>
              <h4>
                <Icon size={15} />
                {name}
                <span>{total && speed != null ? percent((100 * speed) / total) : '—'}</span>
              </h4>
              <div className="eco-speed">
                <Plot metric={ic} label={`${name} · IC/сут`}>
                  {decimal(speed)} <small>IC/сут</small>
                </Plot>
              </div>
              <div className="eco-stats">
                <span>Занято</span>
                <Plot metric={'active_' + part} label={`${name} · занято`}>
                  {fmt(metric('active_' + part))}
                </Plot>
                <span>Всего</span>
                <Plot metric={count} label={name}>
                  {fmt(metric(count))}
                </Plot>
                <span>Исправно</span>
                <b>{fmt(metric('healthy_' + part))}</b>
                <span title="Уже входят в общее число предприятий">Вне карты</span>
                <b>{fmt(metric('offsite_' + part))}</b>
              </div>
              <div className="eco-caption">
                <span>IC/сут на 1 занятый слот</span>
                <Plot metric={rate} label={`${name} · IC/сут на слот`}>
                  {decimal(metric(rate), 3)}
                </Plot>
              </div>
              <div className="eco-caption">
                {key === 'M' ? (
                  <>
                    <span>Эффективность слотов</span>
                    <b>{percent(efficiency)}</b>
                  </>
                ) : key === 'N' ? (
                  <>
                    <span>Занято линий</span>
                    <b>{fmt(data.lines.filter((l) => l.kind === 'N' && l.active > 0).length)}</b>
                  </>
                ) : (
                  <>
                    <span title="Уже входит в выработку гражданских фабрик">На ремонт, IC/сут</span>
                    <Plot metric="repair_ic" label="Ремонт">
                      {decimal(metric('repair_ic'))}
                    </Plot>
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>
      <p className="eco-note">
        Итоги включают предприятия под контролем и вне карты. Занятость взята из очередей и может превышать
        число исправных предприятий.
      </p>
    </div>
  )
}
function Members() {
  const { repo, s, tags, data } = useEconomy()
  const [query, setQuery] = useState('')
  const lines = groupBy(data.lines, (r) => r.tag)
  const rows = tags
    .filter((tag) => matchesAll(query, tag, repo.name(tag, s)))
    .map((tag) => ({
      tag,
      m: (key: string) => repo.atIndex(tag, key, s.i),
      eff: meanEfficiency((lines.get(tag) ?? []).flatMap((l) => l.slots ?? [])),
    }))
  const columns: Column<(typeof rows)[number]>[] = [
    country(repo),
    amount('IC/сут', (r) => r.m('total_ic'), 2),
  ]
  for (const { unit, part, total, ic } of industries) {
    columns.push(
      {
        label: unit,
        value: (r) => r.m('active_' + part),
        title: 'Занято / всего',
        cell: (r) => (
          <>
            {fmt(r.m('active_' + part))}
            <span className="eco-sub"> / {fmt(r.m(total))}</span>
          </>
        ),
      },
      amount('IC · ' + unit.toLowerCase(), (r) => r.m(ic), 2, 'Выработка за сутки'),
    )
    if (part === 'mil')
      columns.push({
        label: 'Эфф.',
        value: (r) => r.eff,
        cell: (r) => percent(r.eff),
        title: 'Средняя эффективность военных заводов',
      })
  }
  columns.push(
    amount('После сделок', (r) => r.m('civ_after_trade'), 0, 'Исправные фабрики после торговли и лицензий'),
  )
  return (
    <Section title="Промышленность по странам" icon={Globe2} aside={`${fmt(tags.length)} в альянсе`}>
      <div className="eco-tools">
        <SearchBox value={query} change={setQuery} placeholder="Страна или тег" />
        <span className="eco-note">Занято / всего · Выработка в IC/сут</span>
      </div>
      <Grid
        label="Промышленность стран альянса"
        items={rows}
        columns={columns}
        initial="IC/сут"
        rowKey={(r) => r.tag}
        scope={query}
      />
    </Section>
  )
}

// The same location field can refer to a province or a state. Leave unfamiliar
// mod building types unlinked when the number could mean either one.
const stateBuildings = new Set([
  'industrial_complex',
  'arms_factory',
  'dockyard',
  'air_base',
  'infrastructure',
  'anti_air_building',
  'radar_station',
  'synthetic_refinery',
  'fuel_silo',
  'nuclear_reactor',
  'rocket_site',
  'stronghold_network',
  'mega_gun_emplacement',
  'nuclear_reactor_heavy_water',
  'commercial_nuclear_reactor',
  'energy_infrastructure',
  'industrial_infrastructure',
])
const provinceBuildings = new Set([
  'rail_way',
  'naval_base',
  'supply_node',
  'bunker',
  'coastal_bunker',
  'air_facility',
  'naval_facility',
  'land_facility',
  'nuclear_facility',
  'naval_supply_hub',
  'naval_headquarters',
  'dam',
  'dam_mountain',
  'cataract_dam_mountain',
  'canal_kiel',
  'canal_panama',
])
const regionAnchors = new WeakMap<Replay, Map<number, number>>()
function stateProvince(repo: Replay, state: number) {
  const city = repo.stateCities[state]?.[0]
  if (city) return city
  let anchors = regionAnchors.get(repo)
  if (!anchors) {
    anchors = new Map()
    for (const [id, , , area, , land] of repo.atlas.provinces)
      if (land && area && !anchors.has(area)) anchors.set(area, id)
    regionAnchors.set(repo, anchors)
  }
  return anchors.get(state)
}
function buildLocation(repo: Replay, { location: id, building }: Line) {
  if (!id) return { text: '', province: undefined }
  if (stateBuildings.has(building)) return { text: repo.state(id), province: stateProvince(repo, id) }
  if (provinceBuildings.has(building) && repo.prov[id])
    return { text: `${repo.city(id)} · #${id}`, province: id }
  return { text: `Место #${id}`, province: undefined }
}
function Place({ text, province }: { text: string; province?: number }) {
  const { go } = useEconomy()
  return province ? (
    <button className="eco-place" title={`Показать на карте · ${text}`} onClick={() => go(province)}>
      <MapPin size={13} />
      {text}
    </button>
  ) : (
    <>{text || '—'}</>
  )
}
function describe(repo: Replay, line: Line) {
  const kind = line.kind === 'C' ? line.building : line.type
  const type = kind ? repo.term(kind) : ''
  const group = line.category || kind || ''
  const title = line.name || type || (line.model ? `Модель #${line.model}` : `Линия #${line.line}`)
  const place = buildLocation(repo, line)
  const notes = [
    line.repair ? 'Ремонт' : '',
    line.conversion ? 'Переоборудование' : '',
    line.allied ? 'Для союзника' : '',
  ].filter(Boolean)
  const subtype = [...notes, place.text, type !== title ? type : ''].filter(Boolean).join(' · ')
  const slots = line.slots ?? []
  return {
    ...line,
    title,
    subtype,
    group,
    place,
    notes,
    slots,
    eff: meanEfficiency(slots),
    shortage: sum(line.resources, (r) => r[2]),
    key: `${line.tag}-${line.kind}-${line.line}`,
  }
}
type Work = ReturnType<typeof describe>
function lineInputs(lines: Line[]) {
  const groups = groupBy(
    lines.flatMap((l) => l.resources),
    (r) => r[0],
  )
  return [...groups].map(([key, values]) => ({
    key,
    used: sum(values, (v) => v[1]),
    lack: sum(values, (v) => v[2]),
  }))
}
function Inputs({ lines }: { lines: Line[] }) {
  const { repo } = useEconomy()
  return (
    <div className="eco-inputs">
      {lineInputs(lines).map(({ key, used, lack }) => (
        <span key={key} title={`${repo.term(key)} · выделено ${fmt(used, 5)} · нужно ещё ${fmt(lack, 5)}`}>
          {repo.term(key)} <b>{decimal(used)}</b>
          {lack > 0 && <b className="eco-loss">−{decimal(lack)}</b>}
        </span>
      ))}
    </div>
  )
}
function Slots({ line }: { line: Work }) {
  const [sort, setSort] = useState('slot')
  const slots = line.slots.slice()
  if (!slots.length) return <p className="eco-note">Эффективность слотов для этой линии не записана.</p>
  if (sort === 'high') slots.sort((a, b) => b[1] - a[1])
  if (sort === 'low') slots.sort((a, b) => a[1] - b[1])
  if (sort === 'ic') slots.sort((a, b) => (b[2] ?? -1) - (a[2] ?? -1))
  const values = slots.map((slot) => slot[1]),
    peak = Math.max(...values)
  return (
    <div className="eco-slotlist">
      <div className="eco-tools">
        <strong>
          Слоты · {fmt(slots.length)} из {fmt(line.active)}
        </strong>
        <span className="eco-note">
          От {percent(Math.min(...values), 2)} до {percent(peak, 2)} · среднее {percent(line.eff, 2)}
        </span>
        <select aria-label="Сортировка слотов" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="slot">По номеру</option>
          <option value="high">Сначала эффективные</option>
          <option value="low">Сначала отстающие</option>
          <option value="ic">По оценке IC/сут</option>
        </select>
      </div>
      <p className="eco-note">
        Эффективность из сохранения. Оценка IC/сут делит выработку линии пропорционально эффективности всех
        занятых слотов. Привязки к региону нет.
      </p>
      <div className="eco-slots">
        {slots.map(([id, eff, ic]) => (
          <div key={id} title={`${percent(eff, 5)} · ${fmt(ic, 5)} IC/сут`}>
            <small>#{id}</small>
            <b>{percent(eff, 2)}</b>
            <span>{ic == null ? '—' : `≈ ${decimal(ic, 3)}`}</span>
            <Bar value={eff} max={Math.max(100, peak)} />
          </div>
        ))}
      </div>
    </div>
  )
}
function LineDetail({ line: l }: { line: Work }) {
  const { data, repo } = useEconomy()
  const model = l.model != null ? data.models[l.model] : undefined
  return (
    <div className="eco-lineinfo">
      <div className="eco-tools">
        <strong>{l.title}</strong>
        <span>Линия #{l.line}</span>
        {l.model != null && <span>Модель #{l.model}</span>}
        {l.creator && <Nation tag={l.creator} />}
        {l.place.text && <Place {...l.place} />}
        {l.notes.map((note) => (
          <span key={note}>{note}</span>
        ))}
      </div>
      <div className="eco-facts">
        <span>
          Занято <b>{fmt(l.active)}</b>
        </span>
        {l.kind !== 'C' && (
          <>
            <span>
              Запрошено <b>{fmt(l.requested)}</b>
            </span>
            <span>
              В очереди <b>{fmt(l.queued)}</b>
            </span>
          </>
        )}
        <span>
          IC/сут <b>{fmt(l.speed, 5)}</b>
        </span>
        <span>
          IC/сут на слот <b>{fmt(l.ic_per_factory, 5)}</b>
        </span>
        <span>
          Прогресс, IC <b>{fmt(l.progress, 5)}</b>
        </span>
        <span>
          Цена, IC <b>{fmt(l.cost, 5)}</b>
        </span>
        <span>
          Осталось <b>{l.remaining < 0 ? '∞' : fmt(l.remaining)}</b>
        </span>
        <span>
          Ед/сут <b>{fmt(l.units_per_day, 5)}</b>
        </span>
      </div>
      {!!l.resources.length && (
        <div className="eco-tools">
          <span>
            Выделено · <span className="eco-loss">не хватает</span>
          </span>
          <Inputs lines={[l]} />
        </div>
      )}
      {l.kind === 'M' && <Slots line={l} />}
      {l.kind === 'N' && (
        <p className="eco-note">
          У верфей нет набора эффективности. Показана средняя выработка на занятую верфь.
        </p>
      )}
      {l.type && (
        <div className="eco-tools">
          <span>{repo.term(l.type)}</span>
          <code>{l.type}</code>
          {l.manufacturer != null && <span>Производитель #{l.manufacturer}</span>}
        </div>
      )}
      {!!model?.modules?.length && (
        <details className="eco-modules">
          <summary>Модули · {fmt(model.modules.length)}</summary>
          <div>
            {model.modules.map(([slot, name], i) => (
              <span key={i} title={`${slot} · ${name}`}>
                {repo.term(slot)}
                <strong>{repo.term(name)}</strong>
              </span>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}
function NameCell({ line }: { line: Work }) {
  return (
    <span className="eco-product">
      <strong>{line.title}</strong>
      {line.subtype && <small>{line.subtype}</small>}
      {line.shortage > 0 && <small className="eco-loss">Нехватка ресурсов</small>}
    </span>
  )
}
function Efficiency({ value }: { value: number | null }) {
  return (
    <span className="eco-eff">
      {percent(value)}
      {value != null && <Bar value={value} />}
    </span>
  )
}
function LineTable({ lines, kind, scope }: { lines: Work[]; kind: Kind; scope: string }) {
  const { repo, coalition } = useEconomy()
  const mil = kind === 'M',
    civ = kind === 'C'
  const columns: Column<Work>[] = [
    {
      label: civ ? 'Объект' : 'Продукция',
      left: true,
      value: (l) => l.title,
      up: true,
      cell: (l) => <NameCell line={l} />,
    },
    { label: '№', title: 'Приоритет в очереди страны', up: true, value: (l) => l.priority + 1 },
  ]
  if (coalition) columns.push(country(repo, true))
  if (civ)
    columns.push({
      label: 'Фабрики',
      value: (l) => l.active,
      cell: (l) => <span className={!l.active ? 'eco-sub' : ''}>{fmt(l.active)}</span>,
    })
  else
    columns.push({
      label: mil ? 'Заводы' : 'Верфи',
      title: 'Занято / запрошено',
      value: (l) => l.active,
      cell: (l) => (
        <>
          {fmt(l.active)}
          <span className={l.active < l.requested ? 'eco-warn' : 'eco-sub'}> / {fmt(l.requested)}</span>
        </>
      ),
    })
  if (mil)
    columns.push({
      label: 'Эфф.',
      value: (l) => l.eff,
      cell: (l) => <Efficiency value={l.eff} />,
      title: 'Средняя эффективность записанных слотов',
    })
  const maxSpeed = Math.max(...lines.map((l) => l.speed))
  columns.push(
    {
      label: 'IC/сут',
      value: (l) => l.speed,
      cell: (l) => (
        <span className={l.speed ? 'eco-output' : 'eco-sub'}>
          {decimal(l.speed)}
          <Bar value={l.speed} max={maxSpeed} />
        </span>
      ),
    },
    amount('На слот', (l) => l.ic_per_factory, 3, 'IC/сут на одно занятое предприятие'),
    amount(
      'Ед/сут',
      (l) => l.units_per_day,
      kind === 'M' ? 3 : 5,
      'Выработка за сутки, делённая на цену изделия или постройки',
    ),
    {
      label: 'Готово',
      title: 'Прогресс / цена, IC',
      value: (l) => ratio(l.progress, l.cost),
      cell: (l) => (
        <span className="eco-progress">
          {decimal(l.progress)}
          <small> / {decimal(l.cost)}</small>
          <Bar value={l.progress} max={l.cost} />
        </span>
      ),
    },
    {
      label: 'Ост.',
      title: 'Оставшееся количество по заказу',
      value: (l) => (l.remaining < 0 ? Infinity : l.remaining),
      cell: (l) => (l.remaining < 0 ? '∞' : fmt(l.remaining)),
    },
  )
  if (!mil && !civ)
    columns.push({
      label: 'Ресурсы',
      left: true,
      value: (l) => l.shortage,
      cell: (l) => <Inputs lines={[l]} />,
    })
  return (
    <Grid
      label="Линии производства"
      items={lines}
      columns={columns}
      rowKey={(l) => l.key}
      detail={(l) => <LineDetail line={l} />}
      initial={civ ? '№' : 'IC/сут'}
      scope={scope}
    />
  )
}
function SlotTable({ lines, scope }: { lines: Work[]; scope: string }) {
  const { repo, coalition } = useEconomy()
  const rows = lines.flatMap((line) =>
    line.slots.map(([slot, eff, ic]) => ({ line, tag: line.tag, slot, eff, ic })),
  )
  const columns: Column<(typeof rows)[number]>[] = [
    {
      label: 'Продукция',
      left: true,
      up: true,
      value: (r) => r.line.title,
      cell: (r) => <NameCell line={r.line} />,
    },
  ]
  if (coalition) columns.push(country(repo, true))
  columns.push(
    { label: 'Линия', value: (r) => r.line.line, up: true },
    { label: 'Слот', value: (r) => r.slot, up: true },
    { label: 'Эффективность', value: (r) => r.eff, cell: (r) => <Efficiency value={r.eff} /> },
    amount('≈ IC/сут', (r) => r.ic, 4),
    amount('Среднее', (r) => r.line.ic_per_factory, 4, 'IC/сут на занятый слот этой линии'),
    amount('Линия, IC/сут', (r) => r.line.speed, 3),
  )
  return (
    <>
      <p className="eco-note">
        Слотов в сохранении · {fmt(rows.length)}. Оценка IC/сут пропорциональна эффективности слота при полном
        наборе данных по линии.
      </p>
      <Grid
        label="Слоты военных заводов"
        items={rows}
        columns={columns}
        initial="Эффективность"
        scope={scope}
        rowKey={(r) => `${r.line.key}-${r.slot}`}
      />
    </>
  )
}
function Groups({
  lines,
  kind,
  scope,
  by,
  drill,
}: {
  lines: Work[]
  kind: Kind
  scope: string
  by: string
  drill: (key: string) => void
}) {
  const { repo } = useEconomy()
  const rows = [...groupBy(lines, (l) => (by === 'country' ? l.tag : l.group))].map(([key, items]) => {
    const active = sum(items, (l) => l.active),
      speed = sum(items, (l) => l.speed)
    return {
      key,
      tag: key,
      name: by === 'country' ? repo.name(key) : repo.term(key),
      items,
      active,
      speed,
      avg: ratio(speed, active),
      eff: meanEfficiency(items.flatMap((l) => l.slots)),
      lack: sum(items, (l) => l.shortage),
      rate: items.every((l) => l.units_per_day != null) ? sum(items, (l) => l.units_per_day!) : null,
    }
  })
  const columns: Column<(typeof rows)[number]>[] = [
    by === 'country' ? country(repo) : { label: 'Тип', value: (r) => r.name, up: true, left: true },
    amount('Линий', (r) => r.items.length),
    amount('Занято', (r) => r.active),
    amount('IC/сут', (r) => r.speed, 2),
    amount('На слот', (r) => r.avg, 3),
  ]
  if (kind === 'M')
    columns.push({ label: 'Эфф.', value: (r) => r.eff, cell: (r) => <Efficiency value={r.eff} /> })
  if (by === 'group') columns.push(amount('Ед/сут', (r) => r.rate, 4))
  if (kind !== 'C')
    columns.push({
      label: 'Ресурсы',
      left: true,
      value: (r) => r.lack,
      cell: (r) => <Inputs lines={r.items} />,
    })
  columns.push({
    label: 'Состав',
    action: true,
    value: () => null,
    cell: (r) => (
      <button className="eco-link" onClick={() => drill(r.key)}>
        Линии <ChevronRight size={13} />
      </button>
    ),
  })
  return (
    <Grid
      label="Сводка по линиям"
      items={rows}
      columns={columns}
      rowKey={(r) => r.key}
      initial="IC/сут"
      scope={scope}
    />
  )
}
function Production({ all }: { all: Work[] }) {
  const { repo, coalition } = useEconomy()
  const [kind, setKind] = useState<Kind>(
    industries.find((ind) => all.some((l) => l.kind === ind.key))?.key ?? 'M',
  )
  const [view, setView] = useState('lines'),
    [tag, setTag] = useState(''),
    [query, setQuery] = useState('')
  const [status, setStatus] = useState(''),
    [type, setType] = useState(''),
    [resource, setResource] = useState('')
  const filtered = all.filter((l) => l.kind === kind && (!tag || tag === l.tag))
  const groups = [...new Set(filtered.map((l) => l.group))]
    .filter(Boolean)
    .sort((a, b) => collator.compare(repo.term(a), repo.term(b)))
  const statuses: [string, string, (l: Work) => boolean][] = [
    ['active', 'Заняты', (l) => l.active > 0],
    ['idle', 'Без назначения', (l) => !l.active],
  ]
  if (kind === 'C')
    statuses.push(
      ['work', 'Новое строительство', (l) => !l.repair && !l.conversion],
      ['repair', 'Ремонт', (l) => !!l.repair],
    )
  else
    statuses.push(
      ['need', 'Нужны ресурсы', (l) => l.shortage > 0],
      ['waiting', 'Ждут предприятий', (l) => l.queued > 0],
    )
  if (status === 'conversion' || filtered.some((l) => l.conversion))
    statuses.push(['conversion', 'Переоборудование', (l) => !!l.conversion])
  if (status === 'allied' || filtered.some((l) => l.allied))
    statuses.push(['allied', 'Для союзников', (l) => !!l.allied])
  const test = statuses.find((opt) => opt[0] === status)?.[2]
  const base = filtered.filter(
    (l) =>
      (!test || test(l)) &&
      (!type || l.group === type) &&
      matchesAll(
        query,
        l.title,
        l.subtype,
        l.type,
        l.category,
        l.creator,
        l.tag,
        repo.name(l.tag),
        repo.term(l.group),
        l.line,
        l.model,
        l.location,
        ...l.resources.flatMap(([key]) => [key, repo.term(key)]),
      ),
  )
  const lines = resource ? base.filter((l) => l.resources.some((r) => r[0] === resource)) : base
  const inputs = lineInputs(lines)
  if (resource && !inputs.length) inputs.push({ key: resource, used: 0, lack: 0 })
  const active = sum(lines, (l) => l.active),
    speed = sum(lines, (l) => l.speed)
  const scope = JSON.stringify([query, tag, type, status, resource])
  function reset() {
    setQuery('')
    setType('')
    setStatus('')
    setResource('')
  }
  return (
    <Section title="Производственные линии" icon={Hammer} open aside={`${fmt(all.length)} в очередях`}>
      <div className="eco-tools">
        <div className="eco-switch">
          {industries.map(({ key, short, icon: Icon }) => (
            <button
              key={key}
              data-kind={key}
              title="Число линий в очереди"
              aria-pressed={key === kind}
              onClick={() => {
                if (kind === key) return
                setKind(key)
                reset()
                if (view === 'slots') setView('lines')
              }}
            >
              <Icon size={14} />
              {short} <b>{all.filter((l) => l.kind === key && (!tag || l.tag === tag)).length}</b>
            </button>
          ))}
        </div>
        <span className="eco-grow" />
        <TagSelect
          tag={tag}
          onChange={(v) => {
            setTag(v)
            setType('')
            setResource('')
            setStatus('')
          }}
        />
        <select aria-label="Разбивка производства" value={view} onChange={(e) => setView(e.target.value)}>
          <option value="lines">По линиям</option>
          <option value="group">По типам</option>
          {coalition && <option value="country">По странам</option>}
          {kind === 'M' && <option value="slots">По слотам</option>}
        </select>
      </div>
      <div className="eco-tools">
        <SearchBox
          value={query}
          change={(v) => {
            setQuery(v)
            setResource('')
          }}
          placeholder={kind === 'C' ? 'Постройка, регион или номер' : 'Модель, ресурс или номер линии'}
        />
        <select
          aria-label="Тип продукции"
          value={type}
          onChange={(e) => {
            setType(e.target.value)
            setResource('')
          }}
        >
          <option value="">Все типы</option>
          {type && !groups.includes(type) && <option value={type}>{repo.term(type)}</option>}
          {groups.map((k) => (
            <option value={k} key={k}>
              {repo.term(k)}
            </option>
          ))}
        </select>
        <select
          aria-label="Состояние линии"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value)
            setResource('')
          }}
        >
          <option value="">Все состояния</option>
          {statuses.map(([k, text]) => (
            <option key={k} value={k}>
              {text}
            </option>
          ))}
        </select>
        {(query || tag || status || type || resource) && (
          <button
            className="eco-link"
            onClick={() => {
              reset()
              setTag('')
            }}
          >
            Сбросить
          </button>
        )}
      </div>
      <div className="eco-rollup" data-kind={kind}>
        <span>
          Линий <b>{fmt(lines.length)}</b>
        </span>
        <span>
          Занято <b>{fmt(active)}</b>
        </span>
        <span>
          IC/сут <b>{decimal(speed)}</b>
        </span>
        <span>
          На слот <b>{decimal(ratio(speed, active), 3)}</b>
        </span>
        {kind === 'M' && (
          <span>
            Эфф. <b>{percent(meanEfficiency(lines.flatMap((l) => l.slots)))}</b>
          </span>
        )}
        {kind === 'C' && (
          <span>
            Ремонт <b>{decimal(sum(lines, (l) => (l.repair ? l.speed : 0)))} IC/сут</b>
          </span>
        )}
      </div>
      {!!inputs.length && (
        <div className="eco-tools eco-resources">
          <span>Расход</span>
          {inputs.map(({ key, used, lack }) => (
            <button
              key={key}
              aria-pressed={resource === key}
              onClick={() => setResource(resource === key ? '' : key)}
              title={`Линии с ресурсом «${repo.term(key)}» · выделено ${fmt(used, 5)} · не хватает ${fmt(lack, 5)}`}
            >
              {repo.term(key)} <b>{decimal(used)}</b>
              {lack > 0 && <b className="eco-loss">−{decimal(lack)}</b>}
            </button>
          ))}
        </div>
      )}
      {view === 'slots' ? (
        <SlotTable lines={lines} scope={scope} />
      ) : view === 'lines' ? (
        <LineTable key={kind} lines={lines} kind={kind} scope={scope} />
      ) : (
        <Groups
          key={kind + view}
          by={view}
          kind={kind}
          lines={lines}
          scope={scope}
          drill={(k) => {
            if (view === 'country') setTag(k)
            else setType(k)
            setView('lines')
          }}
        />
      )}
      <p className="eco-note">
        {kind !== 'C' ? 'Предприятия · занято / запрошено. ' : ''}IC/сут взяты из скорости линий. Ед/сут
        рассчитаны по текущей цене. Прогресс в полночь может относиться к прошлому обновлению.
      </p>
    </Section>
  )
}

function direction(tags: string[], r: Contract) {
  return tags.includes(r.seller) ? (tags.includes(r.buyer) ? 'Внутри' : 'Продажа') : 'Покупка'
}
function ResourceSummary() {
  const { repo, data, tags, coalition } = useEconomy()
  const [tag, setTag] = useState('')
  const members = tag ? [tag] : tags
  const lines = data.lines.filter((l) => !tag || tag === l.tag)
  const trades = data.trade.filter((t) => !tag || t.seller === tag || t.buyer === tag)
  const keys = new Set([
    ...lines.flatMap((l) => l.resources.map((r) => r[0])),
    ...trades.map((t) => t.resource),
  ])
  const rows = [...keys].map((key) => {
    const consumption = lines.flatMap((l) =>
      l.resources.filter((r) => r[0] === key).map(([, used, lack]) => ({ kind: l.kind, used, lack })),
    )
    const raw = trades.filter((t) => t.resource === key)
    const incoming = raw.filter((t) => direction(members, t) === 'Покупка')
    const outgoing = raw.filter((t) => direction(members, t) === 'Продажа')
    const internal = raw.filter((t) => direction(members, t) === 'Внутри')
    const used = sum(consumption, (r) => r.used),
      lack = sum(consumption, (r) => r.lack)
    return {
      key,
      name: repo.term(key),
      mil: sum(consumption, (r) => (r.kind === 'M' ? r.used : 0)),
      dock: sum(consumption, (r) => (r.kind === 'N' ? r.used : 0)),
      lack,
      required: used + lack,
      imports: sum(incoming, (t) => t.delivered),
      exports: sum(outgoing, (t) => t.delivered),
      internal: sum(internal, (t) => t.delivered),
      spent: sum(incoming, (t) => t.lent_cic),
      earned: sum(outgoing, (t) => t.lent_cic),
    }
  })
  const columns: Column<(typeof rows)[number]>[] = [
    { label: 'Ресурс', left: true, value: (r) => r.name, up: true },
    amount('Заводы', (r) => r.mil, 2),
    amount('Верфи', (r) => r.dock, 2),
    amount('Нужно', (r) => r.required, 2, 'Выделено + не хватает'),
    {
      label: 'Дефицит',
      value: (r) => r.lack,
      cell: (r) => <span className={r.lack ? 'eco-loss' : 'eco-sub'}>{decimal(r.lack, 3)}</span>,
    },
    amount('Ввоз', (r) => r.imports, 3),
    amount('Вывоз', (r) => r.exports, 3),
  ]
  if (coalition && !tag)
    columns.push(amount('Внутри', (r) => r.internal, 3, 'Поставки между странами альянса'))
  columns.push({
    label: 'Фабрики',
    value: (r) => r.earned - r.spent,
    title: 'Получено за вывоз / отдано за ввоз',
    cell: (r) => (
      <>
        <span className="eco-gain">+{fmt(r.earned)}</span> / <span className="eco-loss">−{fmt(r.spent)}</span>
      </>
    ),
  })
  const count = rows.filter((r) => r.lack > 0).length
  return (
    <Section
      title="Сырьё и поставки"
      icon={Pickaxe}
      open
      aside={
        <>
          Ресурсов · {fmt(rows.length)}
          {count > 0 && <span className="eco-loss"> · дефицит {fmt(count)}</span>}
        </>
      }
    >
      <div className="eco-tools">
        <TagSelect tag={tag} onChange={setTag} />
        <span className="eco-note">Заводы и верфи · выделенное сырьё. Фабрики · получено / отдано.</span>
      </div>
      <Grid
        label="Сырьё для промышленности и торговля"
        items={rows}
        columns={columns}
        initial="Нужно"
        rowKey={(r) => r.key}
        scope={tag}
      />
      <p className="eco-note">
        Ввоз и вывоз по договорам покупателя и продавца.{' '}
        {coalition && !tag && 'Внутренние поставки показаны отдельно. '}Потребность учитывает дефицит на
        линиях.
      </p>
    </Section>
  )
}
function Ledger() {
  const { repo, s, code, coalition } = useEconomy()
  const m = (key: string) => repo.atIndex(code, key, s.i)
  return (
    <>
      <div className="eco-ledger">
        <div>
          <strong>Гражданские фабрики</strong>
          <div>
            <span>Исправно</span>
            <Plot metric="healthy_civ" label="Исправные фабрики">
              {fmt(m('healthy_civ'))}
            </Plot>
          </div>
          {(
            [
              ['trade', 'За ресурсы'],
              ['license', 'За лицензии'],
            ] as const
          ).map(([prefix, name]) => (
            <div key={prefix}>
              <span>{name}</span>
              <span className="eco-gain">
                <Plot metric={prefix + '_in'} label={name + ' · получено'}>
                  +{fmt(m(prefix + '_in'))}
                </Plot>
              </span>
              <span className="eco-loss">
                <Plot metric={prefix + '_out'} label={name + ' · отдано'}>
                  −{fmt(m(prefix + '_out'))}
                </Plot>
              </span>
            </div>
          ))}
          <div>
            <strong>После сделок</strong>
            <Plot metric="civ_after_trade" label="Фабрики после торговли и лицензий">
              {fmt(m('civ_after_trade'))}
            </Plot>
          </div>
        </div>
        <div>
          <strong>Международный рынок</strong>
          <div>
            <span>Приход, CIC/сут</span>
            <span className="eco-gain">
              <Plot metric="market_in_ic" label="Рынок · приход CIC">
                {decimal(m('market_in_ic'), 5)}
              </Plot>
            </span>
          </div>
          <div>
            <span>Расход, CIC/сут</span>
            <span className="eco-loss">
              <Plot metric="market_out_ic" label="Рынок · расход CIC">
                {decimal(m('market_out_ic'), 5)}
              </Plot>
            </span>
          </div>
          <div>
            <span>Баланс, CIC/сут</span>
            <b>
              {m('market_in_ic') != null && m('market_out_ic') != null
                ? signed(m('market_in_ic')! - m('market_out_ic')!, 5)
                : '—'}
            </b>
          </div>
          <div>
            <strong>Резерв, CIC</strong>
            <Plot metric="cic_bank" label="Резерв CIC">
              {decimal(m('cic_bank'), 5)}
            </Plot>
          </div>
        </div>
      </div>
      <p className="eco-note">
        Баланс фабрик после сделок не учитывает потребительские товары, ограничения оккупации и автономию.{' '}
        {coalition && 'Обороты включают внутренние сделки, в балансе они сокращаются. '}Очки гражданской
        промышленности (CIC) на рынке учтены отдельно.
      </p>
    </>
  )
}
function parties<T extends Contract>(repo: Replay, tags: string[]): Column<T>[] {
  return [
    {
      label: 'Сделка',
      value: (r) => direction(tags, r),
      left: true,
      up: true,
      cell: (r) => {
        const d = direction(tags, r)
        return (
          <span className={d === 'Продажа' ? 'eco-gain' : d === 'Покупка' ? 'eco-warn' : 'eco-sub'}>{d}</span>
        )
      },
    },
    {
      label: 'Продавец',
      value: (r) => repo.name(r.seller),
      left: true,
      up: true,
      cell: (r) => <Nation tag={r.seller} short />,
    },
    {
      label: 'Покупатель',
      value: (r) => repo.name(r.buyer),
      left: true,
      up: true,
      cell: (r) => <Nation tag={r.buyer} short />,
    },
  ]
}
function payment<T extends Payment>(): Column<T>[] {
  return [
    {
      label: 'Фабрики',
      value: (r) => r.lent_cic,
      title: 'Передано / требуется',
      cell: (r) => (
        <>
          {fmt(r.lent_cic)}
          <span className="eco-sub"> / {fmt(r.required_cic)}</span>
        </>
      ),
    },
    { label: 'Начало', value: (r) => r.start_hours, cell: (r) => gameDate(r.start_hours) },
  ]
}
function Contracts() {
  const { repo, s, data, tags, code, coalition } = useEconomy()
  const [query, setQuery] = useState(''),
    [side, setSide] = useState(''),
    [tag, setTag] = useState('')
  const [tab, setTab] = useState(
    data.trade.length ? 'trade' : data.licenses.length ? 'licenses' : data.market.length ? 'market' : 'trade',
  )
  const members = tag ? [tag] : tags
  function include(r: Contract, ...fields: (string | number)[]) {
    return (
      (!tag || tag === r.seller || tag === r.buyer) &&
      (!side || side === direction(members, r)) &&
      matchesAll(query, r.buyer, r.seller, repo.name(r.seller), repo.name(r.buyer), ...fields)
    )
  }
  const hasReceiver = data.trade.some((t) => t.receiver && t.receiver !== t.buyer)
  const trades = data.trade.filter((t) =>
    include(t, t.resource, repo.term(t.resource), t.receiver, repo.name(t.receiver), t.contract),
  )
  const licenses = data.licenses.filter((t) => include(t, t.model, data.models[t.model]?.name ?? ''))
  const market = data.market.filter((t) => include(t, t.contract))
  const scope = JSON.stringify([query, tag, side])
  const tradeColumns: Column<Trade>[] = [
    { label: 'Ресурс', left: true, up: true, value: (t) => repo.term(t.resource) },
    ...parties<Trade>(repo, members),
  ]
  if (hasReceiver)
    tradeColumns.push({
      label: 'Получатель',
      left: true,
      value: (r) => r.receiver,
      cell: (r) => <Nation tag={r.receiver} short />,
    })
  tradeColumns.push(
    amount('Доставка', (r) => r.delivered, 5),
    ...payment<Trade>(),
    amount('За 1', (r) => ratio(r.delivered, r.lent_cic), 3, 'Доставлено на одну переданную фабрику'),
    {
      label: 'Эфф.',
      title: 'Эффективность договора',
      value: (r) => r.efficiency,
      cell: (r) => percent(100 * r.efficiency, 3),
    },
    {
      label: 'Конвои',
      title: 'Коэффициент с учётом потерь конвоев',
      value: (r) => r.convoy_efficiency,
      cell: (r) => percent(100 * r.convoy_efficiency, 3),
    },
    { label: '№', value: (r) => r.contract },
  )
  const licenseColumns: Column<License>[] = [
    {
      label: 'Модель',
      left: true,
      up: true,
      value: (r) => r.model,
      cell: (r) => {
        const model = data.models[r.model]
        return (
          <>
            {model?.name || (model?.type ? repo.term(model.type) : '')} #{r.model}
          </>
        )
      },
    },
    ...parties<License>(repo, members),
    ...payment<License>(),
  ]
  const marketColumns: Column<Market>[] = [
    { label: '№', value: (r) => r.contract },
    ...parties<Market>(repo, members),
    amount('CIC/сут', (r) => r.cic, 5),
    amount('Темп', (r) => r.speed, 0, 'Параметр скорости контракта'),
    amount('Дней', (r) => r.days, 0, 'Дней в текущем цикле'),
    amount('Этапов', (r) => r.completed, 0, 'Завершено циклов'),
    amount('Прогресс', (r) => r.progress, 5, 'Прогресс платежа в CIC'),
    amount('Передано', (r) => r.transfer, 5, 'Прогресс передачи снаряжения в CIC'),
    amount('Собрано', (r) => r.collected, 5, 'Накоплено по контракту в CIC'),
  ]
  return (
    <Section
      title="Торговля, лицензии и рынок"
      icon={ArrowLeftRight}
      aside={`После сделок · ${fmt(repo.atIndex(code, 'civ_after_trade', s.i))} фабр.`}
    >
      <Ledger />
      <div className="eco-tools">
        <div className="eco-switch">
          {(
            [
              ['trade', 'Торговля'],
              ['licenses', 'Лицензии'],
              ['market', 'Рынок'],
            ] as const
          ).map(([key, name]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => {
                setTab(key)
                setQuery('')
              }}
            >
              {name} <b>{fmt(data[key].length)}</b>
            </button>
          ))}
        </div>
      </div>
      <div className="eco-tools">
        <SearchBox
          value={query}
          change={setQuery}
          placeholder={tab === 'trade' ? 'Страна, ресурс или номер' : 'Страна или номер'}
        />
        <TagSelect
          tag={tag}
          onChange={(v) => {
            setTag(v)
            setSide('')
          }}
        />
        <select value={side} aria-label="Направление сделки" onChange={(e) => setSide(e.target.value)}>
          <option value="">Все сделки</option>
          <option>Покупка</option>
          <option>Продажа</option>
          {coalition && !tag && <option>Внутри</option>}
        </select>
      </div>
      {tab === 'trade' ? (
        <Grid
          label="Торговые договоры"
          key={tab}
          items={trades}
          columns={tradeColumns}
          initial="Доставка"
          scope={scope}
          rowKey={(r) => `${r.seller}-${r.contract}`}
        />
      ) : tab === 'licenses' ? (
        <Grid
          label="Лицензии"
          key={tab}
          items={licenses}
          columns={licenseColumns}
          initial="Начало"
          scope={scope}
          rowKey={(r) => `${r.seller}-${r.buyer}-${r.model}-${r.start_hours}`}
        />
      ) : (
        <Grid
          label="Контракты рынка"
          key={tab}
          items={market}
          columns={marketColumns}
          initial="CIC/сут"
          scope={scope}
          rowKey={(r) => String(r.contract)}
        />
      )}
      {tab === 'market' ? (
        <p className="eco-note">
          Прогресс платежа, передача снаряжения и накопления указаны в CIC. Темп взят из контракта.
        </p>
      ) : (
        <p className="eco-note">
          Фабрики · передано / требуется.{' '}
          {tab === 'trade'
            ? 'За 1 · объём доставки на переданную фабрику.'
            : 'Если у лицензии нет названия, указан номер модели в сохранении.'}
        </p>
      )}
    </Section>
  )
}

// Some report keys share the localization of the unit that uses the equipment.
// Keep campaign-specific names, clarify ambiguous generic Russian labels.
const productNames = new Map([
  ['Пехота', 'Пехотное снаряжение'],
  ['Моторизированная пехота', 'Автотранспорт'],
  ['Механизированная пехота', 'Механизированное снаряжение'],
  ['Охранение', 'Корабли охранения'],
])
function Reports() {
  const { repo, s, code, start, data, coalition } = useEconomy()
  const [kind, setKind] = useState(''),
    [query, setQuery] = useState('')
  const first = repo.meta.frames[start - 1]
  const valid = first?.run === s.stamp.run && start <= s.stamp.frame
  function figures(tag: string, metric: string) {
    const total = repo.atIndex(tag, metric, s.i),
      prior = valid ? repo.atIndex(tag, metric, start - 1) : null
    return { total, delta: total != null && prior != null ? total - prior : null }
  }
  const recorded = groupBy(data.reports, (r) => `made_${r.kind}_${r.category}`)
  // A faction keeps the output of former members in its time series. Include
  // those categories even when no current member has a counter for them.
  const keys = new Set([
    ...recorded.keys(),
    ...repo.series.fields.filter((k) => k.startsWith('made_') && repo.atIndex(code, k, s.i)),
  ])
  const rows = [...keys]
    .map((metric) => {
      const reports = recorded.get(metric) ?? []
      const [, kind, ...parts] = metric.split('_'),
        category = parts.join('_')
      const type = kind === 'construction' ? 'Постройки' : kind === 'equipment' ? 'Оснащение' : keyText(kind)
      const term = repo.term(category)
      const name = kind === 'equipment' ? (productNames.get(term) ?? term) : term
      return {
        metric,
        category,
        kind,
        type,
        name,
        reports,
        ...figures(code, metric),
        counter: reports.length ? sum(reports, (r) => r.total) : null,
      }
    })
    .filter(
      (r) =>
        (!kind || kind === r.kind) && matchesAll(query, r.category, r.name, r.type, repo.term(r.category)),
    )
  type Row = (typeof rows)[number]
  const columns: Column<Row>[] = [
    { label: 'Категория', left: true, value: (r) => r.name, up: true },
    { label: 'Раздел', left: true, value: (r) => r.type, up: true },
    amount('За период', (r) => r.delta, 2, 'Прирост с выбранной даты'),
    {
      label: 'С начала',
      value: (r) => r.total,
      cell: (r) => (
        <Plot metric={r.metric} label={`Выпуск · ${r.name}`}>
          {decimal(r.total)}
        </Plot>
      ),
      title: 'Выпуск с начала текущей ветки записи',
    },
    amount('Счётчик', (r) => r.counter, 2, 'Сохранённое значение на дату снимка'),
  ]
  if (coalition) columns.push(amount('Стран', (r) => r.reports.length))
  else
    columns.push(
      {
        label: 'Дата отчёта',
        value: (r) => r.reports[0]?.report_hours ?? null,
        cell: (r) => gameDate(r.reports[0]?.report_hours),
      },
      amount('Дней', (r) => r.reports[0]?.days ?? null),
      amount('№', (r) => r.reports[0]?.report_index ?? null, 0, 'Индекс отчёта'),
    )
  function breakdown(row: Row) {
    const reports = row.reports.map((r) => ({ ...r, ...figures(r.tag, row.metric), counter: r.total }))
    const cols: Column<(typeof reports)[number]>[] = [
      country(repo),
      amount('За период', (r) => r.delta, 2),
      amount('С начала', (r) => r.total, 2),
      amount('Счётчик', (r) => r.counter, 2),
      { label: 'Дата отчёта', value: (r) => r.report_hours, cell: (r) => gameDate(r.report_hours) },
      amount('Дней', (r) => r.days),
      amount('№', (r) => r.report_index),
    ]
    return (
      <Grid
        label={`Выпуск по странам · ${row.name}`}
        items={reports}
        columns={cols}
        rowKey={(r) => r.tag}
        initial="С начала"
      />
    )
  }
  const estimates = industries.map(({ name, ic, unit }) => ({
    name,
    unit,
    key: 'est_' + ic,
    amount: figures(code, 'est_' + ic).delta,
  }))
  return (
    <Section
      title="Готовая продукция и постройки"
      icon={PackageCheck}
      aside={`Категорий · ${fmt(keys.size)}`}
    >
      <div className="eco-tools">
        <SearchBox value={query} change={setQuery} placeholder="Категория выпуска" />
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Раздел отчёта">
          <option value="">Все разделы</option>
          <option value="equipment">Оснащение</option>
          <option value="construction">Постройки</option>
        </select>
        {valid && (
          <span className="eco-note">
            {dateLabel(first.date, 'numbers')} → {dateLabel(s.stamp.date, 'numbers')}
          </span>
        )}
      </div>
      {valid && estimates.some((e) => e.amount != null) && (
        <>
          <div className="eco-rollup eco-estimate">
            <strong>Оценка за период, IC</strong>
            {estimates.map((e) => (
              <span key={e.key}>
                {e.unit}{' '}
                <Plot metric={e.key} label={`${e.name} · оценка IC с начала ветки`}>
                  {decimal(e.amount)}
                </Plot>
              </span>
            ))}
          </div>
          <p className="eco-note">
            До следующего снимка выработка считается равной последней сохранённой скорости. Графики показывают
            накопленную оценку с начала ветки.
          </p>
        </>
      )}
      <Grid
        label="Готовая продукция"
        items={rows}
        columns={columns}
        rowKey={(r) => r.metric}
        initial="С начала"
        scope={kind + query}
        detail={coalition ? breakdown : undefined}
      />
      <p className="eco-note">
        Выпуск за период и с начала ветки получен из приростов счётчиков с учётом сбросов.{' '}
        {coalition &&
          'Выпуск альянса учитывает состав на каждом снимке. Счётчики и детализация относятся к нынешним участникам. '}
        Прочерк означает отсутствие данных для сравнения.
      </p>
    </Section>
  )
}
function Buildings() {
  const { repo, data, coalition } = useEconomy()
  const [query, setQuery] = useState(''),
    [tag, setTag] = useState(''),
    [kind, setKind] = useState(''),
    [damage, setDamage] = useState('')
  const buildings = data.buildings.filter((r) => r.level > 0)
  const items = buildings.filter(
    (r) =>
      (!tag || r.tag === tag) &&
      (!kind || r.building === kind) &&
      (!damage || (damage === 'broken' ? r.healthy < r.level : r.healthy === r.level)) &&
      matchesAll(
        query,
        r.tag,
        repo.name(r.tag),
        r.state,
        repo.state(r.state),
        r.building,
        repo.term(r.building),
      ),
  )
  const columns: Column<Building>[] = [
    {
      label: 'Регион',
      left: true,
      up: true,
      value: (r) => repo.state(r.state),
      cell: (r) => <Place text={repo.state(r.state)} province={stateProvince(repo, r.state)} />,
    },
  ]
  if (coalition) columns.push(country(repo, true))
  columns.push(
    { label: 'Предприятие', left: true, up: true, value: (r) => repo.term(r.building) },
    amount('Уровней', (r) => r.level),
    amount('Исправно', (r) => r.healthy),
    {
      label: 'Повреждено',
      value: (r) => r.level - r.healthy,
      cell: (r) => (
        <span className={r.level > r.healthy ? 'eco-loss' : 'eco-sub'}>{fmt(r.level - r.healthy)}</span>
      ),
    },
    {
      label: 'Частичный',
      value: (r) => r.partial,
      cell: (r) => (r.partial ? percent(r.partial, 3) : '—'),
      title: 'Состояние частично повреждённого уровня',
    },
  )
  const levels = sum(buildings, (r) => r.level),
    healthy = sum(buildings, (r) => r.healthy)
  return (
    <Section title="Предприятия на карте" icon={MapPin} aside={`Исправно · ${fmt(healthy)} / ${fmt(levels)}`}>
      <div className="eco-tools">
        <SearchBox value={query} change={setQuery} placeholder="Регион, номер или предприятие" />
        <TagSelect tag={tag} onChange={setTag} />
        <select aria-label="Вид предприятия" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Все предприятия</option>
          {[...new Set(buildings.map((r) => r.building))].map((k) => (
            <option key={k} value={k}>
              {repo.term(k)}
            </option>
          ))}
        </select>
        <select aria-label="Состояние предприятий" value={damage} onChange={(e) => setDamage(e.target.value)}>
          <option value="">Любое состояние</option>
          <option value="broken">С повреждениями</option>
          <option value="healthy">Исправные</option>
        </select>
      </div>
      <div className="eco-rollup">
        <span>
          Регионов <b>{fmt(new Set(items.map((r) => r.state)).size)}</b>
        </span>
        <span>
          Уровней <b>{fmt(sum(items, (r) => r.level))}</b>
        </span>
        <span>
          Исправно <b>{fmt(sum(items, (r) => r.healthy))}</b>
        </span>
        <span>
          Повреждено <b>{fmt(sum(items, (r) => r.level - r.healthy))}</b>
        </span>
      </div>
      <Grid
        label="Предприятия по регионам"
        items={items}
        columns={columns}
        rowKey={(r) => `${r.state}-${r.building}`}
        initial="Повреждено"
        scope={JSON.stringify([query, tag, kind, damage])}
      />
      <p className="eco-note">
        Контроль на дату снимка. Последний столбец показывает остаток прочности частично повреждённого уровня.
      </p>
    </Section>
  )
}

function EconomyContent() {
  const { repo, data, coalition } = useEconomy()
  const all = useMemo(() => data.lines.map((l) => describe(repo, l)), [repo, data.lines])
  return (
    <>
      <Summary />
      {coalition && <Members />}
      <Production all={all} />
      <ResourceSummary />
      <Contracts />
      <Reports />
      <Buildings />
    </>
  )
}
export function Economy(props: ReportProps) {
  return <EconomyLoader key={props.repo.c.id + '/' + props.code} {...props} />
}
function EconomyLoader(props: ReportProps) {
  const { repo, s, code } = props
  const url = api(repo.c, `economy/${s.stamp.frame}?code=${encodeURIComponent(code)}`)
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{ repo: Replay; url: string; data?: EconomyData; error?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    request<EconomyData>(url, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ repo, url, data: { ...empty, ...data } })
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({ repo, url, error: error instanceof Error ? error.message : 'Ошибка загрузки' })
      })
    return () => controller.abort()
  }, [repo, url, attempt])
  // The previous tree stays mounted to preserve drill-downs during a seek.
  // Never expose values belonging to a different frame, even before cleanup.
  const current = result?.repo === repo && result.url === url ? result : undefined
  const coalition = faction(code)
  const tags = useMemo(
    () =>
      coalition
        ? Object.keys(s.data.nations)
            .filter((t) => s.data.nations[t][0] === code)
            .sort((a, b) => collator.compare(repo.name(a, s), repo.name(b, s)))
        : [code],
    [repo, s, code, coalition],
  )
  return (
    <div className="eco">
      {!current && (
        <p className="eco-note" role="status">
          Загрузка экономики…
        </p>
      )}
      {current?.error && (
        <div className="eco-tools" role="alert">
          {current.error}
          <button
            className="eco-link"
            onClick={() => {
              setResult(undefined)
              retry((n) => n + 1)
            }}
          >
            Повторить
          </button>
        </div>
      )}
      {result?.data && (
        <context.Provider value={{ ...props, coalition, tags, data: current?.data ?? empty }}>
          <div hidden={!current?.data}>
            <EconomyContent />
          </div>
        </context.Provider>
      )}
    </div>
  )
}
