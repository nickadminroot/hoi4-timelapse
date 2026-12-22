import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlignStartVertical,
  ArrowLeft,
  ArrowUpRight,
  ChartLine,
  ChevronDown,
  ChevronRight,
  Columns2,
  Download,
  Eye,
  EyeOff,
  Globe2,
  Info,
  ListFilter,
  MapPin,
  Maximize2,
  Plus,
  Swords,
  X,
} from 'lucide-react'
import { dateLabel, faction, fmt, matches, signed, type Replay } from './data'
import { actors, usePlayer, type Player, type Subject } from './player'
import { Actor, ActorList, Button, Field, short, usePopup } from './common'
import { current, label, metric, metrics, origin, places, series, unit, type Mode, type Row } from './metrics'
import { Graph, type GraphProps } from './Graph'
import { Dashboard, MapMode } from './Dashboard'
import { ChartResize, chartSize } from './ChartResize'
import { ChartScaleControl } from './ChartScaleControl'
import { chartWindow } from './chartWindow'
import { paletteKey, seriesColors } from './style'
import { costGroups } from './losses'
import './analysis.css'

const modes: Record<Mode, [string, string]> = {
  raw: ['Значение', 'Значение в сейве'],
  delta: ['Разница с A', 'Из каждого значения вычитается значение в точке A'],
  index: ['A = 100%', 'Значение относительно точки A в процентах'],
  gain: ['За шаг', 'Разница с предыдущим сейвом'],
  day: ['За сутки', 'Разница с предыдущим сейвом в пересчёте на 24 игровых часа'],
  share: [
    'Доля',
    'Процент от суммы выбранных рядов, включая скрытые. Состав страны и альянса может пересекаться.',
  ],
}
const groups = [
  'Армия',
  'Боевые характеристики',
  'Урон за 7 суток',
  'Авиация',
  'Флот',
  'Потери',
  ...costGroups,
  'Промышленность',
  'Выработка',
  'Произведено',
  'Построено',
  'На складах',
  'Торговля',
  'Территория',
  'Топливо',
  'Добыча',
  'Сырьё в наличии',
  'Баланс сырья',
  'Государство',
  'Прочее',
]
const order = [
  'soldiers',
  'divisions',
  'tanks',
  'field_artillery',
  'planes',
  'ships',
  'observed_casualties',
  'military',
  'dockyards',
  'civilian',
  'civ_after_trade',
  'mil_ic',
  'naval_ic',
  'civ_ic',
  'total_ic',
  'est_mil_ic',
  'est_naval_ic',
  'est_civ_ic',
  'est_total_ic',
]
const allFields = (r: Replay, scope: Subject) => {
  const fields = metrics(r, scope)
  return [...order.filter((k) => fields.includes(k)), ...fields.filter((k) => !order.includes(k))]
}
const Catalogue = memo(function Catalogue({
  fields,
  value,
  select,
  extra,
  add,
}: {
  fields: string[]
  value: string
  select: (k: string) => void
  extra: string[]
  add: (k: string) => void
}) {
  const [q, set] = useState(''),
    [expanded, toggle] = useState<string[]>([metric(value).group]),
    list = useRef<HTMLDivElement>(null)
  const hits = fields.filter((k) => matches(`${metric(k).group} ${label(k)} ${k} ${unit(k)}`, q))
  useEffect(() => {
    if (!q) list.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }, [fields])
  return (
    <div className="metrics">
      <Field q={q} set={set} hint={`Показатели · ${fields.length}`} />
      <div className="metric-list" ref={list}>
        {groups.map((g) => {
          const keys = hits.filter((k) => metric(k).group === g)
          if (!keys.length) return null
          const open = !!q || expanded.includes(g)
          return (
            <div key={g}>
              <button
                aria-expanded={open}
                className="metric-head"
                onClick={() => toggle(open ? expanded.filter((a) => a !== g) : [...expanded, g])}
              >
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                {g}
                <small>{keys.length}</small>
              </button>
              {open &&
                keys.map((k) => (
                  <div
                    key={k}
                    className="metric-row row"
                    aria-current={k === value}
                    data-extra={extra.includes(k)}
                  >
                    <button className="metric-key" title={label(k) + ' · ' + k} onClick={() => select(k)}>
                      {label(k)}
                    </button>
                    {k !== value && (
                      <Button
                        icon={extra.includes(k) ? X : Plus}
                        tip={`${extra.includes(k) ? 'Убрать' : 'Наложить'} · ${label(k)}`}
                        size={14}
                        onClick={() => add(k)}
                      />
                    )}
                  </div>
                ))}
            </div>
          )
        })}
        {!hits.length && <p className="subtext">Нет совпадений в этой выборке</p>}
      </div>
    </div>
  )
})
function exportCsv(p: Player, rows: Row[], fields: string[], mode: Mode, denom: string, base: number) {
  const headers = [
    'save',
    'run',
    'game_date',
    'scope',
    'radius_km',
    'comparison_save',
    ...rows.map((x, i) =>
      [x.code, fields.length > 1 ? fields[i] : fields[0], denom && 'per_' + denom, mode]
        .filter(Boolean)
        .join('_'),
    ),
  ]
  const s = p.scope,
    scope = s.kind === 'world' ? 'world' : s.kind === 'front' ? `front_${s.track}` : `district_${s.district}`
  const csv = [
    headers,
    ...p.repo.meta.frames.map((v, i) => [
      v.frame,
      v.run,
      v.date,
      scope,
      p.repo.radius,
      base + 1,
      ...rows.map((r) => r.values[i] ?? ''),
    ]),
  ]
    .map((line) => line.join(','))
    .join('\r\n')
  const href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' })),
    link = document.createElement('a')
  link.href = href
  link.download = `${p.repo.c.id}_${scope}_${fields[0]}_${mode}.csv`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 3000)
}
const stat = (row: Row, first: number, last: number) => {
  let high = -1,
    low = -1
  for (let i = first; i <= last; i++) {
    const v = row.values[i]
    if (v == null) continue
    if (high === -1 || v > row.values[high]!) high = i
    if (low === -1 || v < row.values[low]!) low = i
  }
  return { high, low }
}
function TableRow({
  row,
  prec,
  base,
  off,
  toggle,
  remove,
  multi,
  single,
  first,
  last,
}: {
  row: Row
  prec: number
  base: number
  off: boolean
  toggle: () => void
  remove?: () => void
  multi: boolean
  single: () => void
  first: number
  last: number
}) {
  const p = usePlayer(),
    r = p.repo,
    { high, low } = useMemo(() => stat(row, first, last), [row, first, last]),
    v = current(p, row),
    before = row.values[base]
  const diff = v == null || before == null || p.s.stamp.run !== r.meta.frames[base].run ? null : v - before
  function peak(i: number) {
    return i < 0 ? (
      '—'
    ) : (
      <button
        className="jump-stat num"
        title={`${dateLabel(r.meta.frames[i].date)} · Сейв ${i + 1}`}
        onClick={() => p.jump(i + 1)}
      >
        {fmt(row.values[i], prec)}
        <ArrowUpRight size={12} />
      </button>
    )
  }
  return (
    <div className={'plot-row' + (off ? ' hidden' : '')}>
      <div className="row">
        <Button
          tip={off ? 'Показать ряд' : 'Скрыть ряд'}
          icon={off ? EyeOff : Eye}
          size={15}
          style={{ color: row.color }}
          onClick={toggle}
        />
        <button
          className="row"
          onClick={() =>
            multi ? single() : p.report('units', row.code, { kind: 'country', code: row.code })
          }
          title={multi ? 'Показать отдельно' : 'Открыть досье'}
        >
          {multi ? <span className="ellipsis">{row.name}</span> : <Actor p={p} code={row.code} dim={18} />}
        </button>
      </div>
      <b className="num" style={{ color: row.color }}>
        {fmt(v, prec)}
      </b>
      <span className="num before">{fmt(before, prec)}</span>
      <span className="num" style={{ color: !diff ? '' : diff > 0 ? 'var(--mint)' : 'var(--red)' }}>
        {diff == null ? '—' : signed(diff, prec)}
      </span>
      <span className="low">{peak(low)}</span>
      <span>{peak(high)}</span>
      {remove ? <Button tip="Убрать ряд" onClick={remove} size={14} icon={X} /> : <span />}
    </div>
  )
}
function MapChart({
  plot,
  caption,
  subtitle,
  multi,
  target,
}: {
  plot: GraphProps
  caption: string
  subtitle: string
  multi: boolean
  target: HTMLDivElement | null
}) {
  const p = usePlayer()
  const [folded, fold] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const size = useMemo(chartSize, [folded, p.overview, target])
  // Reserve the panel's actual footprint for map labels, including when the legend wraps.
  useLayoutEffect(() => {
    const el = panel.current
    if (!el || !target) return
    const update = () => {
      el.style.maxHeight = Math.max(120, target.offsetTop - (p.path ? 116 : 60)) + 'px'
      const w = el.offsetWidth,
        h = el.offsetHeight
      p.reserveChart?.({ x: el.offsetLeft + w / 2, y: target.offsetTop + el.offsetTop + h / 2, w, h })
    }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    observer.observe(target)
    if (target.parentElement) observer.observe(target.parentElement)
    return () => {
      observer.disconnect()
      p.reserveChart?.()
    }
  }, [p, target, folded, !!p.path, p.overview])
  if (!target) return null
  return createPortal(
    folded ? (
      <Button
        className="map-chart floatbar"
        icon={ChartLine}
        tip="Показать график на карте"
        onClick={() => fold(false)}
      />
    ) : p.overview ? (
      <section
        key="dashboard"
        ref={panel}
        className="map-chart chart-wall"
        style={size}
        aria-label="График на карте"
      >
        <Dashboard codes={p.compare} place="map">
          <MapMode />
          <Button icon={ChevronDown} tip="Свернуть график на карте" size={16} onClick={() => fold(true)} />
        </Dashboard>
        <ChartResize panel={panel} />
      </section>
    ) : (
      <section
        key="analysis"
        ref={panel}
        className="map-chart chart-single"
        style={size}
        aria-label="График на карте"
      >
        <div className="map-chart-head row">
          <button
            className="row"
            title={`${caption} · ${subtitle}`}
            aria-label="Открыть большой график"
            onClick={() => p.open('analysis')}
          >
            <ChartLine size={17} className="mint" />
            <span className="ellipsis">
              <b className="ellipsis">{caption}</b>
              <small className="ellipsis">{subtitle}</small>
            </span>
            <Maximize2 size={15} />
          </button>
          <ChartScaleControl slot="analysis" compact />
          <MapMode />
          <Button icon={ChevronDown} tip="Свернуть график на карте" size={16} onClick={() => fold(true)} />
        </div>
        <Graph {...plot} mini />
        <div className={p.repo.plan && plot.rows.length === 2 ? 'map-chart-values pair' : 'map-chart-values'}>
          {plot.rows.map((row) => {
            const value = current(p, row)
            const name = multi ? label(row.key) : short(row.name)
            return (
              <div className="row" key={row.key} title={row.name}>
                <i className="square" style={{ color: row.color }} />
                <span className="ellipsis">{name}</span>
                <b className="num" style={{ color: row.color }}>
                  {p.approximate && value != null ? '≈ ' : ''}
                  {fmt(value, plot.places)}
                </b>
              </div>
            )
          })}
        </div>
        <ChartResize panel={panel} />
      </section>
    ),
    target,
  )
}
export function Analysis({ mapFoot }: { mapFoot: HTMLDivElement | null }) {
  const p = usePlayer(),
    r = p.repo,
    s = p.scope,
    global = s.kind === 'world',
    track = s.kind === 'front' ? s.track : 0,
    local = p.subject(),
    codes = p.chartCodes
  const fields = useMemo(() => allFields(r, s), [r, s.kind]),
    key = fields.includes(p.metric) ? p.metric : 'soldiers'
  const [mode, setMode] = useState<Mode>('raw'),
    [denominator, divide] = useState('')
  const [base, mark] = useState(() =>
    track ? r.series.fronts[track].points[0][0] - 1 : Math.max(p.runFirst - 1, p.since - 1),
  )
  const [hide, hideRows] = useState<string[]>([]),
    [extra, overlay] = useState<string[]>([]),
    [actor, choose] = useState(codes[0])
  const [drawer, expand] = useState(false),
    menu = usePopup(),
    multi = extra.length > 0,
    side = codes.includes(actor) ? actor : codes[0]
  const scale = p.scales.analysis,
    denom = fields.includes(denominator) ? denominator : ''
  const keys = useMemo(
    () => [key, ...extra.filter((k) => k !== key && fields.includes(k))],
    [key, extra, fields],
  )
  const palette = paletteKey(r, p.s, codes)
  const rows = useMemo(
    () =>
      multi
        ? keys.map((k, i) => {
            const row = series(p, s, k, mode, base, denom).find((x) => x.code === side)!
            return {
              ...row,
              key: k,
              name: metric(k).group + ' · ' + label(k),
              nameAt: undefined,
              color: seriesColors[i],
            }
          })
        : series(p, s, key, mode, base, denom),
    [p, r.radius, key, keys, multi, s, mode, base, denom, side, palette],
  )
  const visible = useMemo(() => rows.filter((x) => !hide.includes(x.key)), [rows, hide])
  const mixedUnits = multi && keys.some((k) => unit(k) !== unit(key)),
    measured = mode === 'index' || mode === 'share' ? '%' : denom || mixedUnits ? '' : unit(key)
  const precision = measured === '%' ? 1 : denom ? 4 : Math.max(mode === 'day' ? 2 : 0, ...keys.map(places))
  const title = multi
    ? `${short(r.name(side))} · ${keys.length} ${keys.length < 5 ? 'показателя' : 'показателей'}`
    : label(key)
  const scopeName = global
    ? 'Страны и альянсы'
    : s.kind === 'front'
      ? p.s.tracks.has(s.track)
        ? `${p.title(s)} · №${s.track}`
        : p.title(s)
      : `Гарнизон · ${r.zone(s.district)}`
  function select(k: string) {
    overlay([])
    hideRows([])
    p.metric = k
    p.emit()
    expand(false)
  }
  function extraKey(k: string) {
    if (extra.includes(k)) overlay(extra.filter((v) => v !== k))
    else if (extra.length < 7) {
      overlay([...extra, k])
      if (mode === 'share') setMode('raw')
    } else p.message('Можно сравнить до 8 показателей')
    hideRows([])
    expand(false)
  }
  function change(sub: Subject) {
    p.plot(metrics(r, sub).includes(key) ? key : 'soldiers', sub)
  }
  function compare(codes: string[]) {
    p.scope = { kind: 'world', codes }
    p.compare = codes
    hideRows([])
    menu.close()
    p.emit()
  }
  function add(k: string) {
    if (multi) {
      choose(k)
      if (!codes.includes(k)) compare([...codes.slice(-7), k])
      menu.close()
    } else compare([...codes, k])
  }
  function remove(i: number) {
    hideRows([])
    if (!multi) compare(codes.filter((_, j) => j !== i))
    else {
      const next = keys.filter((_, j) => j !== i)
      p.metric = next[0]
      overlay(next.slice(1))
      p.emit()
    }
  }
  function toggle(k: string) {
    if (hide.includes(k)) hideRows(hide.filter((v) => v !== k))
    else if (visible.length > 1) hideRows([...hide, k])
    else hideRows([])
  }
  const range = chartWindow(r.clock, visible, scale, p.m.clock)
  const plot = {
    rows: visible,
    range,
    scale,
    places: precision,
    unit: measured,
    base,
    onBase: mark,
    label: title,
  }
  if (p.page !== 'analysis') {
    const caption = title + (denom ? ' / ' + label(denom) : '') + (measured ? ' · ' + measured : '')
    const subtitle = [
      global ? (multi ? 'Сравнение показателей' : metric(key).group) : scopeName,
      mode !== 'raw' && modes[mode][0],
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <MapChart
        plot={plot}
        caption={caption}
        subtitle={subtitle}
        multi={multi}
        target={p.page === 'map' && !p.immersive ? mapFoot : null}
      />
    )
  }
  const baseDate = r.meta.frames[base],
    split = p.split
  return (
    <section className={'analysis' + (drawer ? ' show-metrics' : '') + (split ? ' split' : '')}>
      <aside className="catalogue">
        <div className="row between">
          <span className="eyebrow">Показатели</span>
          <Button tip="Закрыть показатели" icon={X} size={15} onClick={() => expand(false)} />
        </div>
        <Catalogue fields={fields} value={key} select={select} extra={extra} add={extraKey} />
      </aside>
      <div className="analysis-main">
        <div className="analysis-top">
          <div className="row between">
            <div className="row plot-name">
              <Button
                className="box back-chart"
                tip="Вернуться к карте"
                icon={ArrowLeft}
                onClick={() => p.open('map')}
              />
              <Button
                className="box cat-toggle"
                tip="Показатели"
                icon={ListFilter}
                onClick={() => expand(!drawer)}
              />
              <div className="ellipsis">
                <div className="eyebrow">{multi ? 'Сравнение показателей' : metric(key).group}</div>
                <h2 title={title}>
                  {title}
                  {denom ? ' / ' + label(denom) : ''}
                  {measured && <small> · {measured}</small>}
                </h2>
              </div>
            </div>
            <div className="row plot-tools">
              <Button
                tip="Показать карту рядом с графиком"
                icon={Columns2}
                lit={split}
                className="split-toggle"
                onClick={() => {
                  p.split = !split
                  p.emit()
                }}
              >
                Карта
              </Button>
              <Button
                tip="Экспортировать все сейвы в CSV"
                icon={Download}
                onClick={() => exportCsv(p, rows, keys, mode, denom, base)}
              >
                CSV
              </Button>
            </div>
          </div>
          <div className="row between scope-line" ref={menu.ref}>
            <div className="row">
              <Button
                tip="Выборка данных"
                className="box scope-choose"
                icon={global ? Globe2 : track ? Swords : MapPin}
                onClick={() => menu.toggle('scope')}
              >
                <span className="ellipsis">{scopeName}</span>
                <ChevronDown size={14} />
              </Button>
              {(!global || local.kind !== 'world') && (
                <button
                  className="action quiet switch-scope"
                  onClick={() => change(global ? local : { kind: 'world', codes })}
                >
                  {global ? (local.kind === 'front' ? 'На фронте' : 'В гарнизоне') : 'По странам'}
                </button>
              )}
              {global && (
                <Button
                  icon={Plus}
                  tip={multi ? 'Сменить сторону' : 'Добавить страну или альянс'}
                  disabled={codes.length >= 8 && !multi}
                  onClick={() => menu.toggle('compare')}
                >
                  {multi ? 'Сторона' : 'Сравнить'}
                </Button>
              )}
              {!global && multi && codes.length > 1 && (
                <select value={side} aria-label="Сторона" onChange={(e) => choose(e.target.value)}>
                  {codes.map((x) => (
                    <option key={x} value={x}>
                      {short(r.name(x))}
                    </option>
                  ))}
                </select>
              )}
              {menu.panel === 'scope' && (
                <div className="flyout scope-panel">
                  <button onClick={() => change({ kind: 'world', codes })}>
                    <Globe2 size={16} />
                    Страны и альянсы
                  </button>
                  {local.kind === 'garrison' && (
                    <button onClick={() => change(local)}>
                      <MapPin size={16} />
                      {p.title(local)}
                    </button>
                  )}
                  <div className="eyebrow">Фронты на карте · {p.s.data.fronts.length}</div>
                  {p.s.data.fronts.map((f) => (
                    <button key={f.track} onClick={() => change({ kind: 'front', track: f.track })}>
                      <Swords size={16} />
                      <span>
                        {r.title(f, p.s)}
                        <small>
                          {short(r.name(f.a))} × {short(r.name(f.b))}
                        </small>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {menu.panel === 'compare' && (
                <div className="flyout compare-panel">
                  <ActorList all skip={multi ? [side] : codes} onSelect={add}>
                    {!multi && (
                      <>
                        {[true, false].map((f) => {
                          const best = actors(r, p.m, true)
                            .filter((k) => faction(k) === f && r.value(p.m, k, key) != null)
                            .sort((x, y) => r.value(p.m, y, key)! - r.value(p.m, x, key)!)
                            .slice(0, 5)
                          return best.length ? (
                            <button key={+f} onClick={() => compare(best)}>
                              <ChartLine size={16} />
                              {f ? 'Альянсы' : 'Страны'} · топ-{best.length} сейчас
                            </button>
                          ) : null
                        })}
                      </>
                    )}
                  </ActorList>
                </div>
              )}
            </div>
            <div className="row plot-math">
              <select
                aria-label="Расчёт"
                value={mode}
                title={modes[mode][1]}
                onChange={(e) => setMode(e.target.value as Mode)}
              >
                {(Object.keys(modes) as Mode[])
                  .filter((k) => !(multi && k === 'share'))
                  .map((k) => (
                    <option key={k} value={k}>
                      {modes[k][0]}
                    </option>
                  ))}
              </select>
              <Button
                tip="Разделить на другой показатель"
                lit={!!denom}
                className="box ratio-op"
                onClick={() => menu.toggle('ratio')}
              >
                ÷ <span>Делитель</span>
                <ChevronDown size={13} />
              </Button>
              {menu.panel === 'ratio' && (
                <div className="flyout ratio-panel">
                  <button
                    onClick={() => {
                      divide('')
                      menu.close()
                    }}
                  >
                    Без деления
                  </button>
                  {groups.map((g) => {
                    const kk = fields.filter((k) => metric(k).group === g)
                    return kk.length ? (
                      <div key={g}>
                        <div className="eyebrow">{g}</div>
                        {kk.map((k) => (
                          <button
                            key={k}
                            aria-pressed={denom === k}
                            onClick={() => {
                              divide(k)
                              menu.close()
                            }}
                          >
                            {label(k)}
                          </button>
                        ))}
                      </div>
                    ) : null
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="plot-container">
          <div className="row between plot-caption">
            <div className="row">
              <Button
                icon={AlignStartVertical}
                size={14}
                tip="Поставить A на ближайший сейв (Shift + клик)"
                onClick={() => mark(p.closest)}
              >
                <strong>A</strong> {dateLabel(baseDate.date, 'short')}
              </Button>
              <span className="dim guide">Shift + клик</span>
            </div>
            <ChartScaleControl slot="analysis" />
          </div>
          <div className="plot-box">
            <Graph {...plot} />
          </div>
          <div className="plot-sizing">
            <div className="plot-table">
              <div className="plot-row plot-labels">
                <span>{multi ? 'Показатель' : 'Сторона'}</span>
                <span>
                  {p.approximate ? '≈ ' : ''}
                  {dateLabel(p.date, 'short')}
                </span>
                <span className="before">Точка A</span>
                <span>Разница</span>
                <span className="low">Минимум</span>
                <span>Максимум</span>
              </div>
              {rows.map((row, i) => (
                <TableRow
                  key={row.key}
                  row={row}
                  prec={precision}
                  base={base}
                  off={hide.includes(row.key)}
                  toggle={() => toggle(row.key)}
                  multi={multi}
                  single={() => select(keys[i])}
                  remove={rows.length > 1 && (global || multi) ? () => remove(i) : undefined}
                  first={range.first}
                  last={range.last}
                />
              ))}
            </div>
          </div>
          <div className="plot-source subtext">
            <Info size={14} />
            <span>
              {mode !== 'raw' && modes[mode][1] + '. '}
              {multi
                ? mixedUnits && mode !== 'index'
                  ? 'Показатели в разных единицах. Выберите «A = 100%» для сравнения темпов.'
                  : 'Кнопка «+» у показателя добавляет ряд для выбранной стороны.'
                : origin(key, s)}
              {track > 0 && rows.length > 2
                ? ' Состав сторон менялся. Для каждой стороны показан её период на фронте.'
                : ''}
              {denom ? ' Делитель — ' + label(denom) + '. Нулевой знаменатель даёт пропуск.' : ''}
            </span>
          </div>
        </div>
      </div>
    </section>
  )
}
