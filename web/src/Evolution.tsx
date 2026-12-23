import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Boxes, ChevronRight, Download, Film, GitFork, LoaderCircle, Users } from 'lucide-react'
import { Button, Field, Unit } from './common'
import { compact, dateLabel, fmt } from './data'
import { layout, type DesignKind, type DesignSeries, type FormationGroup } from './designData'
import { facts, statGroups } from './designStats'
import {
  countryHistory,
  findVersion,
  segments,
  kinds,
  type History,
  type Lineage,
  type Version,
  type EvolutionState,
} from './designTimeline'
import { msg } from './i18n'
import { usePlayer } from './player'
import type { ReportProps } from './report'
import './evolution.css'

const titles = { division: msg.divisions, tank: msg.tanks, air: msg.aircraft, ship: msg.ships }
const icons = { division: 'division', tank: 'tank', air: 'plane', ship: 'ship' } as const
const origin = {
  template: msg.historyTemplate,
  transfer: msg.historyTransfer,
  parent: msg.historyParent,
  model: msg.historyModel,
}
const date = (d: string) => dateLabel(d, 'numbers')
function download(report: History) {
  const blob = new Blob([JSON.stringify({ branches: [{ ...report, art: undefined }] })], {
    type: 'application/json',
  })
  const a = document.createElement('a')
  a.download = `evolution-${report.first}-${report.last}.json`
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function Grid({
  group,
  previous,
  art,
}: {
  group: FormationGroup
  previous?: FormationGroup | null
  art: Record<string, string>
}) {
  const { w, cells } = layout(group)
  if (!w || !cells.length) return null
  return (
    <div className="ev-grid" style={{ gridTemplateColumns: `repeat(${w},1fr)` }}>
      {cells.map(({ x, y, unit: c, visible }, i) => {
        const before = previous?.cells.find((t) => t.x === x && t.y === y)
        const changed = previous && before?.type !== c?.type
        const src = c && art['unit:' + c.type]
        const text = c?.label ?? msg.historyEmptySlot
        if (!visible) return <span key={i} />
        return (
          <i title={text} key={i} data-change={changed} data-filled={!!c}>
            {src ? <img alt={text} src={src} /> : c ? c.label.slice(0, 2) : '+'}
          </i>
        )
      })}
    </div>
  )
}
function Designer({ d, prior, art }: { d: Version; prior?: Version; art: Record<string, string> }) {
  const grid = d.formation?.grid
  const model = art['model:' + d.revision]
  const moduleIcon = (name: string) => art[`module:${(d.creator || d.tag).toLowerCase()}:${name}`]
  if (grid)
    return (
      <div
        className="ev-formation"
        style={{
          gridTemplateColumns: `${Math.max(1, layout(grid.line).w)}fr ${Math.max(1, layout(grid.support).w)}fr`,
        }}
      >
        {(['line', 'support', 'regimental'] as const).map(
          (k) => grid[k] && <Grid key={k} group={grid[k]} previous={prior?.formation?.grid?.[k]} art={art} />,
        )}
      </div>
    )
  if (!model && !d.slots?.length) return null
  return (
    <div className="ev-machine">
      {model && <img className="ev-model" src={model} alt={d.name} />}
      {d.slots?.length && (
        <div
          className="ev-grid"
          style={{ gridTemplateColumns: `repeat(${1 + Math.max(...d.slots.map((s) => s.col))},1fr)` }}
        >
          {d.slots.map((s) => {
            const icon = s.type && moduleIcon(s.type),
              before = prior?.slots?.find((t) => t.slot === s.slot)
            return (
              <i
                key={s.slot}
                data-change={!!before && before.type !== s.type}
                data-filled={!!s.type}
                style={{ gridRow: s.row + 1, gridColumn: s.col + 1 }}
                title={s.slotLabel + ' · ' + (s.label ?? msg.historyEmptySlot)}
              >
                {icon ? <img src={icon} alt={s.label ?? ''} /> : (s.label?.slice(0, 2) ?? '+')}
              </i>
            )
          })}
        </div>
      )}
    </div>
  )
}
function components(d: Version) {
  const parts = new Map<string, { name: string; value: string }>()
  for (const key of ['line', 'support'] as const)
    for (const u of d[key]) parts.set(key + ':' + u.type, { name: u.label, value: fmt(u.count) })
  const reg = new Map<string, { label: string; count: number }>()
  for (const u of d.formation?.grid?.regimental?.cells ?? [])
    reg.set(u.type, { label: u.label, count: (reg.get(u.type)?.count ?? 0) + 1 })
  for (const [type, u] of reg)
    parts.set('reg:' + type, { name: msg.historyRegimental + ' · ' + u.label, value: fmt(u.count) })
  for (const u of d.modules) parts.set('slot:' + u.slot, { name: u.slotLabel, value: u.label })
  for (const u of d.upgrades ?? []) parts.set('level:' + u.type, { name: u.label, value: fmt(u.level) })
  return parts
}
function Comparison({
  d,
  prior,
  report,
  deployed,
}: {
  d: Version
  prior?: Version
  report: History
  deployed: boolean
}) {
  const p = usePlayer(),
    stages = prior ? [prior, d] : [d]
  const series: DesignSeries = { ...d, stages }
  const groups = statGroups(series)
  const metrics =
    d.kind === 'division' && !d.combat ? [] : facts(series, deployed ? { ...d, shared: null } : d)
  if (deployed && d.transferred) metrics.push([msg.historyFieldTransfer, fmt(d.transferred)])
  if (d.fielded != null) metrics.unshift([msg.historyFielded, fmt(d.fielded)])
  const current = components(d),
    before = prior && components(prior)
  const rows = [...new Set([...current.keys(), ...(before?.keys() ?? [])])]
    .map((key) => {
      const a = before?.get(key),
        b = current.get(key)
      return {
        key,
        name: (b ?? a)!.name,
        from: a?.value,
        to: b?.value,
        changed: !!before && a?.value !== b?.value,
      }
    })
    .sort((a, b) => Number(b.changed) - Number(a.changed))
  return (
    <section className="ev-card">
      <div className="row between ev-head">
        <div>
          <h3>
            {d.name} <small>#{d.revision}</small>
          </h3>
          <div className="ev-notes">
            {[
              deployed ? prior && msg.historyFieldTransfer : d.link && origin[d.link],
              !deployed && d.sameLayout && msg.historySame,
              d.creator && d.creator !== d.tag && `${msg.historyCreator} · ${d.creator}`,
              !d.combat && d.kind === 'division' ? msg.historyDeployed : !d.substantial && msg.historyBrief,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
        <div className="row ev-dates">
          <button title={msg.historyFirst} onClick={() => p.jump(d.first)}>
            {date(d.from)} <ArrowUpRight size={13} />
          </button>
          {d.last !== d.first && (
            <>
              –
              <button title={msg.historyLast} onClick={() => p.jump(d.last)}>
                {date(d.to)} <ArrowUpRight size={13} />
              </button>
            </>
          )}
        </div>
      </div>
      <div className="ev-values">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <strong>{value}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <div className="ev-columns" data-single={!groups.length}>
        <section className="ev-parts">
          <Designer d={d} prior={prior} art={report.art ?? {}} />
          <div className="ev-label">{d.kind === 'division' ? msg.historyPart : msg.historyGear}</div>
          {rows.length ? (
            rows.map((r) => (
              <div className="ev-part" key={r.key}>
                <span>{r.name}</span>
                <b data-change={r.changed}>
                  {r.changed && (
                    <>
                      <del>{r.from ?? '—'}</del> <ChevronRight size={12} />
                    </>
                  )}
                  {r.to ?? '—'}
                </b>
              </div>
            ))
          ) : (
            <span className="muted">{msg.historyNoModules}</span>
          )}
          {!deployed && d.fieldPrevious && d.fieldPrevious !== d.previous && (
            <button className="ev-link" onClick={() => selectVersion(p, d.fieldPrevious!)}>
              {msg.historyFieldTransfer} · {fmt(d.transferred)} · #{report.versions[d.fieldPrevious].revision}{' '}
              <ArrowUpRight size={13} />
            </button>
          )}
        </section>
        {groups.length > 0 && (
          <table className="ev-stats">
            <thead>
              <tr>
                <th>{msg.historyDate}</th>
                {stages.map((v) => (
                  <th key={v.id}>
                    <button title={msg.historyFirst} onClick={() => p.jump(v.first)}>
                      {date(v.from)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.heading}>
                <tr>
                  <th colSpan={stages.length + 1}>{g.heading}</th>
                </tr>
                {g.rows.map((r) => (
                  <tr key={r.label}>
                    <td>{r.label}</td>
                    {r.values.map((value, i) => (
                      <td key={i} data-change={i > 0 && value !== r.values[i - 1]}>
                        {value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        )}
      </div>
      {report.detailed && (!d.effects || (d.kind === 'division' && !d.formation?.grid)) && (
        <p className="muted">{msg.historyMissing}</p>
      )}
    </section>
  )
}
function selectVersion(p: ReturnType<typeof usePlayer>, id: string) {
  p.design = id
  p.persist()
  p.emit()
}

function PathChart({
  report,
  chain,
  d,
  onChoose,
  featured,
}: {
  report: History
  chain: Lineage
  d: Version
  onChoose: (v: Version) => void
  featured: Set<string>
}) {
  const versions = chain.versions
  return (
    <section className="ev-chart" aria-label={msg.historyCalendar}>
      <div className="ev-bar ev-axis">
        <span>{msg.historyVersions}</span>
        <div>
          <span>{date(report.frames[0][1])}</span>
          <span>{date(report.frames.at(-1)![1])}</span>
        </div>
        <span>{d.kind === 'division' ? msg.historyFielded : 'IC'}</span>
      </div>
      {versions.map((v) => (
        <button
          key={v.id}
          className="ev-bar"
          aria-pressed={v.id === d.id}
          title={`${v.name} · ${date(v.from)} – ${date(v.to)}`}
          onClick={() => onChoose(v)}
        >
          <span>
            #{v.revision} {featured.has(v.id) && <Film size={12} aria-label={msg.historyFilm} />}
          </span>
          <div>
            {segments(report, v).map((s, i) => (
              <i key={i} style={{ left: `${s.left}%`, width: `${s.width}%` }} />
            ))}
          </div>
          <span>{d.kind === 'division' ? fmt(v.fielded) : v.ic ? `≈ ${compact(v.ic)}` : '—'}</span>
        </button>
      ))}
    </section>
  )
}
function Browser({
  report,
  code,
  select,
  evolution,
}: {
  report: History
  code: string
  select: (tag: string) => void
  evolution: EvolutionState
}) {
  const p = usePlayer()
  const [fieldMode, setFieldMode] = useState(false)
  const { countries, rows, paths, featured, filmCount } = useMemo(
    () => countryHistory(report, code, fieldMode),
    [report, code, fieldMode],
  )
  const [q, search] = useState(''),
    [leaf, setLeaf] = useState('')
  const active = report.versions[p.design]
  const kind =
    (active?.tag === code ? active.kind : kinds.find((k) => rows.some((v) => v.kind === k))) ?? 'division'
  const available = paths.filter((path) => path.versions[0].kind === kind)
  const deployed = fieldMode && kind === 'division'
  const visible = available.filter((path) => findVersion(path, q))
  const contains = (path: Lineage) => path.versions.some((v) => v.id === active?.id)
  const selected =
    visible.find((path) => path.id === leaf && contains(path)) ?? visible.find(contains) ?? visible[0]
  const d =
    selected &&
    (q
      ? findVersion(selected, q)
      : (selected.versions.find((v) => v.id === active?.id) ?? selected.versions.at(-1)!))
  useEffect(() => {
    if (d && p.design !== d.id) {
      p.design = d.id
      p.persist()
    }
  }, [d?.id, p])
  const previous = deployed ? d?.fieldPrevious : d?.previous
  const seats = Math.max(0, ...(report.players.seats[code] ?? []).map((s) => s[2]))
  const assignments = report.players.assignments.filter((player) =>
    player.spans.some(([, , tag]) => tag === code),
  )
  const [lobby, openLobby] = useState(false)
  function choose(path: Lineage) {
    setLeaf(path.id)
    selectVersion(p, findVersion(path, q)?.id ?? path.id)
  }
  function pickKind(k: DesignKind) {
    search('')
    setLeaf('')
    selectVersion(p, paths.find((path) => path.versions[0].kind === k)!.id)
  }
  return (
    <div className="ev">
      <div className="row between ev-top">
        <select aria-label={msg.historySelect} value={code} onChange={(e) => select(e.target.value)}>
          {[...countries].map((t) => (
            <option key={t} value={t}>
              {p.repo.name(t, p.s)} · {t}
            </option>
          ))}
        </select>
        <div className="row ev-summary">
          <span>
            {msg.historyAll} · {date(report.frames[0][1])} – {date(report.frames.at(-1)![1])}
          </span>
          <button
            className="ev-lobby"
            disabled={!assignments.length}
            title={msg.historySeatHelp}
            aria-expanded={lobby}
            onClick={() => openLobby(!lobby)}
          >
            <Users size={14} />
            {seats
              ? `${msg.historySeat} · ${seats}`
              : report.players.source === 'unknown'
                ? msg.historyUnknown
                : msg.historyOther}
            {assignments.length > 0 && <ChevronRight size={12} />}
          </button>
          <span title={msg.historyFilmHint}>
            <Film size={14} />
            {msg.historyFilm} · {filmCount}
          </span>
        </div>
        <div className="row">
          {!report.detailed && (
            <Button
              tip={msg.historyExplain}
              icon={evolution.busy ? LoaderCircle : Boxes}
              disabled={evolution.busy}
              onClick={() => evolution.load(true)}
            >
              {msg.historyDetails}
            </Button>
          )}
          {rows.length > 0 && (
            <a
              className="ctrl"
              title={msg.historyChart}
              download
              href={`${evolution.url}&chart=${encodeURIComponent(code)}&kind=${kind}&field=${Number(deployed)}`}
            >
              <Download size={16} /> SVG
            </a>
          )}
          <Button tip={msg.historyExport} icon={Download} onClick={() => download(report)}>
            JSON
          </Button>
        </div>
      </div>
      {lobby && (
        <section className="ev-players">
          {assignments.map(({ number, spans }) => (
            <div className="row" key={number}>
              <strong>№{number}</strong>
              {spans.map(([from, to, tag]) => (
                <button
                  key={from}
                  data-change={code === tag}
                  onClick={() => {
                    select(tag)
                    p.jump(from)
                  }}
                >
                  {p.repo.name(tag, p.s)} · {date(report.frames[from - report.first][1])} –{' '}
                  {date(report.frames[to - report.first][1])} <ArrowUpRight size={12} />
                </button>
              ))}
            </div>
          ))}
          <p className="muted">{msg.historySeatHelp}</p>
        </section>
      )}
      {evolution.busy && (
        <p role="status" className="muted">
          {msg.historyScanning}
        </p>
      )}
      {evolution.error && <p role="alert">{evolution.error}</p>}
      <div className="ev-kinds">
        {kinds.map((k) => {
          const count = rows.filter((v) => v.kind === k).length
          return (
            <button key={k} disabled={!count} aria-pressed={k === kind} onClick={() => pickKind(k)}>
              <Unit type={icons[k]} />
              {titles[k]}
              <small>{count}</small>
            </button>
          )
        })}
      </div>
      {!rows.length ? (
        <p className="muted">{msg.historyEmpty}</p>
      ) : (
        <div className="ev-layout">
          <aside className="ev-paths">
            {kind === 'division' && (
              <div className="switcher ev-switch">
                <button aria-pressed={!fieldMode} onClick={() => setFieldMode(false)}>
                  {msg.historyByCombat}
                </button>
                <button aria-pressed={fieldMode} onClick={() => setFieldMode(true)}>
                  {msg.historyByDeployment}
                </button>
              </div>
            )}
            <Field q={q} set={search} hint={msg.historySearch} />
            <div className="ev-path-list">
              {visible.map((path) => {
                const last = findVersion(path, q)!
                const total = path.versions.length
                return (
                  <button
                    key={path.id}
                    onClick={() => choose(path)}
                    aria-pressed={path.id === selected?.id}
                    title={last.name}
                  >
                    <span>
                      <b>{last.title}</b>
                      {path.featured && <Film size={14} aria-label={msg.historyFilm} />}
                    </span>
                    <span>
                      <small>
                        {total > 1 ? (
                          <>
                            <GitFork size={12} /> {total}
                          </>
                        ) : null}{' '}
                        #{last.revision}
                      </small>
                      <small>{date(last.from)}</small>
                    </span>
                  </button>
                )
              })}
              {!visible.length && <p className="muted">{msg.noMatches}</p>}
            </div>
          </aside>
          {d && (
            <div className="ev-content">
              <PathChart
                report={report}
                chain={selected}
                d={d}
                featured={featured}
                onChoose={(v) => {
                  search('')
                  setLeaf(selected.id)
                  selectVersion(p, v.id)
                }}
              />
              <Comparison
                d={d}
                prior={previous ? report.versions[previous] : undefined}
                deployed={deployed}
                report={report}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
export function Evolution({ code, select, evolution }: ReportProps & { evolution: EvolutionState }) {
  const { data, error, load } = evolution
  if (!data)
    return error ? (
      <p role="alert">
        {error}{' '}
        <button className="action" onClick={() => load()}>
          {msg.retry}
        </button>
      </p>
    ) : (
      <div className="ev-loading row" role="status">
        <LoaderCircle />
        {msg.historyLoading}
      </div>
    )
  return <Browser key={code + data.run} report={data} code={code} select={select} evolution={evolution} />
}
