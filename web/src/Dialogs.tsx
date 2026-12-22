import { msg } from './i18n'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  CircleHelp,
  CornerDownLeft,
  Crosshair,
  FlagTriangleRight,
  Landmark,
  LibraryBig,
  MapPin,
  Search,
  Settings2,
  ShieldHalf,
  Swords,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react'
import { LanguageSelect } from './LanguageSelect'
import { saveParams, dateLabel, faction, fmt, matches, norm, type Selection } from './data'
import { Button, Actor, Field, short } from './common'
import { actors, usePlayer, type Player } from './player'
import { Theme } from './World'
import { Layers } from './MapLayers'
import { DownloadLink } from './Timeline'
import { metric } from './metrics'
import { CampSettings } from './CampSettings'
import './dialogs.css'

export function Dialog({
  title,
  icon: Icon,
  close,
  children,
  style,
  tools,
}: {
  title: string
  icon: LucideIcon
  close?: () => void
  children: ReactNode
  style: string
  tools?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!,
      before = document.activeElement
    if (!el.contains(before)) el.focus()
    function key(e: KeyboardEvent) {
      if (e.code !== 'Tab') return
      const items = Array.from(
        el.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select,textarea,summary,[tabindex="0"]',
        ),
      ).filter((t) => t.getClientRects().length)
      const i = items.indexOf(document.activeElement as HTMLElement)
      if ((e.shiftKey && i <= 0) || (!e.shiftKey && (i === -1 || i === items.length - 1))) {
        e.preventDefault()
        items[e.shiftKey ? items.length - 1 : 0]?.focus()
      }
    }
    el.addEventListener('keydown', key)
    return () => {
      el.removeEventListener('keydown', key)
      if (before instanceof HTMLElement && before.isConnected && !el.contains(before)) before.focus()
    }
  }, [])
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      className={'dialog ' + style}
      ref={ref}
    >
      <header className="row between">
        <h2 className="row">
          <Icon size={19} />
          {title}
        </h2>
        <div className="row">
          {tools}
          {close && <Button icon={X} tip={msg.closeWindow} onClick={close} />}
        </div>
      </header>
      {children}
    </div>
  )
}
function FramePicker({ p, close }: { p: Player; close: () => void }) {
  const r = p.repo,
    frames = r.meta.frames,
    [q, search] = useState(''),
    [filter, year] = useState(''),
    [active, point] = useState(p.closest + 1)
  const chosen = frames[active - 1],
    list = useRef<HTMLDivElement>(null),
    years = Array.from(new Set(frames.map((s) => s.date.slice(0, 4))))
  const rows = useMemo(
    () =>
      frames.filter(
        (x) =>
          (!filter || x.date.startsWith(filter)) &&
          (!q.trim() ||
            matches(
              [x.date, dateLabel(x.date), dateLabel(x.date, 'numbers'), x.source, x.sha256].join(' '),
              q,
            ) ||
            String(x.frame) === q.replace(/^[#№]/, '')),
      ),
    [frames, q, filter],
  )
  const focus = () => {
    const index = Number(q.replace(/^[#№]/, ''))
    if (rows.length) point(rows.find((z) => z.frame === index)?.frame || rows[0].frame)
  }
  useEffect(() => {
    if (q || filter) focus()
  }, [q, filter])
  useLayoutEffect(() => {
    const el = list.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    if (el) el.scrollIntoView({ block: 'center' })
  }, [q, filter])
  const go = (num: number) => {
    p.jump(num)
    close()
  }
  return (
    <>
      <div className="row d-tabs">
        <div className="switcher">
          <button aria-pressed={!filter} onClick={() => year('')}>
            {msg.all}
          </button>
          {years.map((y) => (
            <button key={y} aria-pressed={y === filter} onClick={() => year(y)}>
              {y}
            </button>
          ))}
        </div>
        <span className="muted">
          {rows.length}
          {msg.of}
          {frames.length}
        </span>
      </div>
      <div
        className="d-filter"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && rows.length) go(active)
        }}
      >
        <Field auto q={q} set={search} hint={msg.numberDateFileNameOrSha} />
      </div>
      <div className="save-titles">
        <span>№</span>
        <span>{msg.saveDate}</span>
        <span>{msg.step}</span>
        <span>{msg.fronts}</span>
      </div>
      <div className="save-list" ref={list}>
        {rows.map(({ frame, date, run, fronts, delta_hours }, i) => {
          const h = delta_hours || 0
          return (
            <div className="save-item" key={frame}>
              {r.c.runs > 1 && rows[i - 1]?.run !== run && (
                <div className="run-sep eyebrow">
                  {msg.branch}
                  {run}
                </div>
              )}
              <button
                className="save-row"
                onClick={() => point(frame)}
                onDoubleClick={() => go(frame)}
                aria-pressed={frame === active}
              >
                <span>{frame}</span>
                <span>
                  <b>{dateLabel(date, 'short')}</b>
                  <small>{date.slice(11)}</small>
                </span>
                <span>{!h || h < 0 ? '—' : h < 24 ? msg.stepHours(h) : msg.stepDays(fmt(h / 24, 2))}</span>
                <span>{fronts}</span>
                <span>{frame === p.closest + 1 ? msg.dialogsNow : ''}</span>
              </button>
              <DownloadLink p={p} frame={frame} compact />
            </div>
          )
        })}
        {!rows.length && <p className="empty-result">{msg.noMatchingSaves}</p>}
      </div>
      <div className="save-info">
        <div className="row between">
          <div>
            <h3>
              {dateLabel(chosen.date)} <span className="muted">{chosen.date.slice(11)}</span>
            </h3>
            <p className="subtext">
              {chosen.source} · {fmt(chosen.bytes / 1048576, 1)}
              {msg.mb}
            </p>
          </div>
          <button className="action primary" onClick={() => go(active)}>
            {msg.goToSave}
            {active}
            <CornerDownLeft size={14} />
          </button>
        </div>
        <div className="sum mono" title={msg.originalFileSha256}>
          {chosen.sha256}
        </div>
      </div>
    </>
  )
}
function Notes({ p }: { p: Player }) {
  const frame = p.closest + 1,
    ex = p.bookmarks.find((m) => m.frame === frame),
    [note, write] = useState(ex?.note || '')
  return (
    <div className="d-body">
      <form
        className="d-note"
        onSubmit={(e) => {
          e.preventDefault()
          p.remember(note)
        }}
      >
        <b className="row">
          <Bookmark size={17} />
          {dateLabel(p.stamp.date)} · {p.stamp.date.slice(11)} <span className="dim">№{frame}</span>
        </b>
        <input
          type="text"
          autoFocus
          placeholder={msg.note + p.title()}
          aria-label={msg.noteForThisSave}
          value={note}
          maxLength={260}
          onChange={(e) => write(e.target.value)}
        />
        <div className="row between">
          <p className="subtext">{msg.thisBrowserWillRememberTheSave}</p>
          <button className="action primary">
            <Check size={15} />
            {ex ? msg.update : msg.bookmark}
          </button>
        </div>
      </form>
      <div className="eyebrow d-line">
        {msg.myBookmarks}
        {p.bookmarks.length}
      </div>
      {p.bookmarks.map((b) => (
        <div key={b.frame} className="d-book row">
          <button onClick={() => p.restore(b)}>
            <b>{b.note}</b>
            <small>
              {dateLabel(p.repo.meta.frames[b.frame - 1].date)} · №{b.frame}
            </small>
          </button>
          <DownloadLink p={p} frame={b.frame} compact />
          <Button
            tip={msg.deleteBookmark}
            icon={Trash2}
            size={16}
            onClick={() => {
              p.removeBookmark(b.frame)
              if (b.frame === frame) write('')
            }}
          />
        </div>
      ))}
      {!p.bookmarks.length && <p className="subtext">{msg.bookmarksWillAppearHereOnThe}</p>}
    </div>
  )
}

type Result = {
  group: string
  title: string
  sub: string
  sel?: Selection
  field?: string
  icon?: LucideIcon
  words: string
}
function candidates(p: Player) {
  const items: Result[] = [],
    r = p.repo
  for (const f of p.s.data.fronts) {
    const title = r.title(f, p.s),
      sub = [f.a, f.b].map((k) => short(r.name(k, p.s))).join(' × ')
    items.push({
      group: msg.fronts,
      title,
      sub: `№${f.track} · ${sub}`,
      sel: { kind: 'front', track: f.track },
      icon: Swords,
      words: msg.frontSearch(f.track, f.a, f.b),
    })
  }
  for (const code of actors(r, p.m, true))
    items.push({
      group: faction(code) ? msg.factions : msg.countries,
      title: short(r.name(code, p.s)),
      sub: code,
      sel: { kind: 'country', code },
      words: r.name(code, p.s),
    })
  for (const id of r.cities) {
    const pr = r.prov[id],
      tag = r.codes[p.s.controller[id]],
      where = r.state(pr[3])
    items.push({
      group: msg.cities,
      title: r.city(id),
      sub: `${where} · #${id}`,
      sel: { kind: 'province', id },
      icon: MapPin,
      words: tag,
    })
  }
  const byState = new Map<number, number>()
  for (const [id, , , state] of r.atlas.provinces)
    if (state && !byState.has(state)) byState.set(state, r.stateCities[state]?.[0] || id)
  for (const [state, id] of byState) {
    items.push({
      group: msg.states,
      title: r.state(state),
      sub: msg.stateId(state),
      sel: { kind: 'province', id },
      icon: Landmark,
      words: '',
    })
  }
  for (const k of [...r.series.fields, ...r.losses.keys]) {
    const m = metric(k)
    items.push({
      title: m.name,
      sub: m.group,
      group: msg.dialogsCharts,
      field: k,
      words: k,
      icon: ChartNoAxesCombined,
    })
  }
  return items
}
function Finder({ p }: { p: Player }) {
  const r = p.repo,
    [q, search] = useState(''),
    [focus, point] = useState(0),
    list = useRef<HTMLDivElement>(null),
    needle = norm(q.trim())
  const raw = useMemo(() => candidates(p), [p, p.s])
  const all = useMemo(() => {
    const results = raw.filter(
      (item) => !needle || matches([item.title, item.sub, item.words].join(' '), needle),
    )
    const id = Number(needle.replace(/^#/, '').trim()),
      pr = r.prov[id]
    if (needle) {
      const score = (it: Result) =>
        norm(it.title) === needle || norm(it.sub) === needle
          ? 4
          : norm(it.title).startsWith(needle)
            ? 3
            : matches(it.title, needle)
              ? 2
              : 1
      results.sort((a, b) => score(b) - score(a))
    }
    if (id && pr)
      results.unshift({
        group: msg.provinces,
        title: r.city(id),
        sub: msg.dialogsProvince(id),
        sel: { kind: 'province', id },
        words: '',
        icon: Crosshair,
      })
    return results.slice(0, 150)
  }, [r, raw, needle])
  function go(v: Result) {
    if (v.sel) p.select(v.sel, true)
    else if (v.field) {
      const codes = p.codes()
      p.plot(v.field, { kind: 'world', codes: codes.length ? codes : p.compare })
    }
  }
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [focus, q])
  return (
    <>
      <div
        className="d-filter"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && all[focus]) go(all[focus])
          if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
            e.preventDefault()
            point(all.length ? (focus + (e.key === 'ArrowUp' ? -1 : 1) + all.length) % all.length : 0)
          }
        }}
      >
        <Field
          q={q}
          set={(v) => {
            search(v)
            point(0)
          }}
          auto
          hint={msg.countryTagFrontCityProvinceOr}
        />
      </div>
      <div ref={list} role="listbox" className="d-finder">
        {all.map(({ group, title, sub, sel, icon: Icon }, i) => (
          <div key={i}>
            {all[i - 1]?.group !== group && <div className="eyebrow">{group}</div>}
            <button aria-selected={i === focus} role="option" onClick={() => go(all[i])} className="row">
              {Icon && <Icon size={17} />}
              {sel?.kind === 'country' ? <Actor p={p} code={sel.code} /> : <span>{title}</span>}
              <small className="ellipsis">{sub}</small>
              <ChevronRight size={14} />
            </button>
          </div>
        ))}
        {!all.length && <p className="empty-result">{msg.dialogsNoMatchesOnThisDate}</p>}
      </div>
      <footer className="row">
        <kbd>
          <ArrowUp size={12} />
        </kbd>
        <kbd>
          <ArrowDown size={12} />
        </kbd>{' '}
        {msg.select}
        <kbd>Enter</kbd>
        {msg.open}
        <kbd>Esc</kbd>
        {msg.close}
      </footer>
    </>
  )
}
export const landLabels: Record<string, string> = {
  both: msg.sameLandmassAndContinent,
  landmass: msg.sameLandmass,
  continent: msg.sameContinent,
}
function Settings({ p }: { p: Player }) {
  const r = p.repo,
    c = r.c,
    [km, set] = useState(String(r.radius)),
    a = [...p.s.garrisons.values()].reduce((n, g) => n + g.n.divisions, 0)
  function update(n: number) {
    set(String(n))
    p.radius(n)
  }
  return (
    <div className="d-body settings">
      <div className="row between language-row">
        <div className="eyebrow">{msg.language}</div>
        <LanguageSelect
          beforeChange={() => {
            saveParams(p.params())
            history.replaceState({ resume: 'settings' }, '')
          }}
        />
      </div>
      <div className="row between">
        <div className="eyebrow">{msg.mapStyle}</div>
        <Theme p={p} />
      </div>
      {p.repo.labels.fallback && <p className="subtext">{msg.savedLanguage}</p>}
      <Layers p={p} />
      <div className="d-line row between">
        <h3 className="row">
          <ShieldHalf size={18} />
          {msg.divisionAssignment}
        </h3>
        <button className="icon-link" onClick={() => update(1000)}>
          {msg.reset}
        </button>
      </div>
      <p className="subtext">{msg.radiusHint}</p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          update(+km)
        }}
      >
        <input
          type="range"
          aria-label={msg.assignmentRadius}
          min={1}
          max={Math.max(3000, Math.min(50000, +km || 0))}
          step="1"
          value={km}
          onChange={(e) => set(e.target.value)}
        />
        <input
          type="number"
          aria-label={msg.limitInGameKilometres}
          min={1}
          max={50000}
          required
          value={km}
          onChange={(e) => set(e.target.value)}
        />{' '}
        {msg.dialogsKm}{' '}
        <button disabled={r.radius === +km} className="action">
          {msg.apply}
        </button>
      </form>
      <div className="radius-value">
        <b>
          {fmt(r.radius)}
          {msg.km}
        </b>
        <span>
          {msg.dialogsOffFront}
          <b>{fmt(a)}</b>
          {msg.dialogsDiv}
        </span>
        <span>
          {fmt(p.s.garrisons.size)}
          {msg.groups}
        </span>
      </div>
      <h3 className="d-line">{msg.recordingRules}</h3>
      <dl>
        <dt>{msg.land}</dt>
        <dd>{landLabels[c.land]}</dd>
        <dt>{msg.mapScale}</dt>
        <dd>
          {fmt(c.scale, 4)}
          {msg.kilometresPerPixel}
        </dd>
        <dt>{msg.maxPocketArea}</dt>
        <dd>
          {fmt(c.pocketArea)}
          {msg.squareKilometres}
        </dd>
        <dt>{msg.toMainLine}</dt>
        <dd>
          {fmt(c.pocketDistance)}
          {msg.km}
        </dd>
      </dl>
      <p className="subtext">{msg.thresholdHint}</p>
      <button className="action quiet" onClick={() => p.popup('library')}>
        <LibraryBig size={15} />
        {msg.libraryAndGameFiles}
      </button>
    </div>
  )
}
const hotkeys = [
  [msg.space, msg.playOrPause],
  ['← →', msg.previousAndNextSave],
  ['Home End', msg.firstAndLastSave],
  ['[ ]', msg.speed],
  ['1 2 3 4', msg.mapChartsEventsAndDossier],
  ['/', msg.search],
  ['G', msg.allSavesAndDownloads],
  ['B', msg.bookmarks],
  ['I', msg.sidePanel],
  ['T', msg.mapStyle],
  ['F', msg.hideInterface],
  ['H 0', msg.europeAndWorld],
  ['− +', msg.mapScale],
  ['Esc', msg.backOrClose],
  ['?', msg.help],
]
function Help({ p }: { p: Player }) {
  const [show, tab] = useState(0)
  return (
    <div className="d-body">
      <div className="switcher">
        {[msg.controls, msg.replay, msg.fronts, msg.data].map((s, i) => (
          <button key={i} onClick={() => tab(i)} aria-pressed={show === i}>
            {s}
          </button>
        ))}
      </div>
      {show === 0 ? (
        <div className="d-help">
          {hotkeys.map(([combo, title]) => (
            <div className="row between" key={combo}>
              <span>{title}</span>
              <div className="row">
                {combo.split(' ').map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="d-text">
          {show === 1 ? (
            <>
              <h3>{msg.oneTimeline}</h3>
              <p>{msg.timelineHelp}</p>
              <h3>{msg.betweenSaves}</h3>
              <p>{msg.interpolationHelp}</p>
              <h3>{msg.mapAndCharts}</h3>
              <p>{msg.mapHelp}</p>
              <p>{msg.chartPanelHelp}</p>
              <p>{msg.stockHelp}</p>
              <p>{msg.chartWindowHelp}</p>
            </>
          ) : show === 2 ? (
            <>
              <h3>{msg.frontLine}</h3>
              <p>{msg.frontHelp}</p>
              <h3>{msg.pocketsAndCoastlines}</h3>
              <p>
                {msg.pocketLimits}
                {fmt(p.repo.c.pocketArea)}
                {msg.pocketDistance}
                {fmt(p.repo.c.pocketDistance)}
                {msg.inspectSections}
              </p>
              <h3>{msg.mapLabels}</h3>
              <p>{msg.mapLabelsHelp}</p>
              <h3>{msg.divisionsAndAirWings}</h3>
              <p>
                {msg.assignmentHelp} {fmt(p.repo.radius)}
                {msg.airAssignmentHelp}
              </p>
              <button className="action" onClick={() => p.popup('settings')}>
                {msg.assignmentSettings}
              </button>
            </>
          ) : (
            <>
              <h3>{msg.readingTheNumbers}</h3>
              <p>{msg.metricsHelp}</p>
              <h3>{msg.capacityAndProduction}</h3>
              <p>{msg.productionHelp}</p>
              <h3>{msg.verificationAndSharing}</h3>
              <p>{msg.verificationHelp}</p>
              <button className="action" onClick={() => p.popup('library')}>
                {msg.openProfiles}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
export function Dialogs() {
  const p = usePlayer(),
    close = () => p.popup(''),
    id = p.modal
  const views: Record<string, [string, LucideIcon, ReactNode]> = {
    search: [msg.quickSearch, Search, <Finder p={p} />],
    calendar: [msg.saves, CalendarDays, <FramePicker p={p} close={close} />],
    bookmark: [msg.bookmarks, Bookmark, <Notes p={p} />],
    camps: [msg.factions, FlagTriangleRight, <CampSettings p={p} />],
    settings: [msg.playerPreferences, Settings2, <Settings p={p} />],
    help: [msg.help, CircleHelp, <Help p={p} />],
  }
  if (!views[id]) return null
  const [title, icon, body] = views[id]
  return (
    <div
      className="cover"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <Dialog title={title} style={'d-' + id} close={close} icon={icon}>
        {body}
      </Dialog>
    </div>
  )
}
