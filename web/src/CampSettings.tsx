import { msg, locale } from './i18n'
import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, ChevronRight } from 'lucide-react'
import { api, dateLabel, faction, request, saveParams } from './data'
import { Actor, short } from './common'
import { campAt, campCodes, campFactions, changes, type CampPlan } from './camps'
import { campColorTag, color, hex, pigment } from './style'
import type { Player } from './player'

export function CampSettings({ p }: { p: Player }) {
  const { repo } = p,
    active = repo.plan?.anchor ?? '',
    frame = p.closest + 1
  // Keep each preview when switching modes. An empty choice asks the server
  // to pick an initial anchor for the two-camp view.
  const [choice, choose] = useState(active || 'off')
  const [pair, previewPair] = useState(active === 'multi' ? undefined : repo.plan)
  const [multiple, previewMultiple] = useState(active === 'multi' ? repo.plan : undefined)
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  const [history, view] = useState(false)
  const off = choice === 'off',
    multi = choice === 'multi',
    plan = multi ? multiple : pair
  const loading = !off && (!plan || (!multi && !!choice && plan.anchor !== choice))
  function select(value: string) {
    fail('')
    choose(value)
  }
  useEffect(() => {
    if (!loading || error) return
    const abort = new AbortController()
    request<CampPlan>(
      api(repo.c, `camps?${choice ? 'anchor=' + encodeURIComponent(choice) : 'frame=' + frame}`),
      abort.signal,
    )
      .then((data) => {
        if (abort.signal.aborted) return
        if (multi) previewMultiple(data)
        else previewPair(data)
      })
      .catch((e) => {
        if (!abort.signal.aborted) fail(e.message)
      })
    return () => abort.abort()
  }, [loading, choice, multi, repo, error])
  const usable = plan?.anchor && (!multi || !!plan.groups?.length)
  const picked = off ? '' : usable && !loading ? plan.anchor : undefined
  const ready = !busy && picked != null && picked !== active
  async function apply() {
    if (!ready) return
    wait(true)
    try {
      await request('/api/camps', undefined, { id: repo.c.id, anchor: picked })
      const params = p.params()
      if (faction(String(params.filter))) params.filter = ''
      if (String(params.sel).includes('F:')) params.sel = ''
      saveParams({ ...params, camps: picked || 'off' })
      location.reload()
    } catch (e) {
      fail(String(e))
      wait(false)
    }
  }
  const byName = (a: string, b: string) => repo.name(a, p.s).localeCompare(repo.name(b, p.s), locale)
  return (
    <>
      <div className={multi ? 'd-body camp-multi' : 'd-body'}>
        <div className="switcher camp-modes">
          <button aria-pressed={off} onClick={() => select('off')}>
            {msg.inGameFactions}
          </button>
          <button aria-pressed={!off && !multi} onClick={() => select(pair?.anchor || '')}>
            {msg.twoCamps}
          </button>
          <button aria-pressed={multi} onClick={() => select('multi')}>
            {msg.multipleCamps}
          </button>
        </div>
        <p className="muted camp-note">
          {off ? msg.factionsHint : multi ? msg.multipleCampsHint : msg.campsHint}
        </p>
        {!off && !multi && plan?.anchor && (
          <label className="row between">
            {msg.anchorCountry}
            <select value={choice || plan.anchor} onChange={(e) => select(e.target.value)}>
              {[...plan.actors].sort(byName).map((tag) => (
                <option key={tag} value={tag}>
                  {short(repo.name(tag, p.s))} · {tag}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && (
          <div role="alert" className="row between">
            {error}
            {loading && (
              <button className="action" onClick={() => fail('')}>
                {msg.retry}
              </button>
            )}
          </div>
        )}
        {!off &&
          !error &&
          (loading ? (
            <p role="status" className="empty-result">
              {msg.checkingWarsAndFactionsAcrossSaves}
            </p>
          ) : !usable ? (
            <p className="empty-result">{msg.thisRecordingHasNoWarsBetween}</p>
          ) : (
            <Roster {...{ p, plan, frame, history, view, byName }} canJump={active === plan.anchor} />
          ))}
      </div>
      <footer className="row between">
        <span>{msg.thisCampaignOnly}</span>
        <button className="action primary" disabled={!ready} onClick={apply}>
          <Check size={15} />
          {busy ? msg.applying : active === picked && !loading ? msg.campSettingsSelected : msg.apply}
        </button>
      </footer>
    </>
  )
}

function HistoricalActor({ p, plan, tag, frame }: { p: Player; plan: CampPlan; tag: string; frame: number }) {
  const identity = plan.identity?.[`${tag}:${frame}`]
  if (!identity) return <Actor p={p} code={tag} />
  const flag = p.repo.nationalFlag(tag, ...identity)
  const name = p.repo.name(tag)
  return (
    <span className="actor" title={`${name} · ${tag}`}>
      {flag && <img src={flag} width={21} className="flag" alt="" />}
      <span>{short(name)}</span>
    </span>
  )
}

function Roster({
  p,
  plan,
  frame,
  history,
  view,
  byName,
  canJump,
}: {
  p: Player
  plan: CampPlan
  frame: number
  history: boolean
  view: (value: boolean) => void
  byName: (a: string, b: string) => number
  canJump: boolean
}) {
  const factions = useMemo(
    () =>
      campFactions(plan, p.repo.series, (tag) => short(p.repo.name(tag)), p.repo.c.campNames?.[plan.anchor]),
    [plan, p.repo],
  )
  const codes = campCodes(plan)
  const colorTag = (code: string) => campColorTag(p.repo, plan.anchor, code) ?? factions[code].leader
  const members = new Map(codes.map((code) => [code, [] as string[]]))
  for (const tag of plan.actors) {
    const side = campAt(plan, tag, frame)
    if (side) members.get(side)?.push(tag)
  }
  const other = plan.actors
    .filter((tag) => !plan.spans[tag] || frame < (plan.entries?.[tag] ?? 0))
    .sort(byName)
  const steps = useMemo(() => changes(plan, p.repo.meta), [plan, p.repo])
  function go(frame: number) {
    p.popup('')
    p.jump(frame)
  }
  return (
    <div className="camp-preview">
      <div className="row between camp-tools">
        <div className="switcher">
          <button aria-pressed={!history} onClick={() => view(false)}>
            {msg.boardComposition}
          </button>
          <button aria-pressed={history} onClick={() => view(true)}>
            {msg.sideSwitches}
            {steps.length}
          </button>
        </div>
        <span className="muted">
          {plan.groups && <b>{msg.campCount(codes.length)}</b>}
          {dateLabel(p.repo.meta.frames[frame - 1].date)}
        </span>
      </div>
      {history ? (
        <div className="camp-changes">
          {steps.map(({ frame: day, tag, side, from }) => (
            <button key={day + tag} disabled={!canJump} className="row" onClick={() => go(day)}>
              <span className="muted">{dateLabel(p.repo.meta.frames[day - 1].date, 'short')}</span>
              <HistoricalActor p={p} plan={plan} tag={tag} frame={day} />
              <span className="row camp-transfer">
                {from ? (
                  <span
                    className="row"
                    style={{
                      color: color(p.repo, colorTag(from) ?? from, p.s),
                    }}
                  >
                    <i
                      className="camp-swatch"
                      style={{
                        color: hex(pigment(p.repo, colorTag(from) ?? from, p.s)),
                      }}
                      title={factions[from].name}
                    />
                    {plan.groups && factions[from].name}
                  </span>
                ) : (
                  <span className="muted">{msg.outsideCamp}</span>
                )}
                <ArrowRight size={14} />
                <span style={{ color: color(p.repo, colorTag(side) ?? side, p.s) }}>
                  {factions[side].name}
                </span>
              </span>
              {canJump && <ChevronRight size={15} />}
            </button>
          ))}
          {!steps.length && <p className="empty-result">{msg.noParticipantsSwitchedSides}</p>}
          {!!steps.length && (
            <p className="muted">{canJump ? msg.selectAChangeToOpenThe : msg.onceAppliedSelectADateTo}</p>
          )}
        </div>
      ) : (
        <div className="camp-roster">
          {Array.from(members, ([side, tags]) => {
            const { name, leader } = factions[side]
            const ink = colorTag(side),
              tag = ink ?? side
            const solo = plan.groups && tags.length === 1 && tags[0] === leader
            return (
              <section key={side}>
                <h3 className="row between" style={{ color: color(p.repo, tag, p.s) }}>
                  <span className="row gap">
                    <i className="camp-swatch" style={{ color: hex(pigment(p.repo, tag, p.s)) }} />
                    {solo ? short(p.repo.name(tags[0])) : name}
                  </span>
                  <b>{tags.length}</b>
                </h3>
                {ink && (!plan.groups || ink !== leader) && (
                  <span className="muted">
                    {msg.colour}
                    {p.repo.name(tag, p.s)}
                  </span>
                )}
                {tags.sort(byName).map((tag) => (
                  <Actor key={tag} p={p} code={tag} />
                ))}
              </section>
            )
          })}
        </div>
      )}
      {!!other.length && (
        <details>
          <summary>
            {msg.separateWars}
            {other.length}
          </summary>
          <p className="muted">{other.map((t) => p.repo.name(t, p.s)).join(', ')}</p>
        </details>
      )}
      {!!plan.conflicts.length && (
        <details>
          <summary>
            {msg.conflictingTies}
            {plan.conflicts.length}
          </summary>
          <p className="muted">{msg.inTheseWarsOpponentsBelongTo}</p>
          {plan.conflicts.map(([f, a, b], i) => (
            <p key={i}>
              {dateLabel(p.repo.meta.frames[f - 1].date)} · {p.repo.name(a)} — {p.repo.name(b)}
            </p>
          ))}
        </details>
      )}
    </div>
  )
}
