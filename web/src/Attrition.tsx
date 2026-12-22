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
        if (!signal.aborted) setError(e.message || 'Не удалось получить данные')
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
          Повторить
        </button>
      </div>
    )
  if (data === undefined)
    return (
      <div className="at-status" role="status">
        Читаем журнал…
      </div>
    )
  if (data === null) return <div className="at-status">Нет данных в этом сейве</div>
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
  [...new Set(tags)].sort((a, b) => repo.name(a).localeCompare(repo.name(b), 'ru'))
const place = (repo: Replay, id: number) =>
  repo.labels.cities[id] ||
  repo.labels.states[repo.prov[id]?.[3]] ||
  repo.labels.regions?.[repo.labels.zone?.[id] ?? -1] ||
  (id ? `Провинция ${id}` : 'Место неизвестно')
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
      title={`Показать на карте · №${id}`}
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
    <select aria-label="Страна" value={value} onChange={(e) => set(e.target.value)}>
      <option value="">Все страны</option>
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
  if (!count) return <div className="at-status">По этим условиям нет записей</div>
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
              aria-label="Предыдущая страница"
              onClick={() => setIndex(page - 1)}
            >
              <ChevronLeft size={16} />
            </button>
          )}
          <span className="at-num">
            {start + 1}–{Math.min(start + size, count)} из {fmt(count)}
          </span>
          {last > 0 && (
            <button
              className="at-btn"
              disabled={page === last}
              aria-label="Следующая страница"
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
  tank: 'Танки',
  tank_aa: 'ЗСУ',
  tank_destroyer: 'ПТ-САУ',
  tank_artillery: 'САУ',
  tank_flame: 'Огнемётные танки',
  tank_amphibious: 'Плавающие танки',
  anti_tank: 'Противотанковые орудия',
  artillery: 'Артиллерия',
  aircraft: 'Самолёты',
  infantry_equipment: 'Пехотное снаряжение',
  support_equipment: 'Доп. оснащение',
  motorized_equipment: 'Автотранспорт',
  mechanized_equipment: 'Бронетранспортёры',
  anti_air_equipment: 'Зенитные орудия',
}
function category(repo: Replay, model: Design) {
  const k = model.category || model.type
  return k ? classes[k.replace(/_\d+$/, '')] || repo.term(k) : 'Без класса'
}
function modelName(repo: Replay, model?: Design) {
  const type = model?.type ? repo.term(model.type) : ''
  const name = model?.name ? repo.labels.equipment[model.name] || model.name : ''
  return { title: name || type || 'Неизвестная модель', subtitle: name && name !== type ? type : '' }
}
const reasons = ['Боевые потери', 'Прочий износ', 'Износ в бою', 'Учения']
const reasonName = (k: number) => reasons[k] || 'Причина неизвестна'
function Seen({ p, frame }: { p: ReportProps; frame: number }) {
  const date = day(p.repo, frame)
  return (
    <button
      className="at-link at-num"
      disabled={!date || frame === p.s.stamp.frame}
      title={`Перейти к сейву №${frame} · ${date}`}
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
  if (!items.length)
    return <div className="at-status">Журнал не содержит изменений потерь техники за период</div>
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
  if (order === 'model') filtered.sort((a, b) => a.title.localeCompare(b.title, 'ru'))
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
          Потери техники
        </h3>
        <span>Расшифровка причин предположительная</span>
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
        <Find hint="Модель, страна, ID" value={query} set={setQuery} />
        <Countries repo={repo} tags={tags} value={tag} set={setTag} />
        <select aria-label="Класс техники" value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">Все классы</option>
          {groups.map(([k, v]) => (
            <option value={k} key={k}>
              {k} · {amount(v)}
            </option>
          ))}
        </select>
        <select aria-label="Сортировка техники" value={order} onChange={(e) => setOrder(e.target.value)}>
          <option value="amount">Больше потерь</option>
          <option value="low">Меньше потерь</option>
          <option value="last">Сначала свежие</option>
          <option value="first">Сначала ранние</option>
          <option value="model">По модели</option>
        </select>
        {(query || group || tag || reason !== null) && (
          <button className="at-btn" aria-label="Сбросить фильтры техники" onClick={reset}>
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
            В выборке <strong>{quantity(sum(filtered, (x) => x.amount))}</strong> ед.
          </>
        }
      >
        {(page) => (
          <div className="at-scroll">
            <table className="at-equipment">
              <thead>
                <tr>
                  <th>Владелец</th>
                  <th>Модель · разработчик</th>
                  <th>Причина</th>
                  <th>Изменения · от и до</th>
                  <th>Потеряно</th>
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
        В одной сумме смешаны разные виды снаряжения. Отрицательные значения отражают поправки к журналу.
        {faction(p.code) && ' Членство в альянсе учтено на момент изменения.'}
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
      <span>По числу потопленных</span>
      {leaders.map(({ ship, count }, i) => (
        <button
          key={i}
          onClick={() => choose(ship)}
          title={`${countryText(p.repo, ship.killer_tag)} · ${vessel(p.repo, ship.killer_definition)} · записи по имени`}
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
  if (!all.length) return <div className="at-status">В морской истории нет записей</div>
  const modes = [
    { id: 'ships', name: 'Корабли', check: (s: Ship | null) => !!s },
    { id: 'subs', name: 'Из них подлодки', check: (s: Ship | null) => s?.definition === 'submarine' },
    {
      id: 'attacker',
      name: 'От атак подлодок',
      check: (s: Ship | null) => s?.killer_definition === 'submarine',
    },
    { id: 'convoys', name: 'Конвои', check: (s: Ship | null) => !s },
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
          <span>Итоги</span>
          <b className="at-red">Потеряно</b>
          <b className="at-mint">Потоплено</b>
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
        <Find value={query} set={setQuery} hint={isConvoy ? 'Месяц, страна' : 'Корабль, класс, район'} />
        <select value={side} aria-label="Чьи потери" onChange={(e) => setSide(e.target.value)}>
          <option value="">Обе стороны</option>
          <option value="own">Свои потери</option>
          <option value="hit">Потоплено нами</option>
        </select>
        <Countries repo={repo} tags={tags} value={tag} set={setTag} />
        <select
          value={order}
          aria-label="Сортировка морской истории"
          onChange={(e) => setOrder(e.target.value)}
        >
          <option value="latest">Сначала свежие</option>
          <option value="earliest">Сначала ранние</option>
          {isConvoy && <option value="count">Больше потерь</option>}
        </select>
      </div>
      {killer ? (
        <div className="at-leaders">
          <button onClick={() => setKiller(null)} aria-label="Убрать фильтр по кораблю">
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
            {isConvoy ? 'Конвоев' : 'Кораблей'} в выборке{' '}
            <strong className="at-num">{fmt(sum(filtered, (x) => x.count))}</strong>
          </>
        }
      >
        {(page) => (
          <div className="at-scroll">
            <table className={isConvoy ? 'at-convoy' : 'at-ships'}>
              <thead>
                <tr>
                  <th>{isConvoy ? 'Месяц' : 'Дата · район'}</th>
                  <th>{isConvoy ? 'Владелец' : 'Потерянный корабль'}</th>
                  <th>Кто потопил</th>
                  <th>{isConvoy ? 'Конвои' : 'Морской бой'}</th>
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
      <p className="at-note">
        Подлодки включены в число кораблей. Для конвоев указаны месяц и страны без класса атакующего.
      </p>
    </>
  )
}

const resources: Record<string, string> = {
  trains: 'Поезда',
  railways: 'Железные дороги',
  trucks_attrition: 'Грузовики · износ',
  trucks_killed: 'Грузовики · уничтожено',
}
function Logistics({ p, rows }: { p: ReportProps; rows: Supply[] }) {
  const [tag, setTag] = useState('')
  if (!rows.length) return <div className="at-status">В журнале снабжения нет потерь</div>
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
  const label = (age: number) => (age ? `−${age} дн.` : 'Последний')
  return (
    <section>
      <div className="at-heading">
        <h3>
          <TrainFront />
          Снабжение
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
        Суточный журнал за {slots} дней. Справа последний день, масштаб у каждого графика свой. Возможны
        совпадения с потерями техники.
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
        <summary>По дням · от последней записи</summary>
        {undated && <p className="at-note">Часть записей без даты вошла только в общую сумму.</p>}
        <div className="at-scroll">
          <table>
            <thead>
              <tr>
                <th>День</th>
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
          <span>Последняя потеря поезда</span>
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
      title: 'Личный состав',
      value: diff('observed_casualties'),
      metric: 'observed_casualties',
      note: 'По парам противников',
    },
    {
      icon: PackageMinus,
      title: 'Снаряжение',
      value: sum(data.equipment, (x) => x.amount),
      metric: 'observed_equipment',
      note: 'Все модели, ед.',
    },
    {
      icon: Plane,
      title: 'Самолёты',
      value: diff('loss_plane'),
      metric: 'loss_plane',
      note: 'По журналу авиации',
    },
  ]
  const from = repo.meta.frames[first]
  return (
    <section>
      <div className="at-heading">
        <h3>За период</h3>
        {from && (
          <span className="at-num">
            {dateLabel(from.date, 'numbers')} — {dateLabel(s.stamp.date, 'numbers')} ·{' '}
            {fmt((s.stamp.hours - from.hours) / 24, 2)} дн.
          </span>
        )}
      </div>
      <div className="at-cards">
        {cards.map(({ icon: Icon, title, value, metric, note }) => (
          <button
            key={metric}
            disabled={repo.fields[metric] == null}
            title={`Открыть график · ${title}`}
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
            <small>{value == null ? 'Нет данных за период' : note}</small>
          </button>
        ))}
      </div>
      <p className="at-note">
        Прирост после начального сейва. Между снимками часть записей могла исчезнуть.
        {data.start !== p.start && ' Начало ограничено текущей веткой партии.'}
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
                  Морская история
                </h3>
                <span>Сейв от {dateLabel(s.stamp.date, 'short')}</span>
              </div>
              <p className="at-note">
                Флот и снабжение показаны по журналам текущего сейва за весь доступный срок. Начало периода на
                них не влияет.
                {faction(code) &&
                  (repo.plan
                    ? ' Для кораблей взят состав лагеря на дату потопления, для конвоев — на конец указанного месяца или текущую дату, если месяц ещё идёт.'
                    : ' Учтён нынешний состав альянса.')}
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

function SideMark({ p, side, win }: { p: ReportProps; side: Side; win: boolean }) {
  const title = side.tags.map((t) => p.repo.name(t)).join(', ')
  const tag = participants(p, side)[0] || side.tags[0]
  const others = side.tags.length - 1
  return (
    <span className="at-mark" title={title || undefined}>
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
        {attacking ? 'Наступление' : 'Оборона'}
        {win && (
          <span className="at-victory">
            <Check />
            Победа
          </span>
        )}
      </div>
      <div className="at-participants">
        {side.tags.length
          ? side.tags.map((t) => <Country key={t} p={p} tag={t} full />)
          : 'Страны неизвестны'}
      </div>
      <div className="at-facts">
        <span>
          Потери, чел.<b className="at-num">{fmt(side.lost)}</b>
        </span>
        <span title="Коэффициент авиации в потерях личного состава из отчёта боя">
          Коэф. авиации<b className="at-num">{fmt(side.air, 5)}</b>
        </span>
        <span>
          Командир<b className="at-num">{side.leader ? `#${side.leader}` : '—'}</b>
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
        <b>{attacking ? 'Атака' : 'Оборона'}</b>
        <span>Потери</span>
        <span>Возврат</span>
      </div>
      {!rows.length ? (
        <p className="at-note">Нет записей</p>
      ) : (
        <>
          <div className="at-armrow at-armtotal">
            <span>{query ? 'В выборке' : 'Всего, ед.'}</span>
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
                    <summary title="Показать модули">{name}</summary>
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
              {expanded ? 'Оставить первые пять' : `Все модели · ${fmt(rows.length)}`}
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
  if (!data.equipment.length) return <p className="at-note">В отчёте нет записей о технике</p>
  return (
    <>
      <div className="at-heading">
        <h4>Потери и восстановление</h4>
        {data.equipment.length > 6 && <Find hint="Модель, модуль, ID" value={query} set={setQuery} />}
      </div>
      <div className="at-pair">
        <EquipmentSide p={p} data={data} attacking query={query} />
        <EquipmentSide p={p} data={data} attacking={false} query={query} />
      </div>
      <p className="at-note">
        Возврат — восстановленная техника по отчёту стороны. Захват трофеев отдельно не указан. Итоги боя
        могут входить в журнал потерь страны.
      </p>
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
          Бой №{b.battle} · провинция №{b.province}
          {region && region !== location ? ` · ${region}` : ''}
          {land ? ` · ${land}` : ''}
          {!!b.snow && ' · Снег'}
        </span>
        <MapLink p={p} id={b.province}>
          На карте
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
        <span>Время</span>
        <span>Место</span>
        <span>Атака · потери</span>
        <span>Оборона · потери</span>
        <span>Победа</span>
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
              <SideMark p={p} side={b.attack} win={!defended} />
              <SideMark p={p} side={b.defense} win={defended} />
              <span className={'at-result ' + (won == null ? '' : won ? 'at-mint' : 'at-red')}>
                {defended ? <Shield size={14} /> : <Swords size={14} />}
                {defended ? 'Оборона' : 'Атака'}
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
            {relative ? 'Победы' : 'Победы атаки'} <b className="at-num">{fmt(left)}</b>
          </span>
          <span>
            <b className="at-num">{fmt(right)}</b> {relative ? 'Поражения' : 'Победы обороны'}
          </span>
        </div>
        <Meter a={left} b={right} />
        <small>
          {fmt((100 * left) / rows.length, 1)}% {relative ? 'побед в выборке' : 'успешных атак'}
        </small>
      </div>
      <div>
        <div>
          <span>
            {relative ? 'Наша сторона' : 'Потери атаки'} <b className="at-num">{fmt(a)}</b>
          </span>
          <span>
            <b className="at-num">{fmt(b)}</b> {relative ? 'Противник' : 'Потери обороны'}
          </span>
        </div>
        <Meter a={a} b={b} />
        <small>
          Общие потери · {fmt(a + b)} чел.{!complete && ' · данные неполные'}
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
        <Crosshair size={16} />В этом сейве нет отчётов о боях{' '}
        {p.province ? 'в провинции' : 'выбранной стороны'}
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
          Боевые отчёты
        </h3>
        <span>В сейве · {fmt(rows.length)}</span>
      </div>
      <p className="at-note">
        Учтены все отчёты текущего сейва без ограничения по периоду. Потери охватывают всю сторону, включая
        союзников.
      </p>
      <div className="at-toolbar">
        <Find hint="Место, страна, № боя" value={query} set={setQuery} />
        {p.code && (
          <select aria-label="Роль в бою" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">Обе роли</option>
            <option value="attack">Мы атакуем</option>
            <option value="defense">Мы обороняемся</option>
          </select>
        )}
        <select aria-label="Исход боя" value={result} onChange={(e) => setResult(e.target.value)}>
          <option value="">Все исходы</option>
          {p.code && (
            <>
              <option value="win">Наши победы</option>
              <option value="loss">Наши поражения</option>
            </>
          )}
          <option value="attacked">Победа атаки</option>
          <option value="defended">Победа обороны</option>
        </select>
        <select aria-label="Сортировка боёв" value={order} onChange={(e) => setOrder(e.target.value)}>
          <option value="latest">Сначала свежие</option>
          <option value="earliest">Сначала ранние</option>
          <option value="heavy">Суммарные потери</option>
          <option value="attack">Потери атаки</option>
          <option value="defense">Потери обороны</option>
        </select>
        {rows.some((x) => x.b.snow) && (
          <button
            className="at-btn"
            title="Только бои в снегу"
            aria-label="Только бои в снегу"
            aria-pressed={snow}
            onClick={() => setSnow(!snow)}
          >
            <Snowflake size={16} />
          </button>
        )}
        {(query || role || result || snow) && (
          <button className="at-btn" aria-label="Сбросить фильтры боёв" onClick={reset}>
            <X size={15} />
          </button>
        )}
      </div>
      {!!filtered.length && <BattleTotals p={p} rows={filtered} />}
      <Pages
        key={JSON.stringify([query, role, result, snow, order])}
        rows={filtered}
        size={10}
        summary="Бои в выборке"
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
