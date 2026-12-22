import { msg, locale } from './i18n'
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  Fragment,
  type ReactNode,
} from 'react'
import {
  Anchor,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Boxes,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Crosshair,
  Crown,
  Factory,
  Flag,
  FlaskConical,
  Fuel,
  Landmark,
  MapPin,
  PackageOpen,
  Plane,
  Radio,
  Search,
  Shield,
  Target,
  TrainFront,
  Truck,
  Users,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react'
import { addHours, api, clamp, dateLabel, faction, fmt, norm, request, signed, type Replay } from './data'
import type { ReportProps } from './report'
import './bureau.css'

type Value = number | null
type Key = string | null
type Rules = {
  defines?: Record<string, { value: number }>
  equipment?: Record<
    string,
    {
      year?: Value
      modular?: boolean
      cost?: Value
      cost_kind?: string
      stats?: Record<string, number>
      resources?: Record<string, number>
    }
  >
}
type Nation = {
  major: Value
  capitulated: Value
  capitulated_hours: Value
  exile_host: Key
  autonomy: Key
  ruling_party: Key
  ideology: Key
  political_power: Value
  stability: Value
  war_support: Value
  elections_allowed: Value
  last_election_hours: Value
  election_frequency: Value
  command_power: Value
  army_experience: Value
  navy_experience: Value
  air_experience: Value
  manpower: Value
  manpower_states: Value
  manpower_current: Value
  exile_manpower: Value
  max_exile_manpower: Value
  fuel: Value
  max_fuel: Value
  fuel_gain_24h: Value
  fuel_consumed_24h: Value
  economy_law: Key
  trade_law: Key
  conscription_law: Key
  focus_tree: Key
  current_focus: Key
  focus_progress: Value
  focus_cost: Value
  focus_paused: Value
  continuous_focus: Value
  completed_focus_count: Value
  research_slots: Value
  technology_count: Value
}
type Party = {
  party: string
  popularity: Value
  name: Key
  long_name: Key
  ideology: Key
  leader_token: Key
  leader_name: Key
}
type Research = {
  slot: number
  technology: Key
  research_points: Value
  research_cost: Value
  points_factor: Value
  bonus: Value
  ahead_reduction: Value
  design_team: Key
}
type Resource = {
  resource: string
  produced: Value
  imported: Value
  exported: Value
  to_export: Value
  base_export: Value
  subject_transfer: Value
  available: Value
  projects: Value
  production: Value
  balance: Value
  energy_amount: Value
  energy_need: Value
}
type National = {
  available: boolean
  nation?: Nation | null
  research?: Research[]
  technologies?: { technology: string; level: Value; hours: Value }[]
  completed_focuses?: { seq: number; focus: string }[]
  ideas?: { seq: number; idea: string; category: Key; days: Value }[]
  parties?: Party[]
  advisors?: { seq: number; slot: Key; token: Key; name: Key }[]
  special_projects?: {
    project: string
    building: Key
    province: Value
    project_progress: Value
    iterations: Value
  }[]
  national_resources?: Resource[]
  dynamic_modifiers?: { seq: number; modifier: string; target: Key; enabled: Value }[]
}

// The snapshot and its static rule set are scoped to one loaded campaign.
const Context = createContext<(ReportProps & { rules?: Rules }) | null>(null)
const useReport = () => useContext(Context)!
function useData<T>(path: string) {
  const [ask, setAsk] = useState(0)
  const [state, setState] = useState<{ path: string; ask: number; data?: T; error?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    request<T>(path, signal)
      .then((data) => {
        if (!signal.aborted) setState({ path, ask, data })
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setState({
            path,
            ask,
            error: String(error instanceof Error ? error.message : error) || msg.readError,
          })
      })
    return () => controller.abort()
  }, [path, ask])
  const current = state?.path === path && state.ask === ask ? state : undefined
  return { data: current?.data, error: current?.error, retry: () => setAsk((i) => i + 1) }
}
function Report<T extends { available: boolean }>({
  props,
  endpoint,
  children,
}: {
  props: ReportProps
  endpoint: 'national' | 'inventory'
  children: (data: T) => ReactNode
}) {
  const { repo, s, code } = props
  const { data, error, retry } = useData<T>(
    api(repo.c, `${endpoint}/${s.stamp.frame}?code=${encodeURIComponent(code)}`),
  )
  const { data: rules } = useData<Rules>(api(repo.c, 'rules'))
  return (
    <Context.Provider value={{ ...props, rules }}>
      <div className="bureau">
        {error ? (
          <div className="bu-notice" role="alert">
            {error}{' '}
            <button className="bu-link" onClick={retry}>
              {msg.retry}
            </button>
          </div>
        ) : !data ? (
          <div className="bu-notice" role="status">
            {msg.loadingDetails}
          </div>
        ) : !data.available ? (
          <div className="bu-notice">{msg.detailsAreUnavailableInThisCampaign}</div>
        ) : (
          children(data)
        )}
      </div>
    </Context.Provider>
  )
}

// Game clock starts at year −5000 and has no leap days.
function gameDate(hours: Value) {
  if (!hours || hours <= 0) return '—'
  const year = Math.floor(hours / 8760) - 5000
  return year > 0 ? dateLabel(addHours(`${year}-01-01 00:00`, hours % 8760), 'numbers') : '—'
}
const ratio = (value: Value, total: Value) =>
  value != null && total != null && total > 0 ? value / total : null
const percent = (value: Value) => (value == null ? '—' : `${fmt(value * 100, 1)}%`)
const tone = (v: Value) => (v == null || v === 0 ? '' : v > 0 ? 'bu-good' : 'bu-bad')
const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
const words = (query: string) => norm(query.trim()).split(/\s+/).filter(Boolean)
const contains = (haystack: string, keys: string[]) => keys.every((k) => haystack.includes(k))
function groupRows<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const id = key(row),
      list = groups.get(id)
    if (list) list.push(row)
    else groups.set(id, [row])
  }
  return groups
}
function loc(repo: Replay, key?: Key) {
  return key ? repo.term(key) : '—'
}
function Term({ id }: { id?: Key }) {
  const { repo } = useReport()
  return <span title={id || undefined}>{loc(repo, id)}</span>
}
function Meter({ value }: { value: Value }) {
  return value == null ? null : (
    <span className="bu-meter" aria-hidden>
      <span style={{ width: `${clamp(value * 100, 0, 100)}%` }} />
    </span>
  )
}
function Head({ icon: Icon, children, extra }: { icon: LucideIcon; children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="bu-head">
      <h3>
        <Icon size={16} aria-hidden />
        {children}
      </h3>
      {extra}
    </div>
  )
}
function Find({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint: string }) {
  return (
    <label className="bu-find">
      <Search size={15} aria-hidden />
      <input
        type="search"
        placeholder={hint}
        aria-label={hint}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
function Chart({ metric, label, children }: { metric: string; label: string; children?: ReactNode }) {
  const { repo, s, code, plot } = useReport()
  if (repo.fields[metric] == null || repo.atIndex(code, metric, s.i) == null) return children ?? null
  const title = msg.chartFor(label)
  return (
    <button className="bu-chart" title={title} aria-label={title} onClick={() => plot(metric)}>
      {children}
      <ChartNoAxesCombined size={13} aria-hidden />
    </button>
  )
}
function Measure({
  label,
  metric,
  value,
  unit = '',
  places = 1,
}: {
  label: string
  metric?: string
  value: Value
  unit?: string
  places?: number
}) {
  const count = (
    <b title={fmt(value, 5)}>
      {fmt(value, places)}
      {value != null && unit}
    </b>
  )
  return (
    <div className="bu-measure">
      <span>{label}</span>
      {metric && value != null ? (
        <Chart metric={metric} label={label}>
          {count}
        </Chart>
      ) : (
        count
      )}
    </div>
  )
}
function Country({ tag, short = false }: { tag: string; short?: boolean }) {
  const { repo, s, code, select } = useReport()
  const src = repo.flag(tag, s),
    title = repo.name(tag, s)
  const text = (
    <>
      {src && <img src={src} alt="" />}
      {short ? tag : title}
    </>
  )
  return tag === code || (!s.data.nations[tag] && !s.data.coalitions[tag]) ? (
    <span className="bu-country" title={title}>
      {text}
    </span>
  ) : (
    <button className="bu-country bu-link" title={msg.openDossierFor(title)} onClick={() => select(tag)}>
      {text}
    </button>
  )
}
function Place({ id }: { id: number }) {
  const { repo, go } = useReport()
  return (
    <button className="bu-link" title={msg.centreOnMap(id)} onClick={() => go(id)}>
      <MapPin size={13} aria-hidden />
      {repo.city(id)}
    </button>
  )
}

export function Bureau(props: ReportProps) {
  if (!props.code || faction(props.code))
    return (
      <div className="bureau">
        <p className="bu-notice">{msg.selectACountry}</p>
      </div>
    )
  return (
    <Report<National> props={props} endpoint="national">
      {(data) =>
        data.nation ? (
          <CountrySections data={data} n={data.nation} />
        ) : (
          <p className="bu-notice">{msg.noDataForThisCountryOn}</p>
        )
      }
    </Report>
  )
}

function CountrySections({ n, data }: { n: Nation; data: National }) {
  const prefix = useId()
  const effects = (data.ideas?.length ?? 0) + (data.dynamic_modifiers?.length ?? 0)
  const sections: [string, ReactNode][] = [
    [msg.reserves, <Reserves n={n} />],
    [msg.focusAndResearch, <Development n={n} data={data} />],
    [msg.resources, data.national_resources?.length ? <Resources items={data.national_resources} /> : null],
    [msg.bureauGovernment, <Government n={n} data={data} />],
    [msg.spiritsAndEffects, effects ? <Effects data={data} /> : null],
    [msg.archive, <Archive n={n} data={data} />],
  ]
  return (
    <>
      <nav className="bu-jumps" aria-label={msg.countrySections}>
        {sections.map(
          ([label, body], i) =>
            body && (
              <button
                key={label}
                onClick={() => {
                  const section = document.getElementById(prefix + i)
                  section?.focus({ preventScroll: true })
                  section?.scrollIntoView({ block: 'start' })
                }}
              >
                {label}
              </button>
            ),
        )}
      </nav>
      <Leadership n={n} parties={data.parties ?? []} />
      {sections.map(
        ([label, body], i) =>
          body && (
            <div key={label} className="bu-section" id={prefix + i} tabIndex={-1}>
              {body}
            </div>
          ),
      )}
    </>
  )
}

function Leadership({ n, parties }: { n: Nation; parties: Party[] }) {
  const { s, code } = useReport()
  const leader = parties.find((p) => p.party === n.ruling_party)
  const [side, war] = s.data.nations[code] ?? []
  const capital = [...s.capitals].find(([, tag]) => tag === code)?.[0]
  return (
    <section className="bu-card bu-lead">
      <div className="bu-row">
        <h3>
          <Landmark size={18} aria-hidden />
          <Term id={leader?.leader_name || leader?.leader_token || n.ruling_party} />
        </h3>
        {n.ruling_party && (
          <span>
            <Term id={n.ruling_party} />
            {n.ideology && n.ideology !== n.ruling_party && (
              <>
                {' '}
                · <Term id={n.ideology} />
              </>
            )}
          </span>
        )}
        {n.major === 1 && (
          <span className="bu-tag bu-gold">
            <Crown size={12} aria-hidden />
            {msg.majorPower}
          </span>
        )}
        {war != null && (
          <span className={`bu-tag ${war ? 'bu-bad' : 'bu-good'}`}>{war ? msg.war : msg.peace}</span>
        )}
        {n.capitulated === 1 && (
          <span className="bu-tag bu-bad">
            {msg.surrender}
            {gameDate(n.capitulated_hours)}
          </span>
        )}
        {n.autonomy && (
          <span className="bu-tag">
            <Term id={n.autonomy} />
          </span>
        )}
        {n.exile_host && (
          <span>
            {msg.inExile}
            <Country tag={n.exile_host} />
          </span>
        )}
        {capital && <Place id={capital} />}
        {side && faction(side) && <Country tag={side} />}
      </div>
      <div className="bu-powers">
        <Measure metric="political_power" label={msg.politicalPower} value={n.political_power} />
        <Measure metric="command_power" label={msg.commandPower} value={n.command_power} />
        <Measure
          metric="stability"
          label={msg.baseStability}
          value={n.stability == null ? null : n.stability * 100}
          unit="%"
        />
        <Measure
          metric="war_support"
          label={msg.baseWarSupport}
          value={n.war_support == null ? null : n.war_support * 100}
          unit="%"
        />
      </div>
      <div className="bu-laws">
        <div>
          <small>{msg.bureauEconomy}</small>
          <Term id={n.economy_law} />
        </div>
        <div>
          <small>{msg.trade}</small>
          <Term id={n.trade_law} />
        </div>
        <div>
          <small>{msg.conscription}</small>
          <Term id={n.conscription_law} />
        </div>
      </div>
      <div className="bu-xp">
        <div>
          <Shield size={14} aria-hidden />
          <Measure metric="army_experience" label={msg.armyExperience} value={n.army_experience} />
        </div>
        <div>
          <Anchor size={14} aria-hidden />
          <Measure metric="navy_experience" label={msg.navyExperience} value={n.navy_experience} />
        </div>
        <div>
          <Plane size={14} aria-hidden />
          <Measure metric="air_experience" label={msg.airExperience} value={n.air_experience} />
        </div>
      </div>
    </section>
  )
}

function Reserves({ n }: { n: Nation }) {
  const fuelRatio = ratio(n.fuel, n.max_fuel)
  const net =
    n.fuel_gain_24h != null && n.fuel_consumed_24h != null ? n.fuel_gain_24h - n.fuel_consumed_24h : null
  return (
    <div className="bu-pair">
      <section className="bu-card">
        <Head
          icon={Users}
          extra={
            <Chart metric="manpower" label={msg.availableManpower}>
              <b className="bu-large">{fmt(n.manpower)}</b>
            </Chart>
          }
        >
          {msg.availableManpower}
        </Head>
        <div className="bu-small-grid">
          <Measure label={msg.inStates} value={n.manpower_states} />
          <Measure label={msg.nationalReserve} value={n.manpower_current} />
          <Measure label={msg.bureauInExile} metric="exile_manpower" value={n.exile_manpower} />
          <Measure label={msg.exileCap} value={n.max_exile_manpower} />
        </div>
        <p className="bu-note">{msg.manpowerHint}</p>
      </section>
      <section className="bu-card bu-fuel">
        <Head
          icon={Fuel}
          extra={
            <Chart metric="fuel" label={msg.fuel}>
              <b className="bu-large" title={fmt(n.fuel, 5)}>
                {fmt(n.fuel, 1)}
              </b>
            </Chart>
          }
        >
          {msg.fuel}
        </Head>
        <Meter value={fuelRatio} />
        <div className="bu-cap">
          <span>
            {msg.filled}
            <b>{percent(fuelRatio)}</b>
          </span>
          <span>
            {msg.capacity}{' '}
            <Chart metric="max_fuel" label={msg.fuelStorageCapacity}>
              <b>{fmt(n.max_fuel, 1)}</b>
            </Chart>
          </span>
        </div>
        <div className="bu-small-grid bu-flow">
          <Measure label={msg.income} metric="fuel_gain_24h" value={n.fuel_gain_24h} />
          <Measure label={msg.consumption} metric="fuel_consumed_24h" value={n.fuel_consumed_24h} />
          <div className="bu-measure">
            <span>{msg.balance}</span>
            <b className={tone(net)} title={fmt(net, 5)}>
              {net == null ? '—' : signed(net, 1)}
            </b>
          </div>
        </div>
        <p className="bu-note">{msg.fuelLogHint}</p>
      </section>
    </div>
  )
}

function Development({ n, data }: { n: Nation; data: National }) {
  const { rules } = useReport()
  const research = data.research ?? []
  const cost = (key: string) => rules?.defines?.[`NDefines.${key}`]?.value
  const days = cost('NFocus.FOCUS_POINT_DAYS')
  const base = cost('NTechnology.BASE_TECH_COST')
  const prototype = cost('NProject.PROTOTYPE_PHASE_MAX_PROGRESS') ?? null
  const duration =
    n.current_focus && !n.continuous_focus && n.focus_cost != null && days && days > 0
      ? n.focus_cost * days
      : null
  const focusRatio = ratio(n.focus_progress, duration)
  return (
    <section className="bu-card">
      <div className="bu-focus">
        <div>
          <Head
            icon={Flag}
            extra={
              <span className="bu-note" title={n.focus_tree || undefined}>
                {n.continuous_focus
                  ? msg.continuous
                  : n.focus_paused
                    ? msg.paused
                    : n.current_focus
                      ? msg.inProgress
                      : msg.free}
              </span>
            }
          >
            {msg.nationalFocus}
          </Head>
          <strong>{n.current_focus ? <Term id={n.current_focus} /> : msg.noFocusSelected}</strong>
          <div className="bu-row bu-note">
            {n.current_focus && !!n.continuous_focus && !!n.focus_paused && <span>{msg.paused}</span>}
            {n.focus_tree && <Term id={n.focus_tree} />}
            {n.current_focus && n.focus_cost != null && !n.continuous_focus && (
              <span>
                {msg.cost}
                {fmt(n.focus_cost, 3)}
                {msg.pts}
                {!!days && msg.durationDays(fmt(days, 2))}
              </span>
            )}
          </div>
        </div>
        <div className="bu-focus-days">
          <div className="bu-cap">
            <span>
              {n.current_focus && !n.continuous_focus ? msg.progress : msg.saved}{' '}
              <b>
                {fmt(n.focus_progress, 2)}
                {duration != null && ` / ${fmt(duration, 2)}`}
                {msg.d}
              </b>
            </span>
            {focusRatio != null && <b className="bu-good">{percent(focusRatio)}</b>}
          </div>
          <Meter value={focusRatio} />
        </div>
      </div>
      <Head
        icon={FlaskConical}
        extra={
          <Chart metric="research_slots" label={msg.researchSlots}>
            {msg.inUse}{' '}
            <b>
              {research.filter((r) => r.technology).length} / {fmt(n.research_slots)}
            </b>
          </Chart>
        }
      >
        {msg.research}
      </Head>
      <div className="bu-studies">
        {research.map((r) => {
          const total =
            r.technology && r.research_cost != null && base && base > 0 ? r.research_cost * base : null
          const progress = ratio(r.research_points, total)
          return (
            <div className="bu-study" key={r.slot}>
              <b className="bu-index">{r.slot}</b>
              <div>
                <strong>{r.technology ? <Term id={r.technology} /> : msg.freeSlot}</strong>
                {r.design_team && (
                  <small>
                    <Term id={r.design_team} />
                  </small>
                )}
              </div>
              <div className="bu-study-info">
                {r.points_factor != null && (
                  <span title={msg.researchPointMultiplier}>×{fmt(r.points_factor, 4)}</span>
                )}
                {!!r.bonus && (
                  <span className="bu-good">
                    {msg.bonus}
                    {signed(r.bonus * 100, 2)}%
                  </span>
                )}
                {!!r.ahead_reduction && (
                  <span title={msg.aheadOfTimePenaltyReduction}>
                    {msg.aheadBy}
                    {fmt(r.ahead_reduction, 2)}
                    {msg.yr}
                  </span>
                )}
                {r.research_cost != null && total == null && (
                  <span>
                    {msg.cost}
                    {fmt(r.research_cost, 3)}
                  </span>
                )}
              </div>
              <div
                className="bu-study-points"
                title={total != null ? msg.baseCostFormula(fmt(r.research_cost, 5), fmt(base, 3)) : undefined}
              >
                <div className="bu-cap">
                  <b>
                    {fmt(r.research_points, 2)}
                    {total != null && ` / ${fmt(total, 2)}`}
                    {msg.pts}
                  </b>
                  {progress != null && <b>{percent(progress)}</b>}
                </div>
                <Meter value={progress} />
              </div>
            </div>
          )
        })}
      </div>
      <p className="bu-note">{base ? msg.researchCostHint(fmt(base, 3)) : msg.researchPointsHint}</p>
      {!!data.special_projects?.length && (
        <div className="bu-projects">
          <Head icon={Wrench}>{msg.specialProjects}</Head>
          {data.special_projects.map((p) => (
            <div key={p.project} className="bu-project">
              <div>
                <strong>
                  <Term id={p.project} />
                </strong>
                <small>
                  <Term id={p.building} />
                  {!!p.province && (
                    <>
                      {' '}
                      · <Place id={p.province} />
                    </>
                  )}
                </small>
              </div>
              <span>
                {msg.iterations}
                <b>{fmt(p.iterations)}</b>
              </span>
              <div>
                {msg.prototype}{' '}
                <b>
                  {fmt(p.project_progress)}
                  {prototype != null && ` / ${fmt(prototype)}`}
                </b>
                <Meter value={ratio(p.project_progress, prototype)} />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function Resources({ items }: { items: Resource[] }) {
  const { repo } = useReport()
  const [full, setFull] = useState(false)
  const energy = items.filter((r) => r.energy_amount || r.energy_need)
  const columns: [Exclude<keyof Resource, 'resource'>, string][] = [
    ['available', msg.available],
    ['production', msg.production],
    ['projects', msg.projects],
    ['balance', msg.balance],
    ['produced', msg.extraction],
    ['imported', msg.imports],
    ['exported', msg.exports],
    ['to_export', msg.forExport],
  ]
  if (full) columns.push(['base_export', msg.exportBase], ['subject_transfer', msg.subjects])
  return (
    <section className="bu-card">
      <Head
        icon={Factory}
        extra={
          <label className="bu-check">
            <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
            {msg.allFlows}
          </label>
        }
      >
        {msg.resources}
      </Head>
      <div className="bu-scroll">
        <table className="bu-table bu-resources">
          <thead>
            <tr>
              <th>{msg.resource}</th>
              {columns.map(([key, label]) => (
                <th key={key}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.resource}>
                <th scope="row">
                  <Term id={r.resource} />
                </th>
                {columns.map(([key, label]) => {
                  const v = r[key],
                    balance = key === 'balance' || key === 'subject_transfer'
                  const count = (
                    <b title={fmt(v, 5)} className={balance ? tone(v) : undefined}>
                      {v != null && balance ? signed(v, 2) : fmt(v, 2)}
                    </b>
                  )
                  return (
                    <td key={key}>
                      {v != null && (key === 'produced' || key === 'available' || key === 'balance') ? (
                        <Chart metric={`${key}_${r.resource}`} label={`${repo.term(r.resource)} · ${label}`}>
                          {count}
                        </Chart>
                      ) : (
                        count
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {energy.map((r) => (
        <div className="bu-row bu-energy" key={r.resource}>
          <strong>
            {msg.energy}
            <Term id={r.resource} />
          </strong>
          <span>
            {msg.received}
            <b>{fmt(r.energy_amount, 3)}</b>
          </span>
          <span>
            {msg.shortage}
            <b className={r.energy_need ? 'bu-bad' : ''}>{fmt(r.energy_need, 3)}</b>
          </span>
        </div>
      ))}
      <p className="bu-note">
        {msg.balanceEqualsPostTradeAvailabilityMinus}
        {energy.length > 0 && msg.productionAlreadyIncludesResourcesUsedFor}
      </p>
    </section>
  )
}

const partyColors: Record<string, string> = {
  fascism: 'var(--amber)',
  democratic: 'var(--blue)',
  communism: 'var(--red)',
  neutrality: 'var(--muted)',
}
function Government({ n, data }: { n: Nation; data: National }) {
  const parties = [...(data.parties ?? [])].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
  const advisors = groupRows(data.advisors ?? [], (a) => a.slot || '')
  return (
    <div className="bu-pair">
      <section className="bu-card">
        <Head
          icon={Landmark}
          extra={
            <span className="bu-note">
              {n.elections_allowed === 1
                ? msg.electionsAllowed
                : n.elections_allowed === 0
                  ? msg.noElections
                  : msg.electionStatusUnknown}
            </span>
          }
        >
          {msg.parties}
        </Head>
        {parties.length > 0 && (
          <div className="bu-partisan" aria-hidden>
            {parties.map((p) => (
              <span
                key={p.party}
                style={{
                  width: `${clamp(p.popularity ?? 0, 0, 100)}%`,
                  background: partyColors[p.party] || 'var(--mint)',
                }}
              />
            ))}
          </div>
        )}
        {parties.map((p) => (
          <div className="bu-party" key={p.party}>
            <div>
              <strong style={{ color: partyColors[p.party] }}>
                <Term id={p.party} />
              </strong>
              {p.party === n.ruling_party && <Crown size={13} aria-label={msg.rulingParty} />}
              {p.ideology && (
                <small>
                  <Term id={p.ideology} />
                </small>
              )}
            </div>
            <div>
              <Term id={p.leader_name || p.leader_token} />
              {(p.name || p.long_name) && (
                <small>
                  <Term id={p.long_name || p.name} />
                </small>
              )}
            </div>
            <b>{p.popularity == null ? '—' : `${fmt(p.popularity, 2)}%`}</b>
          </div>
        ))}
        {n.elections_allowed === 1 && (
          <p className="bu-note">
            {msg.lastElection}
            {gameDate(n.last_election_hours)}
            {!!n.election_frequency && msg.everyMonths(fmt(n.election_frequency))}
          </p>
        )}
      </section>
      <section className="bu-card">
        <Head icon={Users} extra={<b>{fmt(data.advisors?.length ?? 0)}</b>}>
          {msg.cabinetAndCommand}
        </Head>
        {[...advisors].map(([slot, list]) => (
          <div key={slot} className="bu-advisor">
            <small>
              <Term id={slot} />
            </small>
            <div>
              {list.map((a, i) => (
                <Fragment key={a.seq}>
                  {i > 0 && <span> · </span>}
                  <Term id={a.name || a.token} />
                </Fragment>
              ))}
            </div>
          </div>
        ))}
        {!data.advisors?.length && <p className="bu-note">{msg.noAdvisorsAppointed}</p>}
      </section>
    </div>
  )
}

const ideaCategories: Record<string, string> = {
  country: msg.nationalSpirit,
  hidden_ideas: msg.hiddenEffect,
  economy: msg.bureauEconomy,
  trade_laws: msg.trade,
  mobilization_laws: msg.conscription,
}
function Effects({ data }: { data: National }) {
  const { repo } = useReport()
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState(msg.all)
  const all = [
    ...(data.ideas ?? []).map((i) => ({
      key: `i${i.seq}`,
      id: i.idea,
      days: i.days,
      tag: null,
      enabled: null,
      category: (i.category && ideaCategories[i.category]) || loc(repo, i.category),
      kind:
        i.category === 'country'
          ? msg.spirits
          : i.category === 'hidden_ideas'
            ? msg.hidden
            : i.category?.includes('spirit')
              ? msg.militarySpirits
              : msg.bureauOther,
    })),
    ...(data.dynamic_modifiers ?? []).map((m) => ({
      key: `m${m.seq}`,
      id: m.modifier,
      days: null,
      tag: m.target,
      enabled: m.enabled,
      category: msg.dynamicEffect,
      kind: msg.modifiers,
    })),
  ]
  const keys = words(query)
  const found = all.filter((i) =>
    contains(
      norm([i.id, repo.term(i.id), i.kind, i.category, i.tag, i.tag && repo.name(i.tag)].join(' ')),
      keys,
    ),
  )
  const groups = [
    msg.all,
    msg.spirits,
    msg.militarySpirits,
    msg.modifiers,
    msg.hidden,
    msg.bureauOther,
    msg.temporary,
  ]
  const matches = (key: string, item: (typeof all)[number]) =>
    key === msg.all || key === item.kind || (key === msg.temporary && item.days != null)
  const shown = found.filter((x) => matches(filter, x))
  return (
    <section className="bu-card">
      <Head icon={Radio} extra={<Find value={query} onChange={setQuery} hint={msg.effectNameOrCode} />}>
        {msg.nationalSpiritsAndEffects}
      </Head>
      <div className="bu-options">
        {groups
          .filter((k) => k === filter || all.some((i) => matches(k, i)))
          .map((k) => (
            <button key={k} aria-pressed={k === filter} onClick={() => setFilter(k)}>
              {k} <b>{found.filter((x) => matches(k, x)).length}</b>
            </button>
          ))}
      </div>
      <div className="bu-records">
        {shown.map((x) => (
          <div key={x.key} className="bu-effect">
            <div>
              <small>
                {x.category}
                {x.tag && (
                  <>
                    {' '}
                    · <Country tag={x.tag} />
                  </>
                )}
              </small>
              <Term id={x.id} />
            </div>
            {x.days != null && (
              <b className="bu-gold" title={msg.daysLeft}>
                {fmt(x.days)}
                {msg.d}
              </b>
            )}
            {x.enabled != null && (
              <small className={x.enabled ? 'bu-good' : ''}>{x.enabled ? msg.active : msg.disabled}</small>
            )}
          </div>
        ))}
      </div>
      {!shown.length && <p className="bu-note">{msg.noMatchingEffects}</p>}
    </section>
  )
}

function Archive({ n, data }: { n: Nation; data: National }) {
  const { repo } = useReport()
  const [query, setQuery] = useState(''),
    [tech, setTech] = useState(true),
    [alpha, setAlpha] = useState(false),
    [expanded, setExpanded] = useState(false)
  const keys = words(query)
  const rows = (
    tech
      ? (data.technologies ?? []).map((t) => ({
          id: t.technology,
          no: t.hours ?? 0,
          hint: gameDate(t.hours),
          level: t.level,
        }))
      : (data.completed_focuses ?? []).map((f) => ({
          id: f.focus,
          no: f.seq,
          hint: `№ ${f.seq}`,
          level: null,
        }))
  )
    .map((r) => ({ ...r, title: repo.term(r.id) }))
    .filter((r) => contains(norm(`${r.id} ${r.title} ${r.hint}`), keys))
    .sort((a, b) => (alpha ? 0 : b.no - a.no) || collator.compare(a.title, b.title))
  const cutoff = 18
  return (
    <section className="bu-card">
      <Head
        icon={Boxes}
        extra={
          <Find
            value={query}
            onChange={(v) => {
              setQuery(v)
              setExpanded(false)
            }}
            hint={msg.nameDateOrCode}
          />
        }
      >
        {msg.achievementsArchive}
      </Head>
      <div className="bu-row bu-archive-options">
        <div className="bu-options">
          <button
            aria-pressed={tech}
            onClick={() => {
              setTech(true)
              setExpanded(false)
            }}
          >
            {msg.technologies}
            <b>{fmt(n.technology_count)}</b>
          </button>
          <button
            aria-pressed={!tech}
            onClick={() => {
              setTech(false)
              setExpanded(false)
            }}
          >
            {msg.focuses}
            <b>{fmt(n.completed_focus_count)}</b>
          </button>
        </div>
        <Chart
          metric={tech ? 'technology_count' : 'completed_focus_count'}
          label={tech ? msg.bureauTechnologies : msg.completedFocuses}
        >
          {msg.overTime}
        </Chart>
        <label className="bu-check">
          <input type="checkbox" checked={alpha} onChange={(e) => setAlpha(e.target.checked)} />
          {msg.alphabetical}
        </label>
      </div>
      <p className="bu-note">{tech ? msg.theSavedDateMayDifferFrom : msg.numbersFollowTheOrderInThe}</p>
      <div className="bu-records bu-archive">
        {rows.slice(0, expanded ? rows.length : cutoff).map((r) => (
          <div key={`${r.no}-${r.id}`} title={r.id}>
            <span>
              {!tech && /^#\d+$/.test(r.id) ? msg.focus(r.id) : r.title}
              {r.level != null && r.level !== 1 && msg.levelValue(fmt(r.level))}
            </span>
            <b>{r.hint}</b>
          </div>
        ))}
      </div>
      {!rows.length && <p className="bu-note">{msg.noMatchingEntries}</p>}
      {rows.length > cutoff && (
        <button className="bu-more" onClick={() => setExpanded(!expanded)}>
          {expanded ? msg.collapse : msg.showMore(fmt(rows.length - cutoff))}
        </button>
      )}
    </section>
  )
}

type Design = {
  revision: number
  parent: Value
  name: Key
  type: Key
  creator: Key
  category: Key
  modules: [string, string][]
}
type Store = { tag: string; model: number; amount: number; market: number }
type Inventory = { available: boolean; stock?: Store[]; models?: Record<number, Design> }

const groups: Record<string, [string, LucideIcon]> = {
  infantry: [msg.infantryEquipment, Shield],
  support: [msg.supportEquipment, PackageOpen],
  tank: [msg.tanks, Crosshair],
  artillery: [msg.artillery, Target],
  plane: [msg.airForce, Plane],
  motorized: [msg.motorized, Truck],
  mechanized: [msg.mechanized, Truck],
  anti_air: [msg.aa, Radio],
  anti_tank: [msg.at, CircleDot],
  tank_destroyer: [msg.tankDestroyers, Crosshair],
  tank_aa: [msg.bureauSpAntiAir, Radio],
  tank_flame: [msg.flameTanks, Fuel],
  train: [msg.trains, TrainFront],
  armored_car: [msg.armouredCars, Truck],
  convoy: [msg.convoys, Anchor],
  other: [msg.other, Boxes],
}
// Mirror replay.timeline._group and replay.forces.is_artillery for the store_* series.
function groupOf(category: string, type: string) {
  if (category === 'tank') return 'tank'
  if (
    !['anti_tank', 'anti_air', 'tank_destroyer', 'tank_aa'].includes(category) &&
    !/anti_tank|anti_air/.test(type) &&
    (category === 'artillery' ||
      category === 'tank_artillery' ||
      /^(artillery|rocket_artillery|motorized_rocket)_equipment/.test(type))
  )
    return 'artillery'
  if (category === 'aircraft') return 'plane'
  const basic = type.match(/^(infantry|support|motorized|mechanized|anti_air)_equipment/)
  if (basic) return basic[1]
  if (['anti_tank', 'tank_destroyer', 'tank_aa', 'tank_flame'].includes(category)) return category
  if (type.startsWith('train_equipment')) return 'train'
  if (type.includes('armored_car_equipment')) return 'armored_car'
  if (type.startsWith('convoy_')) return 'convoy'
  return 'other'
}
const slotLabels: Record<string, string> = {
  main_armament_slot: msg.mainArmament,
  engine_type_slot: msg.engine,
  turret_type_slot: msg.turret,
  suspension_type_slot: msg.suspension,
  armor_type_slot: msg.armour,
  fixed_main_weapon_slot: msg.primaryWeapon,
}
function slotName(repo: Replay, key: string) {
  if (repo.labels.terms?.[key]) return repo.term(key)
  if (slotLabels[key]) return slotLabels[key]
  if (key.startsWith('special_type_slot_')) return msg.specialModule(key.split('_').at(-1)!)
  if (key.startsWith('fixed_auxiliary_weapon_slot_')) return msg.secondaryWeapon(key.split('_').at(-1)!)
  return repo.term(key)
}
const scale = 100000
function stockLines(repo: Replay, data: Inventory) {
  return (data.stock ?? []).map((row) => {
    const design = data.models?.[row.model]
    const type = design?.type || '',
      creator = design?.creator || '',
      category = design?.category || ''
    const group = groupOf(category, type),
      modules = design?.modules ?? []
    const kind = type ? repo.term(type) : msg.unknownType
    const name = design?.name
      ? repo.labels.terms?.[design.name] || repo.labels.equipment[design.name] || design.name
      : kind
    const search = norm(
      [
        row.model,
        `#${row.model}`,
        type,
        kind,
        category,
        groups[group][0],
        design?.name,
        name,
        creator,
        repo.name(creator),
        row.tag,
        repo.name(row.tag),
        ...modules.flatMap(([slot, key]) => [key, slot, slotName(repo, slot), repo.term(key)]),
      ].join(' '),
    )
    // The API has already divided by 100000. Sum fixed-point integers so that the last digit stays exact.
    const amount = Math.round(row.amount * scale),
      market = Math.round(row.market * scale)
    const whole = Math.max(0, Math.trunc(amount / scale))
    return {
      model: row.model,
      tag: row.tag,
      group,
      type,
      kind,
      name,
      creator,
      design,
      modules,
      search,
      amount,
      market,
      whole,
    }
  })
}
type Line = ReturnType<typeof stockLines>[number]
function total(lines: Line[]) {
  let amount = 0,
    market = 0,
    whole = 0,
    positive = 0
  const models = new Set<number>(),
    owners = new Set<string>(),
    makers = new Set<string>()
  for (const row of lines) {
    amount += row.amount
    market += row.market
    whole += row.whole
    positive += Math.max(0, row.amount)
    models.add(row.model)
    owners.add(row.tag)
    if (row.creator) makers.add(row.creator)
  }
  return { amount, market, whole, positive, models: models.size, owners: owners.size, makers: makers.size }
}
const sections = { model: msg.models, type: msg.types, tag: msg.owners, creator: msg.designers }
type Section = keyof typeof sections
type Sort = 'name' | 'models' | 'owners' | 'amount' | 'market'
const conditions: Record<string, [string, (line: Line) => boolean]> = {
  all: [msg.allBalances, () => true],
  stock: [msg.inStock, (l) => l.amount > 0],
  market: [msg.onMarket, (l) => l.market !== 0],
  foreign: [msg.foreignDesigns, (l) => !!l.creator && l.creator !== l.tag],
  modules: [msg.withModules, (l) => l.modules.length > 0],
  partial: [msg.fractionalBalances, (l) => l.amount % scale !== 0],
  negative: [msg.negativeBalances, (l) => l.amount < 0],
}
const missing = '__unknown__'
const defaultFilter = { query: '', group: '', tag: '', type: '', creator: '', condition: 'all' }
const defaultSort = { key: 'amount' as Sort, desc: true }
const pageSize = 40
function groupStock(repo: Replay, lines: Line[], section: Section) {
  return [...groupRows(lines, (l) => String(l[section]))].map(([id, items]) => {
    const first = items[0]
    const name =
      section === 'model' ? first.name : section === 'type' ? first.kind : id ? repo.name(id) : msg.unknown
    return { id, name, items, first, ...total(items) }
  })
}
function amountText(raw: number) {
  return fmt(raw / scale, 5)
}
function Quantity({ raw, whole }: { raw: number; whole?: number }) {
  return (
    <b className={raw < 0 ? 'bu-bad' : raw === 0 ? 'bu-zero' : ''} title={msg.asSaved(amountText(raw))}>
      {whole == null ? amountText(raw) : fmt(whole)}
    </b>
  )
}

export function Stock(props: ReportProps) {
  return (
    <Report<Inventory> props={props} endpoint="inventory">
      {(data) =>
        data.stock?.length ? (
          <Warehouse data={data} />
        ) : (
          <div className="bu-notice">{msg.noStockpileEntriesInThisSave}</div>
        )
      }
    </Report>
  )
}
function Warehouse({ data }: { data: Inventory }) {
  const { repo, code } = useReport()
  const lines = useMemo(() => stockLines(repo, data), [repo, data])
  const [filter, setFilter] = useState(defaultFilter),
    [sort, setSort] = useState(defaultSort)
  const [section, setSection] = useState<Section>('model'),
    [exact, setExact] = useState(false)
  const [limit, setLimit] = useState(pageSize),
    [open, setOpen] = useState<string>()
  const change = (next: Partial<typeof defaultFilter>, view = section) => {
    setFilter({ ...filter, ...next })
    setSection(view)
    setLimit(pageSize)
    setOpen(undefined)
  }
  const options = useMemo(() => {
    const summary = total(lines)
    const tiles = [...groupRows(lines, (l) => l.group)]
      .map(([key, items]) => ({ key, ...total(items) }))
      .sort((a, b) => b.positive - a.positive || b.market - a.market)
    const countries = (key: 'creator' | 'tag') =>
      [...new Set(lines.map((row) => row[key]))].sort((a, b) => collator.compare(repo.name(a), repo.name(b)))
    const types = [...new Map(lines.map((l) => [l.type, l.kind])).entries()].sort((a, b) =>
      collator.compare(a[1], b[1]),
    )
    return { summary, tiles, types, owners: countries('tag'), creators: countries('creator') }
  }, [repo, lines])
  const { summary, tiles, types, owners, creators } = options
  const selected = useMemo(() => {
    const keys = words(filter.query)
    return lines.filter(
      (l) =>
        (!filter.group || l.group === filter.group) &&
        (!filter.tag || filter.tag === l.tag) &&
        (!filter.creator || filter.creator === (l.creator || missing)) &&
        (!filter.type || filter.type === (l.type || missing)) &&
        conditions[filter.condition][1](l) &&
        contains(l.search, keys),
    )
  }, [filter, lines])
  const counts = total(selected)
  const showExact = exact || filter.condition === 'negative'
  const rows = useMemo(() => {
    const rows = groupStock(repo, selected, section)
    const key = sort.key === 'amount' && !showExact ? 'whole' : sort.key
    return rows.sort((a, b) => {
      const diff = key === 'name' ? collator.compare(a.name, b.name) : a[key] - b[key]
      return (sort.desc ? -diff : diff) || b.amount - a.amount || collator.compare(a.id, b.id)
    })
  }, [repo, selected, section, sort, showExact])
  const order = (key: Sort) => {
    setSort({ key, desc: key === sort.key ? !sort.desc : key !== 'name' })
    setLimit(pageSize)
  }
  const heading = (key: Sort, label: string) => {
    const active = sort.key === key,
      Icon = active ? (sort.desc ? ArrowDown : ArrowUp) : ArrowUpDown
    return (
      <th aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
        <button onClick={() => order(key)}>
          {label}
          <Icon size={12} aria-hidden />
        </button>
      </th>
    )
  }
  const grouped = section !== 'model',
    coalition = faction(code)
  const filtered = Object.keys(defaultFilter).some(
    (k) => filter[k as keyof typeof filter] !== defaultFilter[k as keyof typeof filter],
  )
  return (
    <>
      <section className="bu-card bu-warehouse">
        <Head
          icon={Boxes}
          extra={
            <span className="bu-note">
              {msg.bureauModels}
              {fmt(summary.models)}
              {msg.designerCountries}
              {fmt(summary.makers)}
            </span>
          }
        >
          {msg.stockByCategory}
        </Head>
        <div className="bu-totals">
          <Measure label={msg.wholeUnitsInStock} value={summary.whole} places={0} />
          <Measure label={msg.positiveBalances} value={summary.positive / scale} places={5} />
          <Measure label={msg.onMarket} value={summary.market / scale} places={5} />
          <Measure
            label={coalition ? msg.countriesWithStock : msg.equipmentTypes}
            value={coalition ? summary.owners : types.length}
          />
        </div>
        <div className="bu-tiles">
          {tiles.map(({ key, positive, models, market }) => {
            const [label, Icon] = groups[key]
            return (
              <div key={key} className={filter.group === key ? 'bu-selected' : ''}>
                <button
                  aria-pressed={filter.group === key}
                  onClick={() => change({ group: filter.group === key ? '' : key })}
                  title={msg.stockBreakdown(label, fmt(models), amountText(positive), amountText(market))}
                >
                  <Icon size={14} aria-hidden />
                  <span>{label}</span>
                  <b>{positive > 0 && positive < scale ? amountText(positive) : fmt(positive / scale, 2)}</b>
                </button>
                <Chart metric={`store_${key}`} label={label} />
              </div>
            )
          })}
        </div>
        <p className="bu-note">{msg.stockHint}</p>
      </section>
      <section className="bu-card bu-stock-list">
        <div className="bu-head">
          <div className="bu-options">
            {(Object.keys(sections) as Section[])
              .filter((k) => coalition || k !== 'tag')
              .map((k) => (
                <button
                  key={k}
                  aria-pressed={section === k}
                  onClick={() => {
                    change({}, k)
                    setSort(defaultSort)
                  }}
                >
                  {sections[k]}
                </button>
              ))}
          </div>
          <Find value={filter.query} onChange={(query) => change({ query })} hint={msg.modelTagModuleOrId} />
        </div>
        <div className="bu-filters">
          <select
            aria-label={msg.balanceType}
            value={filter.condition}
            onChange={(e) => change({ condition: e.target.value })}
          >
            {Object.entries(conditions).map(([key, [text]]) => (
              <option key={key} value={key}>
                {text}
              </option>
            ))}
          </select>
          <select
            aria-label={msg.equipmentType}
            value={filter.type}
            onChange={(e) => change({ type: e.target.value })}
          >
            <option value="">{msg.allTypes}</option>
            {types.map(([id, text]) => (
              <option key={id} value={id || missing}>
                {text}
              </option>
            ))}
          </select>
          {coalition && (
            <select
              aria-label={msg.ownerCountry}
              value={filter.tag}
              onChange={(e) => change({ tag: e.target.value })}
            >
              <option value="">{msg.allOwners}</option>
              {owners.map((t) => (
                <option key={t} value={t}>
                  {repo.name(t)} · {t}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label={msg.designerCountry}
            value={filter.creator}
            onChange={(e) => change({ creator: e.target.value })}
          >
            <option value="">{msg.allDesigners}</option>
            {creators.map((t) => (
              <option key={t} value={t || missing}>
                {t ? `${repo.name(t)} · ${t}` : msg.unknownDesigner}
              </option>
            ))}
          </select>
        </div>
        <div className="bu-row bu-filter-meta">
          {filter.group && (
            <button className="bu-tag bu-link" onClick={() => change({ group: '' })}>
              {groups[filter.group][0]}
              <X size={13} aria-label={msg.clearFilter} />
            </button>
          )}
          <span>
            {msg.rows}
            <b>{fmt(rows.length)}</b>
          </span>
          {filtered && (
            <button className="bu-link" onClick={() => change(defaultFilter)}>
              {msg.resetFilters}
            </button>
          )}
          <label className="bu-check">
            <input
              type="checkbox"
              checked={showExact}
              disabled={filter.condition === 'negative'}
              onChange={(e) => setExact(e.target.checked)}
            />
            {msg.exactSaveValues}
          </label>
        </div>
        {showExact && <p className="bu-note">{msg.stockTotalHint}</p>}
        {rows.length ? (
          <div className="bu-scroll">
            <table className="bu-table bu-stock">
              <thead>
                <tr>
                  {heading('name', sections[section])}
                  {grouped ? heading('models', msg.bureauModelsLabel) : <th>{msg.designer}</th>}
                  {coalition && section !== 'tag' && heading('owners', msg.owners)}
                  {heading('amount', msg.bureauInStock)}
                  {heading('market', msg.market)}
                </tr>
              </thead>
              <tbody>
                <tr className="bu-subtotal">
                  <th scope="row">{filtered ? msg.filtered : msg.bureauTotal}</th>
                  <td>{grouped ? fmt(counts.models) : '—'}</td>
                  {coalition && section !== 'tag' && <td>{fmt(counts.owners)}</td>}
                  <td>
                    <Quantity raw={counts.amount} whole={showExact ? undefined : counts.whole} />
                  </td>
                  <td>
                    <Quantity raw={counts.market} />
                  </td>
                </tr>
                {rows.slice(0, limit).map((row) => {
                  const { first, id, name } = row,
                    expanded = !grouped && open === id
                  const toggle = () => {
                    if (section === 'model') setOpen(expanded ? undefined : id)
                    else {
                      change({ [section]: id || missing }, 'model')
                      setSort(defaultSort)
                    }
                  }
                  const Icon = expanded ? ChevronDown : ChevronRight
                  const country = section === 'creator' || section === 'tag'
                  return (
                    <Fragment key={id}>
                      <tr className={expanded ? 'bu-open' : ''}>
                        <th scope="row">
                          <div className="bu-object">
                            {country && !!id && <Country tag={id} short />}
                            <button
                              className="bu-object-name"
                              onClick={toggle}
                              aria-expanded={grouped ? undefined : expanded}
                              title={
                                grouped ? msg.showModels : `${first.design?.name || first.type} · #${id}`
                              }
                            >
                              <Icon size={14} aria-hidden />
                              <span>
                                {name}
                                {!grouped && (
                                  <small>
                                    {name !== first.kind && `${first.kind} · `}#{id}
                                    {!!first.modules.length && msg.moduleCount(first.modules.length)}
                                  </small>
                                )}
                                {section === 'type' && <small>{groups[first.group][0]}</small>}
                                <small className="bu-mobile">
                                  {grouped
                                    ? msg.modelCount(fmt(row.models))
                                    : first.creator && msg.designedBy(first.creator)}
                                  {coalition &&
                                    section !== 'tag' &&
                                    ` · ${row.owners === 1 ? first.tag : msg.countryCount(row.owners)}`}
                                </small>
                              </span>
                            </button>
                          </div>
                        </th>
                        <td>
                          {grouped ? (
                            fmt(row.models)
                          ) : first.creator ? (
                            <Country tag={first.creator} short />
                          ) : (
                            '—'
                          )}
                        </td>
                        {coalition && section !== 'tag' && (
                          <td>{row.owners === 1 ? <Country tag={first.tag} short /> : fmt(row.owners)}</td>
                        )}
                        <td>
                          <Quantity raw={row.amount} whole={showExact ? undefined : row.whole} />
                        </td>
                        <td>
                          <Quantity raw={row.market} />
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="bu-details">
                          <td colSpan={coalition ? 5 : 4}>
                            <ModelInfo items={row.items} data={data} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="bu-notice">{msg.noMatchesTryAnotherSearchOr}</p>
        )}
        {limit < rows.length && (
          <button className="bu-more" onClick={() => setLimit(limit + pageSize)}>
            {msg.bureauShowMore}
            {fmt(Math.min(pageSize, rows.length - limit))}
            {msg.left}
            {fmt(rows.length - limit)}
          </button>
        )}
      </section>
    </>
  )
}

const stats: Record<string, string> = {
  reliability: msg.reliability,
  hardness: msg.hardness,
  maximum_speed: msg.speed,
  armor_value: msg.armour,
  ap_attack: msg.piercing,
  soft_attack: msg.softAttack,
  hard_attack: msg.hardAttack,
  defense: msg.bureauDefence,
  breakthrough: msg.breakthrough,
  anti_air_attack: msg.airAttack,
  fuel_consumption: msg.fuelUsage,
  manpower: msg.manpower,
  max_strength: msg.strength,
  air_range: msg.airRange,
  air_defence: msg.airDefence,
  air_attack: msg.bureauAirAttack,
  air_agility: msg.agility,
  air_superiority: msg.airSuperiority,
  air_ground_attack: msg.groundAttack,
  air_bombing: msg.bombing,
  naval_strike_attack: msg.navalAttack,
  naval_range: msg.navalRange,
  naval_speed: msg.navalSpeed,
  torpedo_attack: msg.torpedoAttack,
  lg_attack: msg.lightGuns,
  hg_attack: msg.heavyGuns,
  max_military_factories: msg.factoryLimit,
}
function ModelInfo({ items, data }: { items: Line[]; data: Inventory }) {
  const { repo, rules } = useReport()
  const { design, type, modules, creator } = items[0]
  const base = rules?.equipment?.[type]
  const parent = design?.parent && data.models?.[design.parent]
  return (
    <div className="bu-model">
      <div className="bu-row">
        {creator && <Country tag={creator} />}
        {type && <span className="bu-id">{type}</span>}
        {design?.revision != null && (
          <span>
            {msg.revision}
            <b>#{design.revision}</b>
          </span>
        )}
        {!!design?.parent && (
          <span>
            {msg.base}
            <b>#{design.parent}</b> {parent && <Term id={parent.name || parent.type} />}
          </span>
        )}
      </div>
      <div className="bu-breakdown">
        <small>{msg.owner}</small>
        <small>{msg.wholeUnits}</small>
        <small>{msg.bureauAsSaved}</small>
        <small>{msg.market}</small>
        {items.map((item) => (
          <Fragment key={item.tag}>
            <Country tag={item.tag} />
            <b>{fmt(item.whole)}</b>
            <Quantity raw={item.amount} />
            <Quantity raw={item.market} />
          </Fragment>
        ))}
      </div>
      {!!modules.length && (
        <div className="bu-modules">
          {modules.map(([slot, key], i) => (
            <div key={`${slot}${i}`}>
              <small title={slot}>{slotName(repo, slot)}</small>
              <Term id={key} />
            </div>
          ))}
        </div>
      )}
      {base && (
        <details className="bu-spec">
          <summary>
            {base.modular || modules.length ? msg.baseStatsWithoutModules : msg.baseStats}
            {base.year ? msg.year(base.year) : ''}
          </summary>
          <div className="bu-row">
            {base.cost != null && (
              <span>
                {base.cost_kind === 'frame' ? msg.baseCost : msg.bureauCost}{' '}
                <b>
                  {fmt(base.cost, 4)}
                  {msg.ic}
                </b>
              </span>
            )}
            {Object.entries(base.resources ?? {}).map(([k, v]) => (
              <span key={k}>
                <Term id={k} /> <b>{fmt(v, 3)}</b>
              </span>
            ))}
            {Object.entries(base.stats ?? {}).map(([k, v]) => (
              <span key={k} title={k}>
                {stats[k] || repo.term(k)}{' '}
                <b>{k === 'reliability' || k === 'hardness' ? percent(v) : fmt(v, 4)}</b>
              </span>
            ))}
          </div>
          <p className="bu-note">{msg.equipmentStatsHint}</p>
        </details>
      )}
    </div>
  )
}
