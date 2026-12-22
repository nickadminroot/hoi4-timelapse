import { useMemo, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  BookOpen,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  ChevronsRight,
  ChevronsUpDown,
  CircleDot,
  Factory,
  Flag as CountryFlag,
  LocateFixed,
  Maximize2,
  ShieldHalf,
  SlidersHorizontal,
  Swords,
  Users,
} from 'lucide-react'
import { Actor, Button, Field, Flag, short, Unit, vars } from './common'
import { abbreviated, dateLabel, faction, fmt, matches, mixTotals, type Front, type Selection } from './data'
import { actors, usePlayer, type Player, type Board as BoardType, type Tab } from './player'
import { Graph } from './Graph'
import { Dashboard } from './Dashboard'
import { ChartScaleControl } from './ChartScaleControl'
import { chartWindow } from './chartWindow'
import { color, landscapes, frontColors, paletteKey } from './style'
import { atProvince, regionName } from './overlay'
import { byLand, metrics, display, label, origin, places, series, current } from './metrics'
import { advantage, chartLabel, frontNumber, inverse, rowLabel, rowSign } from './frontDisplay'
import { FieldOptions, FrontSettings } from './FrontSettings'
import { chartOptions, curvesFor, curveTitles, triple } from './losses'
import type { Sign } from './symbols'
import './board.css'

const tabNames = [
  ['detail', 'Сводка'],
  ['fronts', 'Фронты'],
  ['actors', 'Страны'],
  ['garrisons', 'Гарнизоны'],
] as const
const tools: Record<string, Sign> = {
  soldiers: 'soldier',
  tanks: 'tank',
  planes: 'plane',
  field_artillery: 'gun',
  divisions: 'division',
  ships: 'ship',
  fill: 'shield',
  military: 'factory',
}
const quick = [
  'soldiers',
  'divisions',
  'tanks',
  'field_artillery',
  'planes',
  'ships',
  'military',
  'dockyards',
  'civilian',
  'mil_ic',
  'naval_ic',
  'civ_ic',
  'observed_casualties',
  'loss_plane',
  'controlled',
]
function Dot({ code, p }: { p: Player; code: string }) {
  return <i className="square" style={{ color: color(p.repo, code, p.s) }} />
}
export function First({ p, track, children }: { p: Player; track: number; children?: ReactNode }) {
  const t = p.repo.series.fronts[track],
    a = t?.points[0]?.[0],
    b = t?.points.at(-1)?.[0]
  if (!a || !b) return <p>Фронт не найден</p>
  const date = (i: number) => dateLabel(p.repo.meta.frames[i - 1].date, 'short')
  return (
    <div className="note-frame">
      <b>{p.i < a - 1 ? 'Фронт ещё не сформирован' : 'Фронт не наблюдается на этой дате'}</b>
      <p>
        Период наблюдения с {date(a)} по {date(b)}
      </p>
      <div className="row">
        <button className="action" onClick={() => p.jump(a)}>
          К началу
        </button>
        <button className="action quiet" onClick={() => p.jump(b)}>
          К последнему сейву
        </button>
      </div>
      {children}
    </div>
  )
}
function Title({ p, sub, text, extra }: { p: Player; sub: ReactNode; text: ReactNode; extra?: ReactNode }) {
  return (
    <div className="b-heading row between">
      <div>
        <div className="row eyebrow">{sub}</div>
        <h2>{text}</h2>
      </div>
      <div className="row">
        {extra}
        <Button
          className="point"
          tip="Показать на карте"
          icon={LocateFixed}
          onClick={() => {
            p.follow = false
            p.fly?.(p.sel)
            if (innerWidth < 860) {
              p.panel = false
              p.emit()
            }
          }}
        />
      </div>
    </div>
  )
}
function FrontReadout({ p, f, field }: { p: Player; f: Front; field: string }) {
  const colors = frontColors(p.repo, f.track, p.s)
  const current = (code: string) => frontValue(p, f, code, field, p.repo.value(p.m, code, field, f.track))
  return (
    <div className="b-loss-sources">
      <div className="row between b-current" title={origin(field, p.subject())}>
        <b className="num" style={{ color: colors[f.a] }}>
          {current(f.a)}
        </b>
        <span>
          {field === 'front_losses' && 'Всего · '}
          {dateLabel(p.repo.date(p.m.clock), 'short')}
        </span>
        <b className="num" style={{ color: colors[f.b] }}>
          {current(f.b)}
        </b>
      </div>
      {field === 'front_losses' &&
        ['reported_losses', 'estimated_losses'].map((key, i) => {
          const value = (code: string) => frontNumber(key, p.repo.value(p.m, code, key, f.track))
          return (
            <button
              className="row between"
              key={key}
              title={origin(key, p.subject())}
              onClick={() => {
                p.mini = key
                p.emit()
              }}
            >
              <b className="num" style={{ color: colors[f.a] }}>
                {value(f.a)}
              </b>
              <span>{i ? 'Оценка без отчёта' : 'По отчётам'}</span>
              <b className="num" style={{ color: colors[f.b] }}>
                {value(f.b)}
              </b>
            </button>
          )
        })}
    </div>
  )
}
function LossCurves({ p, track }: { p: Player; track: number }) {
  const keys = curvesFor(!!track),
    scope = p.subject(),
    palette = paletteKey(p.repo, p.s, p.codes())
  const charts = useMemo(() => keys.map((key) => series(p, scope, key)), [p, p.stateID, palette, track])
  const scale = p.scales.detail
  const range = chartWindow(p.repo.clock, charts[0], scale, p.m.clock)
  return (
    <>
      <div className="b-curves">
        {charts.map((rows, i) => {
          const key = keys[i],
            hint = origin(key, scope)
          const open = () => {
            p.setScale('analysis', scale)
            p.plot(key, scope)
          }
          return (
            <div className="b-curve" key={key}>
              <button onClick={open} aria-label={'Развернуть · ' + curveTitles[i]} title={hint}>
                {curveTitles[i]}
                <Maximize2 size={11} />
              </button>
              <div className="b-spark">
                <Graph rows={rows} range={range} scale={scale} mini spark label={label(key)} places={0} />
              </div>
              <button className="num" onClick={open} title={hint}>
                {rows.map((row) => {
                  const code = row.code,
                    v = current(p, row)
                  return (
                    <span
                      key={row.key}
                      style={{ color: row.color }}
                      title={`${p.repo.name(code, p.s)} · ${fmt(v)}`}
                    >
                      {v == null ? '—' : abbreviated(v)}
                    </span>
                  )
                })}
              </button>
            </div>
          )
        })}
      </div>
      <div className="b-dates row between">
        <span>{dateLabel(p.repo.date(range.a), 'short')}</span>
        <span>IC · оценка потерь</span>
        <span>{dateLabel(p.repo.date(p.m.clock), 'short')}</span>
      </div>
    </>
  )
}
function MiniChart({ p }: { p: Player }) {
  const sel = p.sel,
    track = sel.kind === 'front' ? sel.track : 0,
    available =
      track || sel.kind === 'garrison' ? metrics(p.repo, p.subject()) : [...quick, ...p.repo.losses.keys],
    keys = chartOptions(available, !!track)
  const field = keys.includes(p.mini) ? p.mini : keys[0],
    scope = p.subject()
  const palette = paletteKey(p.repo, p.s, p.codes())
  const multi = field === triple
  const rows = useMemo(
    () => (multi ? [] : series(p, scope, field)),
    [p, p.stateID, field, p.repo.radius, palette],
  )
  const scale = p.scales.detail
  const range = chartWindow(p.repo.clock, rows, scale, p.m.clock)
  const expand = () => {
    p.setScale('analysis', scale)
    p.plot(field, scope)
  }
  return (
    <section
      className={
        'b-chart' +
        (track ? ' b-front-chart' : '') +
        (track && field !== 'front_losses' ? ' b-tall-graph' : '')
      }
    >
      <div className="row between">
        <div className="row b-choose" title={origin(field, scope)}>
          <ChartNoAxesCombined className="mint" size={16} />
          <b className="ellipsis">{chartLabel(field)}</b>
          <ChevronDown size={13} />
          <select
            value={field}
            aria-label="Показатель на графике"
            onChange={(e) => {
              p.mini = e.target.value
              p.emit()
            }}
          >
            {track || sel.kind === 'country' ? (
              <FieldOptions keys={keys} />
            ) : (
              keys.map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))
            )}
          </select>
        </div>
        <ChartScaleControl slot="detail" compact />
        {!multi && <Button icon={Maximize2} size={14} tip="Развернуть график" onClick={expand} />}
      </div>
      {multi ? (
        <LossCurves p={p} track={track} />
      ) : (
        <div className="b-chart-box">
          <Graph
            rows={rows}
            range={range}
            scale={scale}
            mini
            label={chartLabel(field)}
            places={places(field)}
          />
        </div>
      )}
      {!multi && !!track && p.front && <FrontReadout p={p} f={p.front} field={field} />}
    </section>
  )
}
function Focus({
  p,
  code,
  tab = 'units',
  children = 'Состав войск',
}: {
  p: Player
  code?: string
  tab?: Tab
  children?: ReactNode
}) {
  return (
    <button className="action quiet dossier" onClick={() => p.report(tab, code)}>
      <BookOpen size={15} />
      {children}
      <ArrowRight size={15} />
    </button>
  )
}
function splitBar(colors: string[], share: number | null) {
  return (
    <div className="b-load">
      {share != null && (
        <>
          {share > 0 && <i style={{ background: colors[0], flex: share }} />}
          {share < 1 && <i style={{ background: colors[1], flex: 1 - share }} />}
        </>
      )}
    </div>
  )
}
function frontValue(p: Player, f: Front, code: string, field: string, value: number | null) {
  return frontNumber(field, value, (p.repo.value(p.m, code, 'estimated_losses', f.track) || 0) > 0)
}
function describe(p: Player, field: string) {
  return `${chartLabel(field)}. ${origin(field, p.subject())}${inverse(field) ? ' Полоса в пользу меньших потерь.' : ''} Нажмите для графика.`
}
function Ratio({
  p,
  colors,
  codes,
  field,
  f,
}: {
  p: Player
  colors: string[]
  codes: string[]
  field: string
  f: Front
}) {
  const [u, v] = codes.map((c) => p.repo.value(p.m, c, field, f.track))
  return (
    <button
      className={'b-compare ' + (field === p.mini ? 'chosen' : '')}
      title={describe(p, field)}
      onClick={() => {
        p.mini = field
        p.emit()
      }}
      onDoubleClick={() => p.plot(field)}
    >
      <div className="b-hist">
        <b className="num">{frontValue(p, f, codes[0], field, u)}</b>
        <span>
          <Unit type={rowSign(field)} size={16} />
          {rowLabel(field)}
        </span>
        <b className="num">{frontValue(p, f, codes[1], field, v)}</b>
      </div>
      {splitBar(colors, advantage(field, u, v))}
    </button>
  )
}
function Joined({ p, f }: { p: Player; f: Front }) {
  if (!f.sections?.length) return null
  return (
    <details className="b-fold">
      <summary className="row">
        <ChevronRight size={15} />
        Участки линии<span>{f.sections.length}</span>
      </summary>
      {f.sections.map(({ kind, area, gap, joined, side, edge }, i) => {
        const pt = f.edges.find((e) => e[0] === edge),
          pr = pt && p.repo.prov[pt[side === f.b ? 2 : 1]],
          name =
            kind === 'ring'
              ? 'Котёл'
              : kind === 'salient'
                ? 'Прижатый участок'
                : kind === 'lake'
                  ? 'Разрыв у озера'
                  : kind === 'third'
                    ? 'Стык с третьей стороной'
                    : 'Разрыв у побережья'
        return (
          <button
            className="b-part"
            key={i}
            disabled={!pr}
            onClick={() => {
              if (pr) {
                p.fly?.({ cam: { x: pr[1], y: pr[2], scale: 5.4 } })
                if (innerWidth < 860) {
                  p.panel = false
                  p.emit()
                }
              }
            }}
          >
            <b className="row">
              {side && <Dot p={p} code={side} />}
              {name}
              <LocateFixed size={13} />
            </b>
            <small>
              {pr ? p.repo.state(pr[3]) + ' · ' : ''}
              {joined ? 'включён' : 'отдельно'}
              {area > 0 ? ` · ${fmt(area)} км²` : ''}
              {gap != null ? ` · ${fmt(gap, 1)} км` : ''}
            </small>
          </button>
        )
      })}
    </details>
  )
}
const techNames: Record<string, string> = {
  field_guns: 'Буксируемые',
  field_spg: 'САУ',
  field_rockets: 'Реактивные',
  field_anti_tank: 'ПТО',
  field_anti_air: 'ПВО',
  field_infantry: 'Оружие пехоты',
  field_support: 'Доп. оснащение',
  field_mechanized: 'БТР',
  tac_bombers: 'Тактические',
  nav_bombers: 'Морские',
  strat_bombers: 'Стратегические',
}
function Composition({ p, f, colors }: { p: Player; f: Front; colors: string[] }) {
  const r = p.repo
  if (!r.series.groundKeys) return null
  const rows = (fields: string[]) =>
    fields
      .map((key) => {
        const [a, b] = [f.a, f.b].map((c) => r.value(p.m, c, key, f.track) || 0)
        const sum = a + b
        if (!sum && p.mini !== key) return null
        return (
          <button
            className="b-gear"
            key={key}
            aria-pressed={p.mini === key}
            title={`${label(key)} · на графике`}
            onClick={() => {
              p.mini = key
              p.emit()
            }}
            onDoubleClick={() => p.plot(key)}
          >
            <span className="num">{fmt(a)}</span>
            <span className="gear-key">
              <span>{techNames[key] || label(key)}</span>
              <span className="b-load">
                {sum > 0 && (
                  <>
                    <i style={{ background: colors[0], width: `${(100 * a) / sum}%` }} />
                    <i style={{ background: colors[1], flex: 1 }} />
                  </>
                )}
              </span>
            </span>
            <span className="num">{fmt(b)}</span>
          </button>
        )
      })
      .filter(Boolean)
  const groups = [
    ['Танки', ['light_tanks', 'medium_tanks', 'heavy_tanks', 'other_tanks']],
    [
      'Орудия и установки',
      [
        'field_guns',
        'field_spg',
        'field_rockets',
        'field_anti_tank',
        'field_anti_air',
        'field_tank_destroyer',
        'field_tank_aa',
      ],
    ],
    ['Снабжение', ['field_infantry', 'field_support', 'field_motorized', 'field_mechanized']],
    ['Самолёты по ролям', ['fighters', 'cas', 'tac_bombers', 'nav_bombers', 'strat_bombers', 'other_planes']],
  ] as [string, string[]][]
  return (
    <details className="b-fold">
      <summary className="row">
        <ChevronRight size={15} />
        Вооружение по типам
      </summary>
      {groups.map(([name, keys]) => {
        const list = rows(keys)
        return (
          !!list.length && (
            <div className="b-tech" key={name}>
              <div className="eyebrow">{name}</div>
              {list}
            </div>
          )
        )
      })}
      <small className="subtext">
        Нажмите на строку для графика выше. Двойной щелчок раскроет сравнение.
      </small>
    </details>
  )
}
function FrontCard({ p, f }: { p: Player; f: Front }) {
  const [settings, setSettings] = useState(false)
  const { primary, rows } = p.frontLayout
  const r = p.repo,
    codes = [f.a, f.b],
    cols = frontColors(r, f.track, p.s),
    colors = codes.map((c) => cols[c])
  const [a, b] = codes.map((c) => r.value(p.m, c, primary, f.track)),
    share = advantage(primary, a, b)
  const list = codes.map((c) => {
    const by = new Map<string, number>()
    for (const u of p.s.data.stacks) {
      if (u[3] === f.id && u[2] === c && u[4]) by.set(u[1], (by.get(u[1]) || 0) + u[5])
    }
    return [...by].sort((u, v) => v[1] - u[1])
  })
  return (
    <>
      <Title
        p={p}
        sub={
          <>
            <Swords size={14} />
            Фронт {f.track} <i /> <span>{fmt(r.value(p.m, f.a, 'length', f.track))} км</span>
          </>
        }
        text={p.title()}
        extra={
          <Button
            className="point"
            tip="Настроить показатели фронта"
            icon={SlidersHorizontal}
            lit={settings}
            aria-expanded={settings}
            onClick={() => setSettings(!settings)}
          />
        }
      />
      {settings && <FrontSettings p={p} close={() => setSettings(false)} />}
      <div className="b-mainstats" style={vars({ '--a': colors[0], '--b': colors[1] })}>
        {codes.map((c, i) => (
          <div key={c} className="b-side">
            <button
              className="b-side-name row"
              title={`Сводка · ${r.name(c, p.s)}`}
              onClick={() => p.show(c)}
            >
              <i className="square" />
              <span className="ellipsis">{short(r.name(c, p.s))}</span>
            </button>
            <button
              className="b-total num"
              title={describe(p, primary)}
              onClick={() => {
                p.mini = primary
                p.emit()
              }}
            >
              {frontValue(p, f, c, primary, i ? b : a)}
            </button>
            <div className="b-contributors">
              {list[i].slice(0, 4).map(([tag, count]) => (
                <button key={tag} onClick={() => p.show(tag)} title={`${r.name(tag, p.s)} · ${fmt(count)}`}>
                  <Flag p={p} code={tag} dim={21} />
                </button>
              ))}
              {list[i].length > 4 && <small>+{list[i].length - 4}</small>}
            </div>
          </div>
        ))}
        <span className="b-vs">
          <Swords size={17} />
        </span>
      </div>
      <div className="b-strength" title={describe(p, primary)}>
        {splitBar(colors, share)}
        <div className="row between">
          <b style={{ color: colors[0] }}>{share != null ? fmt(share * 100, 1) + '%' : '—'}</b>
          <span>
            {inverse(primary) ? 'Меньше потерь · ' : ''}
            {chartLabel(primary)}
          </span>
          <b style={{ color: colors[1] }}>{share != null ? fmt((1 - share) * 100, 1) + '%' : '—'}</b>
        </div>
      </div>
      {rows.length > 0 && (
        <div className="b-ratios">
          {rows.map((k) => (
            <Ratio f={f} key={k} p={p} colors={colors} codes={codes} field={k} />
          ))}
        </div>
      )}
      <MiniChart p={p} />
      <Focus p={p}>Состав и техника</Focus>
      <Composition p={p} f={f} colors={colors} />
      <Joined p={p} f={f} />
      <details className="b-fold">
        <summary className="row">
          <ChevronRight size={15} />
          Участники<span>{list[0].length + list[1].length}</span>
        </summary>
        {codes.map((c, i) => (
          <div className="b-contingent" key={c}>
            <div className="row">
              <Dot code={c} p={p} />
              {r.name(c, p.s)}
            </div>
            {list[i].map(([tag, v]) => (
              <button className="row between" key={tag} onClick={() => p.show(tag)}>
                <Actor code={tag} p={p} />
                <b className="num">{fmt(v)}</b>
              </button>
            ))}
          </div>
        ))}
      </details>
      <button className="b-radius row" onClick={() => p.popup('settings')}>
        <ShieldHalf size={14} />
        Дивизии до {fmt(r.radius)} км · авиация по базам
        <ChevronRight size={13} />
      </button>
    </>
  )
}
function Boxes({
  p,
  list,
  values,
  act,
}: {
  p: Player
  list: string[]
  values?: Record<string, number | undefined>
  act?: (k: string) => void
}) {
  return (
    <div className="b-boxes">
      {list.map((k) => {
        const v = values ? values[k] : p.repo.value(p.m, p.codes()[0], k)
        return (
          <button
            key={k}
            onClick={() => (act ? act(k) : p.plot(k))}
            title={act ? label(k) + ' · к составу' : label(k) + ' · график'}
          >
            <span>
              {tools[k] && <Unit type={tools[k]} size={15} />}
              {label(k)}
            </span>
            <b className="num">{display(k, v ?? null)}</b>
          </button>
        )
      })}
    </div>
  )
}
function Nation({ p, code }: { p: Player; code: string }) {
  const r = p.repo,
    n = p.s.data.nations[code],
    side = n?.[0],
    all = faction(code),
    members = Object.keys(p.s.data.nations)
      .filter((k) => p.s.data.nations[k][0] === code)
      .sort((a, b) => (r.value(p.m, b, 'soldiers') || 0) - (r.value(p.m, a, 'soldiers') || 0))
  return (
    <>
      <Title
        p={p}
        sub={
          <>
            {all ? 'Альянс' : code}
            <i />
            {all ? `Стран · ${members.length}` : n ? (n[1] ? 'Воюет' : 'Вне войны') : 'Нет в сейве'}
          </>
        }
        text={
          <span className="b-nation">
            <Flag p={p} code={code} dim={31} />
            {r.name(code, p.s)}
          </span>
        }
      />
      {side && side !== code && (
        <button className="b-crumb row" onClick={() => p.show(side)}>
          <Dot p={p} code={side} />
          {r.name(side, p.s)} <ChevronRight size={13} />
        </button>
      )}
      <div className="row b-reports">
        <button className="action" onClick={() => p.report('overview')}>
          <BookOpen size={15} />
          Досье
        </button>
        <button
          className="action quiet"
          onClick={() =>
            p.plot('soldiers', {
              kind: 'world',
              codes: Array.from(
                new Set([code, ...actors(r, p.m, true).filter((c) => faction(c) === all)]),
              ).slice(0, 3),
            })
          }
        >
          <ChartNoAxesCombined size={15} />
          Сравнить
        </button>
      </div>
      <Dashboard place="board" codes={[code]} />
      <Boxes p={p} list={quick.slice(0, 6)} />
      {all && (
        <div className="b-contingent">
          <div className="eyebrow">Участники · бойцы</div>
          {members.map((k) => (
            <button key={k} className="row between" onClick={() => p.show(k)}>
              <Actor code={k} p={p} />
              <b className="num">{fmt(r.value(p.m, k, 'soldiers'))}</b>
            </button>
          ))}
        </div>
      )}
      <div className="b-block">
        <button className="row eyebrow" onClick={() => p.report('economy')}>
          <Factory size={14} />
          Экономика <ChevronRight size={13} />
        </button>
        <Boxes p={p} list={['military', 'mil_ic', 'dockyards', 'naval_ic', 'civilian', 'civ_after_trade']} />
      </div>
      <div className="b-block">
        <button className="row eyebrow" onClick={() => p.report('losses')}>
          Наблюдаемые потери
          <ChevronRight size={13} />
        </button>
        <Boxes p={p} list={['observed_casualties', 'loss_plane', 'ships_lost', 'convoys_lost']} />
      </div>
      <Focus p={p} tab={all ? 'economy' : 'bureau'}>
        Подробное досье
      </Focus>
    </>
  )
}
function Garrison({ p }: { p: Player }) {
  const sel = p.sel
  if (sel.kind !== 'garrison') return null
  const { code } = sel,
    r = p.repo,
    g = p.garrison,
    key = code + '/' + sel.district,
    units = g?.stacks || [],
    n = mixTotals(g?.n, p.m.right.garrisons.get(key)?.n, p.m.t)
  return (
    <>
      <Title
        p={p}
        sub={
          <>
            <ShieldHalf size={14} />
            Гарнизон
          </>
        }
        text={p.title()}
      />
      <button className="row b-crumb" onClick={() => p.show(code)}>
        <Actor p={p} code={code} />
        <ChevronRight size={14} />
      </button>
      <p className="subtext">
        Дивизии без доступной линии в пределах {fmt(r.radius)} км. Авиация и корабли не включены.
      </p>
      <Boxes
        p={p}
        list={byLand}
        values={{ ...n, fill: n.required ? (100 * n.soldiers) / n.required : undefined }}
      />
      <MiniChart p={p} />
      {units.length > 0 ? (
        <>
          <Focus p={p} />
          <div className="b-contingent">
            <div className="eyebrow">Дислокация · личный состав</div>
            {units.map(([id, tag, , , , v], i) => (
              <button
                className="row"
                disabled={!r.prov[id]}
                key={i}
                onClick={() => p.select({ kind: 'province', id }, true)}
              >
                <Flag p={p} code={tag} />
                <span className="ellipsis">{id ? r.city(id) + ' #' + id : 'В пути'}</span>
                <b className="num">{fmt(v)}</b>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="note-frame">На этой дате в районе нет гарнизона выбранной стороны.</div>
      )}
    </>
  )
}
function Province({ p, id }: { p: Player; id: number }) {
  const { repo: r, s } = p,
    pr = r.prov[id],
    tag = r.codes[s.controller[id]],
    owner = r.codes[s.owner[id]],
    area = s.areas[pr[3]],
    vp = r.labels.vp[id],
    n = atProvince(p.m, id),
    units = s.units.get(id) || [],
    reports = () => p.report('units')
  const terrain = landscapes[pr[8]]?.[0] || r.term(pr[8]),
    zone = regionName(r, id)
  const along = p.s.data.fronts.filter((f) => f.edges.some(([, a, b]) => id === a || id === b))
  return (
    <>
      <Title
        p={p}
        sub={
          <>
            <CircleDot size={13} />
            Провинция {id} <i />
            {terrain}
          </>
        }
        text={r.labels.cities[id] || (area && r.state(pr[3])) || zone || terrain}
      />
      <div className="subtext row">
        {[r.labels.cities[id] && area && r.state(pr[3]), zone, !!vp && vp + ' ПО', pr[6] ? 'Непроходимо' : '']
          .filter(Boolean)
          .join(' · ')}
      </div>
      {[tag, owner !== tag && owner].map(
        (c, i) =>
          c && (
            <button className="row between b-occupy" key={c} onClick={() => p.show(c)}>
              <span>{i ? 'Владелец' : 'Контроль'}</span>
              <Actor code={c} p={p} />
            </button>
          ),
      )}
      {along.map((f) => (
        <button
          className="b-crumb row"
          key={f.track}
          onClick={() => p.select({ kind: 'front', track: f.track })}
        >
          <Swords size={15} />
          {r.title(f, s)}
          <ChevronRight size={14} />
        </button>
      ))}
      <Boxes p={p} list={quick.slice(0, 6)} values={n} act={reports} />
      <div className="b-reports row">
        <button className="action" onClick={reports}>
          <BookOpen size={15} />
          Состав
        </button>
        <button className="action quiet" onClick={() => p.report('battles')}>
          <Swords size={14} />
          Бои
        </button>
      </div>
      {units.length > 0 && (
        <div className="b-contingent">
          <div className="eyebrow">Части на сейве №{p.i + 1}</div>
          {units.map((u, i) => {
            const f = s.data.fronts.find((f) => f.id === u[3]),
              land = u[4] > 0
            const dest: Selection = f
              ? { kind: 'front', track: f.track }
              : land
                ? { kind: 'garrison', code: u[2], district: r.district(id) }
                : { kind: 'country', code: u[1] }
            return (
              <button className="b-unit" key={i} onClick={() => p.select(dest)}>
                <div className="row between">
                  <Actor p={p} code={u[1]} />
                  <b className="num row">
                    <Unit type={land ? 'division' : u[9] ? 'plane' : 'ship'} size={17} />
                    {fmt(land ? u[4] : u[9] ? u[10] : u[11])}
                  </b>
                </div>
                <small>
                  {f ? `Фронт №${f.track}` : land ? 'Гарнизон' : u[9] ? 'Авиабаза' : 'Флот'}
                  {land && u[13] > 0 ? ` · ${fmt(u[13])} км` : ''}
                  {land ? ` · ${fmt(u[5])} чел.` : ''}
                </small>
              </button>
            )
          })}
        </div>
      )}
      {area && (
        <div className="b-block">
          <div className="eyebrow">Регион · {r.state(pr[3])}</div>
          <div className="b-areas">
            {['Фабрики', 'Заводы', 'Верфи'].map((k, i) => (
              <div key={k}>
                {k}
                <b className="num">{area[i + 3]}</b>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
function Detail({ p }: { p: Player }) {
  const k = p.sel
  if (k.kind === 'front')
    return p.front ? (
      <FrontCard p={p} f={p.front} />
    ) : (
      <>
        <Title p={p} sub="Линия соприкосновения" text={p.title()} />
        <First p={p} track={k.track} />
        <button className="action" onClick={() => p.boardTo('fronts')}>
          Фронты на эту дату <ArrowRight size={14} />
        </button>
        <MiniChart p={p} />
      </>
    )
  if (k.kind === 'country') return <Nation p={p} code={k.code} />
  if (k.kind === 'garrison') return <Garrison p={p} />
  if (k.kind === 'province') return <Province p={p} id={k.id} />
  return <Roster p={p} type="fronts" />
}
export function FrontEntry({ p, f, onPick }: { p: Player; f: Front; onPick: () => void }) {
  const r = p.repo
  return (
    <button className="front-entry" onClick={onPick}>
      <div className="row between">
        <b className="ellipsis">{r.title(f, p.s)}</b>
        <small>№{f.track}</small>
      </div>
      {[f.a, f.b].map((c) => (
        <div key={c} className="row">
          <Dot p={p} code={c} />
          <span className="ellipsis">{short(r.name(c, p.s))}</span>
          <b className="num">{fmt(r.value(p.m, c, 'soldiers', f.track))}</b>
        </div>
      ))}
    </button>
  )
}
function Roster({ p, type }: { p: Player; type: BoardType }) {
  const [q, set] = useState(''),
    [k, sort] = useState('soldiers'),
    r = p.repo,
    name = (c: string) => c + ' ' + r.name(c, p.s),
    filter = (s: string) => matches(s, q)
  const fronts = p.s.data.fronts.filter((f) =>
    filter([name(f.a), name(f.b), r.title(f, p.s), f.track].join(' ')),
  )
  const groups = [...p.s.garrisons.values()]
    .filter((g) => filter(r.zone(g.district) + ' ' + name(g.code)))
    .sort((a, b) => b.n.soldiers - a.n.soldiers)
  const codes = actors(r, p.m, true)
    .filter((c) => filter(name(c)))
    .sort((a, b) => (r.value(p.m, b, k) ?? -Infinity) - (r.value(p.m, a, k) ?? -Infinity))
  const no = <div className="note-frame">На эту дату совпадений нет.</div>
  return (
    <div className="roster">
      <Field
        q={q}
        set={set}
        hint={type === 'actors' ? 'Страна, альянс или тег' : 'Поиск по сторонам и регионам'}
      />
      {type === 'fronts' ? (
        <>
          <div className="row eyebrow">
            <Swords size={15} />
            Фронты · {fronts.length}
          </div>
          {fronts.map((f) => (
            <FrontEntry
              key={f.track}
              p={p}
              f={f}
              onPick={() => p.select({ kind: 'front', track: f.track }, true)}
            />
          ))}
          {!fronts.length && no}
        </>
      ) : type === 'garrisons' ? (
        <>
          <button className="row b-radius" onClick={() => p.popup('settings')}>
            Вне радиуса {fmt(r.radius)} км и без фронта <ChevronsUpDown size={14} />
          </button>
          {groups.map((g) => (
            <button
              className="b-g"
              key={g.code + g.district}
              onClick={() => p.select({ kind: 'garrison', district: g.district, code: g.code }, true)}
            >
              <div className="row">
                <Dot code={g.code} p={p} />
                <b className="ellipsis">{r.zone(g.district)}</b>
                <b className="num">{fmt(g.n.soldiers)}</b>
              </div>
              <small>
                {r.name(g.code, p.s)} · {g.n.divisions} див. · {fmt(g.n.tanks)} танк.
              </small>
            </button>
          ))}
          {!groups.length && no}
        </>
      ) : (
        <>
          <div className="row between b-order">
            <Users size={16} />
            <select aria-label="Сортировка по показателю" value={k} onChange={(e) => sort(e.target.value)}>
              {quick.map((x) => (
                <option key={x} value={x}>
                  {label(x)}
                </option>
              ))}
            </select>
            <Button
              icon={ChartNoAxesCombined}
              size={16}
              tip="Сравнить лидеров"
              onClick={() =>
                p.plot(k, { kind: 'world', codes: codes.filter((c) => !faction(c)).slice(0, 5) })
              }
              disabled={!codes.length}
            />
          </div>
          {[true, false].map((coal) => {
            const rows = codes.filter((c) => faction(c) === coal)
            return (
              !!rows.length && (
                <div key={String(coal)} className="b-contingent">
                  <div className="row eyebrow">
                    <CountryFlag size={14} />
                    {coal ? 'Альянсы' : 'Страны'} · {rows.length}
                  </div>
                  {rows.map((c) => (
                    <button key={c} className="row between" onClick={() => p.show(c, true)}>
                      <Actor p={p} code={c} />
                      <b className="num" title={display(k, r.value(p.m, c, k))}>
                        {abbreviated(r.value(p.m, c, k) ?? 0)}
                      </b>
                    </button>
                  ))}
                </div>
              )
            )
          })}
          {!codes.length && no}
        </>
      )}
    </div>
  )
}
export function Board() {
  const p = usePlayer()
  return (
    <aside className="board">
      <div className="b-tabs">
        {tabNames.map(([name, title]) => (
          <button key={name} aria-pressed={p.board === name} onClick={() => p.boardTo(name)}>
            {title}
          </button>
        ))}
        <Button
          tip="Скрыть сводку (I)"
          icon={ChevronsRight}
          size={16}
          onClick={() => {
            p.panel = false
            p.emit()
          }}
        />
      </div>
      <div className="b-scroll" key={p.board === 'detail' ? p.stateID : p.board}>
        {p.board === 'detail' ? <Detail p={p} /> : <Roster p={p} type={p.board} />}
      </div>
    </aside>
  )
}
