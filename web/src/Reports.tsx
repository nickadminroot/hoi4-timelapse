import { msg } from './i18n'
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
  GitFork,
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
import { Evolution } from './Evolution'
import { useEvolution, type EvolutionState, type History } from './designTimeline'
import './reports.css'

const tabs: Record<
  Tab,
  [string, typeof Warehouse, ComponentType<ReportProps & { evolution: EvolutionState }>]
> = {
  overview: [
    msg.mapLayersOverview,
    ChartNoAxesCombined,
    ({ code }) => <Dashboard place="report" codes={[code]} />,
  ],
  units: [msg.unitRoster, Users, Companies],
  evolution: [msg.evolution, GitFork, Evolution],
  sky: [msg.airForce, Plane, Sky],
  economy: [msg.bureauEconomy, Factory, Economy],
  stock: [msg.stockpiles, Warehouse, Stock],
  losses: [msg.losses, HeartCrack, Attrition],
  battles: [msg.battles, Swords, Battles],
  bureau: [msg.country, FlagIcon, Bureau],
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
      <span>{msg.periodFrom}</span>
      <label className="row">
        {dateLabel(frames[p.since - 1].date, 'short')}
        <ChevronDown size={14} />
        <select
          aria-label={msg.startOfPeriod}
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
      <span>
        {msg.reportsTo}
        {dateLabel(p.date, 'short')}
      </span>
      <div className="period-actions row">
        <button onClick={() => quick(7)}>{msg.reportsPeriod7D}</button>
        <button onClick={() => quick(30)}>{msg.period30D}</button>
        <button onClick={() => quick(90)}>{msg.period90D}</button>
        <button onClick={() => quick(Infinity)}>{msg.reportsAll}</button>
      </div>
    </div>
  )
}
function Countries({
  p,
  code,
  pick,
  history,
}: {
  p: Player
  code: string
  pick: (k: string) => void
  history?: History
}) {
  const [q, set] = useState('')
  const players = Object.keys(history?.players.periods ?? {})
  const all = history
    ? [...new Set([...players, ...Object.values(history.versions).map((d) => d.tag)])].sort((a, b) =>
        p.repo.name(a, p.s).localeCompare(p.repo.name(b, p.s)),
      )
    : actors(p.repo, p.m, true)
  const rows = all.filter((k) => matches(p.repo.name(k, p.s) + ' ' + k, q))
  const members = faction(code) ? rows.filter((k) => p.s.data.nations[k]?.[0] === code) : []
  return (
    <aside className="r-countries">
      <Field q={q} set={set} hint={history ? msg.country : msg.countryOrFaction} />
      <div className="r-list">
        {[
          [msg.lobbyCountries, rows.filter((k) => players.includes(k))],
          [msg.factions, rows.filter(faction)],
          [msg.inFaction, members],
          [msg.countries, rows.filter((k) => !faction(k) && !members.includes(k) && !players.includes(k))],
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
        {!rows.length && <p className="muted">{msg.noMatches}</p>}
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
    k === 'units' ||
    k === 'evolution' ||
    (!local && (k !== 'bureau' || !faction(code))) ||
    (area && k === 'battles')
  const tab = valid(p.tab) ? p.tab : 'units',
    Body = tabs[tab][2]
  const evolution = useEvolution(p, tab === 'evolution')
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
        p.message(msg.noCoordinatesForProvince + id)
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
      <Countries p={p} code={local ? '' : code} pick={pick} history={evolution.data} />
      <div className="r-main">
        <div className="r-top">
          <div className="row between r-heading">
            <div className="row">
              <Button tip={msg.backToMap} icon={ArrowLeft} className="box" onClick={() => p.open('map')} />
              <div>
                <div className="eyebrow">
                  {front
                    ? msg.front + sel.track
                    : area
                      ? msg.reportsProvince + sel.id
                      : local
                        ? msg.boardGarrison
                        : faction(code)
                          ? msg.faction
                          : msg.reportsCountry + code}
                </div>
                <h2 className="ellipsis">
                  {local ? p.title() : <Actor p={p} code={code} compact={false} dim={31} />}
                </h2>
              </div>
            </div>
            <div className="row r-tools">
              {tab !== 'evolution' && <SelectActor label={msg.changeCountry} onSelect={pick} />}
              {!area && (
                <Button tip={msg.showChart} icon={ChartNoAxesCombined} onClick={() => p.plot('soldiers')} />
              )}
              <Button tip={msg.findOnMap} icon={Crosshair} onClick={() => p.select(sel, true)} />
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
                  {front ? msg.atTheFront : msg.offFront} · {fmt(r.radius)}
                  {msg.km}
                </span>
              )}
              {!!codes[0] && (
                <button className="action quiet" onClick={() => pick(code || codes[0])}>
                  {faction(code) ? msg.entireFaction : msg.entireCountry} <ChevronRight size={14} />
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
                    if (k === 'evolution' && (local || !code || faction(code))) {
                      const tag =
                        codes.find((t) => t && !faction(t)) || actors(r, p.m, true).find((t) => !faction(t))
                      if (tag) p.report(k, tag, { kind: 'country', code: tag })
                      return
                    }
                    p.tab = k
                    p.persist()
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
            {tab !== 'evolution' && (
              <div className="row between r-stamp">
                {['economy', 'losses', 'sky'].includes(tab) ? (
                  <Since p={p} />
                ) : (
                  <span>
                    {dateLabel(p.date)} · {p.date.slice(11)}
                  </span>
                )}
                <span className="mono">
                  {msg.reportsSave}
                  {p.i + 1}
                </span>
              </div>
            )}
            {front && !p.front ? (
              <First track={sel.track} p={p} />
            ) : tab !== 'evolution' && !local && !r.series.values[code]?.[p.i] ? (
              <p className="muted">{msg.noDataForTheSelectedSide}</p>
            ) : (
              <Body {...props} evolution={evolution} />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
