import { diagnostic } from './i18n/diagnostics'
import { msg, decimal, language } from './i18n'
import { LanguageSelect } from './LanguageSelect'
import type { Player } from './player'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BadgeCheck,
  BookCopy,
  Boxes,
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  FileSearch,
  FolderInput,
  Images,
  Layers,
  LibraryBig,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react'
import {
  api,
  saveParams,
  getLibrary,
  playable,
  dateLabel,
  fmt,
  matches,
  request,
  type Campaign,
  type Job,
  type Layer,
  type Library as Listing,
  type Profile,
} from './data'
import { readLocal, writeLocal } from './player'
import { Button, Field } from './common'
import { Dialog, landLabels } from './Dialogs'
import './library.css'

type Config = Profile & { pocketArea: number; pocketDistance: number }
type Form = Config & { source: string; title: string }
type Preset = Config & { name: string }
type Source = { layer: number; source: string; line: number }
type Value = number | number[] | null | undefined
type Rule = Source & {
  value?: Value
  base?: Value
  cost?: Value
  base_cost?: Value
  cost_kind?: string
  cost_source?: Source
  stats?: Record<string, number>
  resources?: Record<string, number>
}
type Bundle = {
  layers: (Layer & { supported_version?: string })[]
  fingerprint: string
  warnings: string[]
  defines: Record<string, Rule>
  equipment: Record<string, Rule>
}
type Mod = {
  id: string
  name: string
  version: string
  supported_version: string
  path: string
}
type View = 'list' | 'import' | 'profile' | 'archive'
type StorageInfo = {
  bytes: number
  sourceBytes: number | null
  profileBytes?: number
  canCompress: boolean
  shared: boolean
  matches: boolean
}
const fileSize = (bytes: number) =>
  bytes >= 2 ** 30
    ? `${fmt(bytes / 2 ** 30, 2)} ${msg.gibibytes}`
    : `${fmt(bytes / 2 ** 20, 1)} ${msg.mebibytes}`
const config = (c?: Partial<Config>): Config => ({
  game: c?.game || '',
  land: c?.land || 'both',
  mods: c?.mods || [],
  pocketArea: c?.pocketArea ?? 40000,
  pocketDistance: c?.pocketDistance ?? 1000,
})
const first = (c?: Campaign): Form => ({ ...config(c), title: '', source: '' })
const value = (v: Value): string =>
  Array.isArray(v) ? v.map(value).join(' · ') : v == null ? '—' : String(v).replace('.', decimal)
const where = (s: Source) => `${s.source} · ${s.line}`
function Registry({ bundle: b }: { bundle: Bundle }) {
  const [type, select] = useState<'defines' | 'equipment'>('defines'),
    [q, search] = useState(''),
    [only, limit] = useState(false),
    [count, size] = useState(80)
  const equipment = type === 'equipment',
    totals = useMemo(
      () =>
        Object.entries(b[type]).map(([key, rule]) => {
          const before = equipment ? rule.base_cost : rule.base,
            now = equipment ? rule.cost : rule.value
          return {
            key,
            rule,
            before,
            now,
            changed: JSON.stringify(now) !== JSON.stringify(before) && rule.layer > 0,
          }
        }),
      [b, type],
    )
  const rows = useMemo(
    () =>
      totals.filter(
        ({ key, rule, changed }) =>
          (!only || changed) && matches(`${key} ${rule.source} ${b.layers[rule.layer].name}`, q),
      ),
    [totals, q, only, b],
  )
  const changed = totals.filter((x) => x.changed).length
  return (
    <div className="registry">
      <div className="row between lib-tabs">
        <div className="switcher">
          {(['defines', 'equipment'] as const).map((k, i) => (
            <button
              key={k}
              aria-pressed={k === type}
              onClick={() => {
                select(k)
                size(80)
                search('')
                limit(false)
              }}
            >
              {i ? msg.companiesEquipment : 'Defines'} · {fmt(Object.keys(b[k]).length)}
            </button>
          ))}
        </div>
        {b.layers.length > 1 && (
          <label className="row">
            <input type="checkbox" checked={only} onChange={(e) => limit(e.target.checked)} />
            {msg.only}
            {equipment ? msg.newPrices : msg.changes} · {changed}
          </label>
        )}
      </div>
      <Field
        q={q}
        set={(s) => {
          search(s)
          size(80)
        }}
        hint={equipment ? msg.modelModOrFile : msg.parameterModOrFile}
      />
      {equipment && <p className="subtext">{msg.baseCostHint}</p>}
      <div className="reg-row eyebrow">
        <span>
          {msg.entries}
          {rows.length}
        </span>
        <span>{msg.vanilla}</span>
        <span>{msg.inProfile}</span>
      </div>
      <div className="reg-scroll">
        {rows.slice(0, count).map(({ key, rule, before, now, changed }) => (
          <details key={key}>
            <summary className="reg-row">
              <div>
                <b>{key.replace(/^NDefines\./, '')}</b>
                <small>
                  {b.layers[rule.layer].name}
                  {rule.cost_kind === 'frame' ? msg.libraryBase : ''}
                </small>
              </div>
              <span>{value(before)}</span>
              <span className={changed ? 'mint' : ''}>{value(now)}</span>
            </summary>
            <div className="reg-source">
              <span className="mono">{where(rule)}</span>
              {rule.cost_source && (
                <p>
                  {msg.price}
                  {where(rule.cost_source)}
                </p>
              )}
              {Object.entries({ ...rule.stats, ...rule.resources }).map(([k, v]) => (
                <span key={k}>
                  {k} <b>{value(v)}</b>
                </span>
              ))}
            </div>
          </details>
        ))}
        {!rows.length ? (
          <p className="empty-result">{msg.nothingFound}</p>
        ) : (
          count < rows.length && (
            <button className="action quiet" onClick={() => size(count + 160)}>
              {msg.libraryShowMore}
              <ChevronDown size={15} />
            </button>
          )
        )}
      </div>
    </div>
  )
}
function FileInfo({ data: b }: { data: Bundle }) {
  return (
    <>
      <div className="lib-layers">
        {b.layers.map((l, i) => (
          <details key={i}>
            <summary className="row">
              <small>{i || msg.game}</small>
              <b>{l.name}</b>
              <span>{l.version}</span>
              {l.replace_path.length > 0 && (
                <span>
                  {msg.overrides}
                  {l.replace_path.length}
                </span>
              )}
              <ChevronDown size={13} />
            </summary>
            {l.supported_version && (
              <p>
                {msg.supportedGameVersion}
                {l.supported_version}
              </p>
            )}
            {l.replace_path.length ? (
              <div className="mono">
                {l.replace_path.map((x) => (
                  <div key={x}>{x}</div>
                ))}
              </div>
            ) : (
              <p>{msg.noDirectoryReplacementsViaReplacePath}</p>
            )}
          </details>
        ))}
      </div>
      <div className="lib-hash mono">SHA-256 · {b.fingerprint}</div>
      {!!b.warnings.length && (
        <details className="lib-warn" open={b.warnings.length > 3}>
          <summary>
            {msg.profileNotes}
            {b.warnings.length}
          </summary>
          {b.warnings.map((w, i) => (
            <p key={i}>{diagnostic(w)}</p>
          ))}
        </details>
      )}
      <Registry bundle={b} />
    </>
  )
}
function ReportFolder({ path }: { path: string }) {
  const [note, notify] = useState('')
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(path)
      notify(msg.folderPathCopied)
    } catch {
      notify(msg.browserBlockedCopying)
    }
  }
  return (
    <>
      <p className="row lib-output">
        <code className="mono">{path}</code>
        <Button icon={Copy} tip={msg.copyFolderPath} onClick={copyPath} />
      </p>
      {note && <p>{note}</p>}
    </>
  )
}
function Status({ job: j }: { job: Job }) {
  const images = j.action === 'images'
  const title = images
    ? [msg.quickExport, j.title].filter(Boolean).join(' · ')
    : j.title || msg.importCampaign
  return (
    <div className={'lib-status ' + j.status} role="status">
      <div className="row">
        {j.status === 'running' ? (
          <LoaderCircle size={18} className="spin" />
        ) : j.status === 'done' ? (
          <Check size={16} />
        ) : (
          <CircleAlert size={17} />
        )}
        <b>{title}</b>
        {(!!j.done || (images && j.status === 'done')) && (
          <span className="mono">
            {fmt(j.done)}
            {images ? ' PNG' : j.total ? ' / ' + fmt(j.total) : ''}
          </span>
        )}
      </div>
      {j.status === 'running' && <progress max={j.total || 1} value={j.total ? j.done : undefined} />}
      <p>{diagnostic(j.stage)}</p>
      {images && j.status === 'done' && j.output && <ReportFolder key={j.output} path={j.output} />}
    </div>
  )
}
function Entry({
  c,
  active,
  onView,
  onExport,
  manage,
  running,
  available,
  onProfile,
  duplicate,
}: {
  c: Campaign
  active: boolean
  onView: () => void
  onExport: () => void
  manage: () => void
  running: boolean
  available: boolean
  onProfile: () => void
  duplicate: () => void
}) {
  return (
    <section className={'lib-entry' + (active ? ' lib-active' : '')}>
      <div className="row between lib-entry-head">
        <div className="row">
          <h3>{c.title}</h3>
          {c.archived && (
            <span className="lib-archived">
              <Archive size={13} />
              {msg.archived}
            </span>
          )}
          {active && <span className="mint">{msg.libraryOpen}</span>}
        </div>
        {c.archived ? (
          <button className="action" onClick={manage} disabled={running}>
            <ArchiveRestore size={15} />
            {msg.restoreReplay}
          </button>
        ) : (
          <div className="row lib-actions">
            <button
              className={'action ' + (active ? 'quiet' : 'primary')}
              disabled={!available}
              onClick={onView}
            >
              <Play size={13} fill="currentColor" />
              {active ? msg.return : msg.watch}
            </button>
            <button className="action" title={msg.quickExportHint} disabled={running} onClick={onExport}>
              <Images size={15} />
              {msg.quickExport}
            </button>
          </div>
        )}
      </div>
      <div className="lib-dates row">
        {dateLabel(c.start, 'short')} <ArrowRight size={13} /> {dateLabel(c.end, 'short')} <small>·</small>{' '}
        {fmt(c.count)}
        {msg.librarySaves}
        {c.runs > 1 && msg.branches + c.runs}
      </div>
      <div className="lib-info row">
        <span>
          {msg.libraryFronts}
          <b>{c.fronts}</b>
        </span>
        <span>
          {msg.events}
          <b>{c.events}</b>
        </span>
        <span>
          {msg.libraryMetrics}
          <b>{c.fields}</b>
        </span>
      </div>
      <div className="row between lib-end">
        {c.archived ? (
          <span className="lib-source mono" title={c.source}>
            {c.source}
          </span>
        ) : (
          <Button tip={msg.gameProfile + c.title} icon={Layers} disabled={!available} onClick={onProfile}>
            {c.layers.length > 1 ? msg.mods + c.mods.length : msg.vanilla} {c.layers[0]?.version}
          </Button>
        )}
        {!c.archived && (
          <Button
            icon={Archive}
            tip={msg.archiveReplay + ' · ' + c.title}
            disabled={running}
            onClick={manage}
          >
            {msg.archiveReplay}
          </Button>
        )}
        <Button icon={BookCopy} tip={msg.useAsTemplate + c.title} onClick={duplicate}>
          {msg.libraryUseAsTemplate}
        </Button>
      </div>
    </section>
  )
}
function Workshop({ form: f, patch }: { form: Form; patch: (p: Partial<Form>) => void }) {
  const [pack, set] = useState<Mod[]>(),
    [q, search] = useState(''),
    [error, fail] = useState('')
  useEffect(() => {
    const a = new AbortController()
    set(undefined)
    fail('')
    if (!f.game) return
    const t = setTimeout(() => {
      request<Mod[]>('/api/workshop', a.signal, { game: f.game })
        .then(set)
        .catch((e) => {
          if (!a.signal.aborted) fail(e.message)
        })
    }, 350)
    return () => {
      clearTimeout(t)
      a.abort()
    }
  }, [f.game])
  const edit = (i: number, s: string) => patch({ mods: f.mods.map((m, j) => (j === i ? s : m)) })
  function move(i: number, delta: number) {
    const mods = [...f.mods]
    mods.splice(i + delta, 0, ...mods.splice(i, 1))
    patch({ mods })
  }
  const items = pack?.filter((x) => !f.mods.includes(x.path) && matches(`${x.id} ${x.name}`, q))
  return (
    <>
      <div className="row between lib-heading">
        <h3>{msg.modOrder}</h3>
        <Button tip={msg.addModFolder} icon={Plus} onClick={() => patch({ mods: [...f.mods, ''] })}>
          {msg.modPath}
        </Button>
      </div>
      <p className="subtext">{msg.modOrderHint}</p>
      {f.mods.map((m, i) => (
        <div className="lib-mod row" key={i}>
          <small>{i + 1}</small>
          <div>
            {pack?.find((x) => x.path === m)?.name}
            <input
              placeholder={msg.folderWithDescriptorMod}
              aria-label={msg.libraryModPath + (i + 1)}
              value={m}
              onChange={(e) => edit(i, e.target.value)}
            />
          </div>
          <Button icon={ArrowUp} tip={msg.moveUp} disabled={!i} onClick={() => move(i, -1)} />
          <Button
            icon={ArrowDown}
            tip={msg.moveDown}
            disabled={i === f.mods.length - 1}
            onClick={() => move(i, 1)}
          />
          <Button
            tip={msg.removeFromProfile}
            icon={X}
            onClick={() => patch({ mods: f.mods.filter((_, j) => j !== i) })}
          />
        </div>
      ))}
      {error && <p className="lib-alert">{error}</p>}
      {!!pack?.length && (
        <details className="lib-steam">
          <summary>
            <Boxes size={16} /> Steam Workshop · {pack.length}
            <ChevronDown size={14} />
          </summary>
          <Field q={q} set={search} hint={msg.modNameOrId} />
          <div>
            {items?.map((x) => (
              <button
                className="row"
                title={x.path}
                key={x.path}
                onClick={() => patch({ mods: [...f.mods, x.path] })}
              >
                <Plus size={15} />
                <b>{x.name}</b>
                <span>{x.supported_version}</span>
              </button>
            ))}
            {!items?.length && <p className="empty-result">{msg.noOtherMatches}</p>}
          </div>
        </details>
      )}
    </>
  )
}
function RulesInputs({ form: f, patch }: { form: Form; patch: (x: Partial<Form>) => void }) {
  return (
    <details className="lib-threshold">
      <summary>
        {msg.frontFormationRules}
        <ChevronDown size={14} />
      </summary>
      <label>
        {msg.divisionAssignment}
        <select value={f.land} onChange={(e) => patch({ land: e.target.value })}>
          {Object.entries(landLabels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <label>
          {msg.pocketAreaKm}
          <input
            type="number"
            min={0}
            max={100000000}
            value={f.pocketArea}
            onChange={(e) => patch({ pocketArea: +e.target.value })}
          />
        </label>
        <label>
          {msg.distanceToMainLineKm}
          <input
            type="number"
            min={0}
            max={50000}
            value={f.pocketDistance}
            onChange={(e) => patch({ pocketDistance: +e.target.value })}
          />
        </label>
      </div>
      <p className="subtext">{msg.thresholdsHint}</p>
    </details>
  )
}
export function Library({
  player,
  leave,
  choose,
  close,
}: {
  player?: Player
  leave?: () => void
  choose: (c: Campaign) => void
  close?: () => void
}) {
  const active = player?.repo.c
  const list = useRef<HTMLDivElement>(null)
  const [draft] = useState<Form | undefined>(() => history.state?.draft)
  const [listing, show] = useState<Listing>(),
    [view, open] = useState<View>(draft ? 'import' : 'list'),
    [form, set] = useState<Form>(() => draft || first(active)),
    [selected, pick] = useState<Campaign>(),
    [info, describe] = useState<StorageInfo>(),
    [compress, recompress] = useState(false),
    [confirmed, confirmChange] = useState(false),
    [rules, read] = useState<Bundle>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(''),
    [q, search] = useState('')
  const [presets, write] = useState<Preset[]>(() => readLocal('profiles', [])),
    [presetName, enter] = useState(''),
    [ver, bump] = useState(0),
    [check, checked] = useState('')
  const running = listing?.job?.status === 'running',
    current = listing?.campaigns ?? []
  useEffect(() => {
    if (draft) history.replaceState(null, '')
    const a = new AbortController()
    let timer = 0
    function refresh() {
      getLibrary(a.signal)
        .then((data) => {
          if (a.signal.aborted) return
          show(data)
          if (!data.campaigns.length && ver === 0 && !data.job) open('import')
          if (data.job?.status === 'running') timer = window.setTimeout(refresh, 1100)
        })
        .catch((e) => {
          if (!a.signal.aborted) fail(e.message)
        })
    }
    refresh()
    return () => {
      a.abort()
      clearTimeout(timer)
    }
  }, [ver])
  function page(v: View) {
    open(v)
    checked('')
    fail('')
    read(undefined)
  }
  const copy = (c?: Campaign) => {
    set({
      ...first(c || active || current[0]),
      ...(c ? { source: c.source, title: c.title + msg.copy } : {}),
    })
    page('import')
  }
  function patch(x: Partial<Form>) {
    if ('game' in x || 'mods' in x) read(undefined)
    set({ ...form, ...x })
    fail('')
  }
  async function exportImages(c: Campaign) {
    if (!listing || busy || running) return
    const job: Job = {
      id: c.id,
      title: c.title,
      action: 'images',
      status: 'running',
      stage: msg.server.preparingReport,
      started: Date.now() / 1000,
      done: 0,
      total: 0,
    }
    list.current?.scrollTo(0, 0)
    lock('images')
    fail('')
    show({ ...listing, job })
    try {
      await request('/api/images', undefined, { id: c.id, language })
      bump((x) => x + 1)
    } catch (e) {
      show({ ...listing, job: { ...job, status: 'error', stage: (e as Error).message } })
    } finally {
      lock('')
    }
  }
  async function submit(
    mode: 'profile' | 'preview' | 'verify' | 'import' | 'storage' | 'archive' | 'restore',
    c = selected,
  ) {
    lock(mode)
    fail('')
    checked('')
    try {
      if (mode === 'storage' && c) {
        pick(c)
        describe(undefined)
        recompress(false)
        confirmChange(false)
        page('archive')
        describe(await request<StorageInfo>('/api/storage', undefined, { id: c.id }))
      }
      if ((mode === 'archive' || mode === 'restore') && c) {
        await request('/api/' + mode, undefined, {
          id: c.id,
          compress: mode === 'archive' && compress,
          withoutProfile: mode === 'archive' && !info?.matches && confirmed,
        })
        if (mode === 'archive' && c.id === active?.id) leave?.()
        page('list')
        bump((x) => x + 1)
      }
      if (mode === 'profile' && c) {
        pick(c)
        page('profile')
        read(await request<Bundle>(api(c, 'rules')))
      }
      if (mode === 'verify' && c) {
        const result = await request<Bundle>('/api/profile', undefined, config(c))
        checked(result.fingerprint === c.fingerprint ? 'match' : 'changed')
      }
      if (mode === 'preview') read(await request<Bundle>('/api/profile', undefined, config(form)))
      if (mode === 'import') {
        await request('/api/import', undefined, {
          ...form,
          fingerprint: rules?.fingerprint,
        })
        page('list')
        bump((x) => x + 1)
      }
    } catch (e) {
      fail((e as Error).message)
    } finally {
      lock('')
    }
  }
  function keep(list: Preset[]) {
    if (writeLocal('profiles', list)) write(list)
    else fail(msg.couldNotSaveProfileInBrowser)
  }
  const save = () => {
    const name = presetName.trim()
    if (name) {
      keep([...presets.filter((x) => x.name !== name), { ...config(form), name }])
      enter('')
    }
  }
  const disabled = !!busy || !form.game.trim() || form.mods.some((x) => !x.trim())
  const rows = current.filter((c) =>
    matches(`${c.title} ${c.source} ${c.start} ${c.end} ${c.layers.map((x) => x.name).join(' ')}`, q),
  )
  return (
    <Dialog
      title={
        view === 'list'
          ? msg.library
          : view === 'import'
            ? msg.importCampaign
            : view === 'archive'
              ? msg.archiveReplay
              : msg.libraryGameProfile
      }
      icon={
        view === 'list' ? LibraryBig : view === 'import' ? FolderInput : view === 'archive' ? Archive : Layers
      }
      style={'dlibrary mode-' + view}
      close={close}
      tools={
        <>
          <LanguageSelect
            disabled={!!busy}
            beforeChange={() => {
              if (player) saveParams(player.params())
              history.replaceState(
                {
                  resume: 'library',
                  draft: view === 'import' ? form : undefined,
                },
                '',
              )
            }}
          />
          {view === 'list' ? (
            <Button
              tip={msg.refreshLibrary}
              icon={RefreshCw}
              disabled={!!busy}
              onClick={() => bump((x) => x + 1)}
            />
          ) : (
            <Button tip={msg.backToLibrary} icon={ArrowLeft} disabled={!!busy} onClick={() => page('list')}>
              {msg.backToList}
            </Button>
          )}
        </>
      }
    >
      {view === 'list' ? (
        <>
          <div className="row lib-tools">
            <Field q={q} set={search} hint={msg.nameDateOrMod} />
            <button className="action primary" onClick={() => copy()}>
              <Plus size={17} />
              {msg.importCampaign}
            </button>
          </div>
          <div className="d-body lib-list" ref={list}>
            {listing?.job && <Status job={listing.job} />}
            {rows.map((c) => (
              <Entry
                c={c}
                key={c.id}
                onView={() => choose(c)}
                onExport={() => void exportImages(c)}
                onProfile={() => void submit('profile', c)}
                active={active?.id === c.id && !c.archived && active.revision === c.revision}
                running={running || !!busy}
                available={playable(c, listing?.job)}
                manage={() => void submit(c.archived ? 'restore' : 'storage', c)}
                duplicate={() => copy(c)}
              />
            ))}
            {!rows.length && (
              <p className="empty-result">
                {!listing
                  ? msg.loadingLibrary
                  : q
                    ? msg.nothingFound
                    : running
                      ? msg.creatingFirstEntry
                      : msg.importAnArchiveOrRecordingFolder}
              </p>
            )}
          </div>
        </>
      ) : view === 'archive' && selected ? (
        <div className="d-body lib-storage">
          <h3>{selected.title}</h3>
          <div>
            <b>
              {msg.recordingSource}
              {info?.sourceBytes != null && ' · ' + fileSize(info.sourceBytes)}
            </b>
            <div className="lib-files mono">{selected.source}</div>
          </div>
          {info && (
            <>
              <div>
                <b>
                  {msg.derivedFiles} · {fileSize(info.bytes)}
                </b>
                <p className="subtext">{msg.archiveCleanupHint}</p>
              </div>
              {info.matches && (
                <div>
                  <b>
                    {msg.pinnedProfile}
                    {info.profileBytes != null && ' · ' + fileSize(info.profileBytes)}
                  </b>
                  <p className="subtext">
                    {info.profileBytes == null ? msg.pinProfileHint : msg.pinnedProfileHint}
                  </p>
                </div>
              )}
              {info.canCompress && (
                <label>
                  <input type="checkbox" checked={compress} onChange={(e) => recompress(e.target.checked)} />
                  <span>
                    <b>{msg.compressRecording}</b>
                    <span className="subtext">{msg.compressHint}</span>
                  </span>
                </label>
              )}
              {info.shared && <p className="subtext">{msg.sharedRecording}</p>}
              {!info.matches && (
                <label className="lib-alert">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => confirmChange(e.target.checked)}
                  />
                  <span>{msg.profileMismatch}</span>
                </label>
              )}
            </>
          )}
        </div>
      ) : view === 'profile' && selected ? (
        <div className="d-body lib-profile">
          <div className="row between">
            <h3>{selected.title}</h3>
            <button className="action quiet" onClick={() => copy(selected)} disabled={!!busy}>
              <BookCopy size={15} />
              {msg.libraryUseAsTemplate}
            </button>
          </div>
          <p className="subtext">
            {selected.version} · {landLabels[selected.land]} · {fmt(selected.scale, 4)}
            {msg.kmPerPixel}
          </p>
          <div className="lib-files mono">
            {[selected.source, selected.game, ...selected.mods].map((x, i) => (
              <div key={i}>{x}</div>
            ))}
          </div>
          <div className="lib-verify">
            <button className="action" disabled={!!busy} onClick={() => void submit('verify')}>
              <FileSearch size={15} />
              {msg.compareWithInstallation}
            </button>
            {check === 'match' ? (
              <span className="mint">{msg.gameFilesMatch}</span>
            ) : check === 'changed' ? (
              <span className="lib-alert">{msg.theInstallationHasChangedThePlayer}</span>
            ) : (
              <span className="subtext">{msg.verificationLeavesTheReplayUnchanged}</span>
            )}
          </div>
          {rules && <FileInfo data={rules} />}
        </div>
      ) : (
        <div className="d-body lib-form">
          <fieldset disabled={!!busy}>
            <label>
              {msg.recordingArchiveOrSaveFolder}
              <input
                placeholder={msg.pathToSavesTarZst}
                value={form.source}
                onChange={(e) => patch({ source: e.target.value })}
              />
            </label>
            <p className="subtext">{msg.archiveHint}</p>
            <label>
              {msg.campaignName}
              <input
                value={form.title}
                onChange={(e) => patch({ title: e.target.value })}
                placeholder={msg.defaultsToArchiveName}
                maxLength={96}
              />
            </label>
            <div className="row between lib-heading">
              <h3>{msg.gameInstallation}</h3>
              <select
                aria-label={msg.copySettings}
                value=""
                onChange={(e) => {
                  const [src, i] = e.target.value.split('/')
                  patch(config(src === 'p' ? presets[+i] : current[+i]))
                }}
              >
                <option value="" disabled>
                  {msg.loadProfile}
                </option>
                {presets.map((p, i) => (
                  <option key={p.name} value={'p/' + i}>
                    {p.name}
                  </option>
                ))}
                {current.map((c, i) => (
                  <option key={c.id} value={'c/' + i}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>
            <label>
              {msg.baseGameFolder}
              <input
                value={form.game}
                onChange={(e) => patch({ game: e.target.value })}
                placeholder="…/steamapps/common/Hearts of Iron IV"
              />
            </label>
            <Workshop form={form} patch={patch} />
            <RulesInputs form={form} patch={patch} />
            <details className="lib-presets">
              <summary>
                {msg.saveProfileForOtherCampaigns}
                <ChevronDown size={14} />
              </summary>
              <p className="subtext">{msg.profileStorageHint}</p>
              <div className="row">
                <input
                  placeholder={msg.profileName}
                  value={presetName}
                  onChange={(e) => enter(e.target.value)}
                  maxLength={96}
                />
                <button className="action quiet" disabled={!presetName.trim() || disabled} onClick={save}>
                  <Save size={15} />
                  {presets.some((p) => p.name === presetName.trim()) ? msg.update : msg.save}
                </button>
              </div>
              {presets.map((p) => (
                <div key={p.name} className="row between">
                  <button className="icon-link" onClick={() => patch(config(p))}>
                    {p.name}
                  </button>
                  <Button
                    tip={msg.removeFromSavedProfiles}
                    icon={Trash2}
                    onClick={() => keep(presets.filter((x) => x !== p))}
                  />
                </div>
              ))}
            </details>
          </fieldset>
          {rules && (
            <>
              <div className="row lib-heading">
                <BadgeCheck className="mint" size={18} />
                <h3>{msg.filesRead}</h3>
              </div>
              <FileInfo data={rules} />
            </>
          )}
        </div>
      )}
      {error && (
        <p className="lib-error" role="alert">
          {error}
        </p>
      )}
      {busy && busy !== 'images' && (
        <div className="lib-busy row" role="status">
          <LoaderCircle size={16} className="spin" />
          {busy === 'import' ? msg.startingImport : msg.readingGameFiles}
        </div>
      )}
      {view === 'archive' ? (
        <footer className="row between">
          <button className="action quiet" disabled={!!busy} onClick={() => page('list')}>
            {msg.cancelArchive}
          </button>
          <button
            className="action primary"
            disabled={!!busy || running || !info || !(info.matches || confirmed)}
            onClick={() => void submit('archive')}
          >
            <Archive size={15} />
            {msg.archiveReplay}
          </button>
        </footer>
      ) : view === 'import' ? (
        <footer className="row between">
          <button className="action quiet" disabled={disabled} onClick={() => void submit('preview')}>
            <FileSearch size={15} />
            {rules ? msg.reloadProfile : msg.checkProfile}
          </button>
          <button
            className="action primary"
            disabled={running || disabled || !form.source.trim()}
            onClick={() => void submit('import')}
          >
            {running
              ? listing.job?.action === 'images'
                ? msg.exportInProgress
                : msg.importInProgress
              : msg.import}
            <ArrowRight size={15} />
          </button>
        </footer>
      ) : (
        <footer>{msg.libraryStorageHint}</footer>
      )}
    </Dialog>
  )
}
