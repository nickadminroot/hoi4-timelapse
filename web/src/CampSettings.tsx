import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, ChevronRight } from 'lucide-react'
import { api, dateLabel, faction, request, saveParams } from './data'
import { Actor, short } from './common'
import { campAt, campNames, camps, changes, opposition, type CampPlan } from './camps'
import { campColorTag, color, hex, pigment } from './style'
import type { Player } from './player'

export function CampSettings({ p }: { p: Player }) {
  const { repo } = p,
    active = repo.plan?.anchor ?? '',
    frame = p.closest + 1
  const [on, toggle] = useState(!!active),
    [anchor, choose] = useState(active)
  const [plan, preview] = useState(repo.plan),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  const [history, view] = useState(false)
  useEffect(() => {
    if (!on || (plan && (!anchor || plan.anchor === anchor))) return
    const abort = new AbortController()
    fail('')
    request<CampPlan>(
      api(repo.c, `camps${anchor ? '?anchor=' + encodeURIComponent(anchor) : ''}`),
      abort.signal,
    )
      .then((data) => {
        if (!abort.signal.aborted) preview(data)
      })
      .catch((e) => {
        if (!abort.signal.aborted) fail(e.message)
      })
    return () => abort.abort()
  }, [on, anchor, plan, repo])
  const loading = on && (!plan || (!!anchor && plan.anchor !== anchor))
  const picked = on ? plan?.anchor : ''
  const ready = !busy && !loading && picked != null && picked !== active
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
  const byName = (a: string, b: string) => repo.name(a, p.s).localeCompare(repo.name(b, p.s), 'ru')
  return (
    <>
      <div className="d-body">
        <div className="switcher">
          <button
            aria-pressed={!on}
            onClick={() => {
              fail('')
              toggle(false)
            }}
          >
            Игровые альянсы
          </button>
          <button aria-pressed={on} onClick={() => toggle(true)}>
            Два лагеря
          </button>
        </div>
        <p className="muted camp-note">
          {on
            ? 'Плеер определяет стороны по всей цепочке войн и союзов. Будущие участники видны с начала партии или с момента появления страны. Смена лагеря действует с первого подтверждающего сейва. Участники отдельных войн получают свои цвета на время боёв.'
            : 'Состав меняется по мере вступления стран в игровые альянсы и выхода из них. В режиме «Два лагеря» можно сравнить будущих союзников и противников с начала партии.'}
        </p>
        {on && plan?.anchor && (
          <label className="row between">
            Опорная страна
            <select
              value={anchor || plan.anchor}
              onChange={(e) => {
                fail('')
                choose(e.target.value)
              }}
            >
              {[...plan.actors].sort(byName).map((tag) => (
                <option key={tag} value={tag}>
                  {short(repo.name(tag, p.s))} · {tag}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        {on &&
          !error &&
          (loading ? (
            <p role="status" className="empty-result">
              Сверяем войны и альянсы по сейвам…
            </p>
          ) : !plan?.anchor ? (
            <p className="empty-result">В этой записи нет войн между странами.</p>
          ) : (
            <Roster {...{ p, plan, frame, history, view, byName }} canJump={active === plan.anchor} />
          ))}
      </div>
      <footer className="row between">
        <span>Только для этой партии</span>
        <button className="action primary" disabled={!ready} onClick={apply}>
          <Check size={15} />
          {busy ? 'Применяем…' : active === picked && !loading ? 'Выбрано' : 'Применить'}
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
  const names = campNames(plan.anchor, short(p.repo.name(plan.anchor)))
  const colorTags = useMemo(
    () => ({
      'F:A': campColorTag(p.repo, plan.anchor, 'F:A') ?? plan.anchor,
      'F:B': campColorTag(p.repo, plan.anchor, 'F:B') ?? opposition(plan, p.repo.series),
    }),
    [plan, p.repo],
  )
  const other = plan.actors.filter((tag) => !plan.spans[tag]).sort(byName)
  const steps = changes(plan, p.repo.meta)
  function go(frame: number) {
    p.popup('')
    p.jump(frame)
  }
  return (
    <div className="camp-preview">
      <div className="row between">
        <div className="switcher">
          <button aria-pressed={!history} onClick={() => view(false)}>
            Состав
          </button>
          <button aria-pressed={history} onClick={() => view(true)}>
            Переходы · {steps.length}
          </button>
        </div>
        <span className="muted">{dateLabel(p.repo.meta.frames[frame - 1].date)}</span>
      </div>
      {history ? (
        <div className="camp-changes">
          {steps.map(({ frame: day, tag, side, from }) => (
            <button key={day + tag} disabled={!canJump} className="row" onClick={() => go(day)}>
              <span className="muted">{dateLabel(p.repo.meta.frames[day - 1].date, 'short')}</span>
              <HistoricalActor p={p} plan={plan} tag={tag} frame={day} />
              <i
                className="camp-swatch"
                style={{ color: hex(pigment(p.repo, colorTags[from] ?? from, p.s)) }}
                title={names[from]}
              />
              <ArrowRight size={14} />
              <span style={{ color: color(p.repo, colorTags[side] ?? side, p.s) }}>{names[side]}</span>
              {canJump && <ChevronRight size={15} />}
            </button>
          ))}
          {!steps.length && <p className="empty-result">Среди участников нет смен стороны</p>}
          {!!steps.length && (
            <p className="muted">
              {canJump
                ? 'Выберите переход, чтобы открыть соответствующий сейв.'
                : 'После применения можно перейти к сейву по дате.'}
            </p>
          )}
        </div>
      ) : (
        <div className="camp-roster">
          {camps.map((side) => {
            const tag = colorTags[side] ?? side
            const tags = plan.actors.filter((tag) => campAt(plan, tag, frame) === side).sort(byName)
            return (
              <section key={side}>
                <h3 className="row between" style={{ color: color(p.repo, tag, p.s) }}>
                  <span className="row gap">
                    <i className="camp-swatch" style={{ color: hex(pigment(p.repo, tag, p.s)) }} />
                    {names[side]}
                  </span>
                  <b>{tags.length}</b>
                </h3>
                {colorTags[side] && <span className="muted">Цвет · {p.repo.name(tag, p.s)}</span>}
                {tags.map((tag) => (
                  <Actor key={tag} p={p} code={tag} />
                ))}
              </section>
            )
          })}
        </div>
      )}
      {!!other.length && (
        <details>
          <summary>Отдельные войны · {other.length}</summary>
          <p className="muted">{other.map((t) => p.repo.name(t, p.s)).join(', ')}</p>
        </details>
      )}
      {!!plan.conflicts.length && (
        <details>
          <summary>Противоречивые связи · {plan.conflicts.length}</summary>
          <p className="muted">
            В этих войнах соперники попадают в один лагерь. На самих фронтах стороны показаны отдельно.
          </p>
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
