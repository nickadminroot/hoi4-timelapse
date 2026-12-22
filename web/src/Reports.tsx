import { useEffect, useRef, useState, type ComponentType } from 'react'
import {
  ArrowLeft,
  CalendarRange,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Factory,
  Flag as FlagIcon,
  HeartCrack,
  Plane,
  Swords,
  Users,
  Warehouse,
} from 'lucide-react'
import { dateLabel, faction, fmt, locate, matches } from './data'
import { actors, type Player, type Tab, usePlayer } from './player'
import type { ReportProps } from './report'
import { Actor, Button, Field, SelectActor } from './common'
import { First } from './Board'
import { Dashboard } from './Dashboard'
import { Companies } from './Companies'
import { Stock, Bureau } from './Bureau'
import { Attrition, Battles } from './Attrition'
import { Economy } from './Economy'
import { Sky } from './Sky'
import './reports.css'

const tabs: Record<Tab, [string, typeof Warehouse, ComponentType<ReportProps>]> = {
  overview: ['Обзор', ChartNoAxesCombined, ({ code }) => <Dashboard place="report" codes={[code]} />],
  units: ['Состав', Users, Companies],
  sky: ['Авиация', Plane, Sky],
  economy: ['Экономика', Factory, Economy],
  stock: ['Склады', Warehouse, Stock],
  losses: ['Потери', HeartCrack, Attrition],
  battles: ['Бои', Swords, Battles],
  bureau: ['Страна', FlagIcon, Bureau],
}
function Since({ p }: { p: Player }) {
  const frames = p.repo.meta.frames,
    start = p.runFirst,
    end = p.i + 1
  const quick = (days: number) => {
    p.since = Math.max(start, locate(p.repo.clock, p.m.clock - days * 24) + 1)
    p.emit()
  }
  return (
    <div className="periods row">
      <CalendarRange size={16} />
      <span>С</span>
      <label className="row">
        {dateLabel(frames[p.since - 1].date, 'short')}
        <ChevronDown size={14} />
        <select
          aria-label="Начало периода"
          value={p.since}
          onChange={(e) => {
            p.since = Number(e.target.value)
            p.emit()
          }}
        >
          {frames.slice(start - 1, end).map((s) => (
            <option key={s.frame} value={s.frame}>
              {dateLabel(s.date, 'short')} · {s.date.slice(11)} · №{s.frame}
            </option>
          ))}
        </select>
      </label>
      <span>по {dateLabel(p.date, 'short')}</span>
      <div className="period-actions row">
        <button onClick={() => quick(7)}>7 дн.</button>
        <button onClick={() => quick(30)}>30 дн.</button>
        <button onClick={() => quick(90)}>90 дн.</button>
        <button onClick={() => quick(Infinity)}>Всё</button>
      </div>
    </div>
  )
}
function Countries({ p, code, pick }: { p: Player; code: string; pick: (k: string) => void }) {
  const [q, set] = useState('')
  const rows = actors(p.repo, p.m, true).filter((k) => matches(p.repo.name(k, p.s) + ' ' + k, q))
  const members = faction(code) ? rows.filter((k) => p.s.data.nations[k]?.[0] === code) : []
  return (
    <aside className="r-countries">
      <Field q={q} set={set} hint="Страна или альянс" />
      <div className="r-list">
        {[
          ['Альянсы', rows.filter(faction)],
          ['В альянсе', members],
          ['Страны', rows.filter((k) => !faction(k) && !members.includes(k))],
        ].map(
          ([name, list]) =>
            !!list.length && (
              <div key={String(name)}>
                <div className="eyebrow">
                  {name} · {list.length}
                </div>
                {(list as string[]).map((k) => (
                  <button className="row" key={k} onClick={() => pick(k)} aria-pressed={code === k}>
                    <Actor p={p} code={k} />
                    <small>{k}</small>
                  </button>
                ))}
              </div>
            ),
        )}
        {!rows.length && <p className="muted">Нет совпадений</p>}
      </div>
    </aside>
  )
}
export function Reports() {
  const p = usePlayer(),
    sel = p.sel,
    s = p.s,
    r = p.repo,
    area = sel.kind === 'province',
    front = sel.kind === 'front',
    local = area || front || sel.kind === 'garrison'
  const codes = p.codes(),
    code = area ? '' : codes.includes(p.side) ? p.side : codes[0] || ''
  const valid = (k: Tab) =>
    k === 'units' || (!local && (k !== 'bureau' || !faction(code))) || (area && k === 'battles')
  const tab = valid(p.tab) ? p.tab : 'units',
    Body = tabs[tab][2]
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    scroll.current?.scrollTo(0, 0)
  }, [tab, code, p.stateID])
  const pick = (k: string) =>
    p.report(local || (tab === 'bureau' && faction(k)) ? 'overview' : tab, k, { kind: 'country', code: k })
  const props: ReportProps = {
    repo: r,
    s,
    code,
    radius: r.radius,
    start: p.since,
    front: p.front?.id,
    district: sel.kind === 'garrison' ? sel.district : undefined,
    province: area ? sel.id : undefined,
    go: (id, i) => {
      if (!r.prov[id]) {
        p.message('Нет координат провинции №' + id)
        return
      }
      if (i) p.jump(i)
      p.select({ kind: 'province', id }, true)
    },
    select: pick,
    plot: (k) => p.plot(k, local ? p.subject() : { kind: 'world', codes: [code] }),
    route: (kind, id) => void p.route(kind, id),
    jump: (i) => p.jump(i),
  }
  return (
    <div className="reports">
      <Countries p={p} code={local ? '' : code} pick={pick} />
      <div className="r-main">
        <div className="r-top">
          <div className="row between r-heading">
            <div className="row">
              <Button
                tip="Вернуться к карте"
                icon={ArrowLeft}
                className="box"
                onClick={() => p.open('map')}
              />
              <div>
                <div className="eyebrow">
                  {front
                    ? 'Фронт ' + sel.track
                    : area
                      ? 'Провинция №' + sel.id
                      : local
                        ? 'Гарнизон'
                        : faction(code)
                          ? 'Альянс'
                          : 'Страна · ' + code}
                </div>
                <h2 className="ellipsis">
                  {local ? p.title() : <Actor p={p} code={code} compact={false} dim={31} />}
                </h2>
              </div>
            </div>
            <div className="row r-tools">
              <SelectActor label="Сменить страну" onSelect={pick} />
              {!area && (
                <Button tip="Показать график" icon={ChartNoAxesCombined} onClick={() => p.plot('soldiers')} />
              )}
              <Button tip="Найти на карте" icon={Crosshair} onClick={() => p.select(sel, true)} />
            </div>
          </div>
          {local && (
            <div className="r-scope row">
              {front && (
                <div className="switcher">
                  {codes.map((k) => (
                    <button
                      key={k}
                      aria-pressed={code === k}
                      onClick={() => {
                        p.side = k
                        p.emit()
                      }}
                    >
                      <Actor p={p} code={k} />
                    </button>
                  ))}
                </div>
              )}
              {sel.kind === 'garrison' && <Actor p={p} code={code} />}
              {!area && (
                <span className="muted">
                  {front ? 'На фронте' : 'Вне фронта'} · {fmt(r.radius)} км
                </span>
              )}
              {!!codes[0] && (
                <button className="action quiet" onClick={() => pick(code || codes[0])}>
                  {faction(code) ? 'Весь альянс' : 'Вся страна'} <ChevronRight size={14} />
                </button>
              )}
            </div>
          )}
          <div className="r-tabs">
            {(Object.keys(tabs) as Tab[]).filter(valid).map((k) => {
              const [name, Icon] = tabs[k]
              return (
                <button
                  key={k}
                  aria-pressed={k === tab}
                  onClick={() => {
                    p.tab = k
                    p.emit()
                  }}
                >
                  <Icon size={16} />
                  {name}
                </button>
              )
            })}
          </div>
        </div>
        <div className="r-body" ref={scroll}>
          <div className="r-context">
            <div className="row between r-stamp">
              {['economy', 'losses', 'sky'].includes(tab) ? (
                <Since p={p} />
              ) : (
                <span>
                  {dateLabel(p.date)} · {p.date.slice(11)}
                </span>
              )}
              <span className="mono">Сейв {p.i + 1}</span>
            </div>
            {front && !p.front ? (
              <First track={sel.track} p={p} />
            ) : !local && !r.series.values[code]?.[p.i] ? (
              <p className="muted">В этом сейве нет данных по выбранной стороне.</p>
            ) : (
              <Body {...props} />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
