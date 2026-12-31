import { raidLabel, raidOutcome } from './raids'
import { msg } from './i18n'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Anchor,
  Bomb,
  ChevronsRight,
  Crosshair,
  Skull,
  ArrowDown,
  ArrowUp,
  Bookmark,
  ChartNoAxesCombined,
  ChevronRight,
  Crown,
  Flag,
  Handshake,
  ListFilter,
  LocateFixed,
  Map,
  MapPin,
  Search,
  Star,
  Swords,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { usePlayer, type Player, type Bookmark as Note } from './player'
import { dateLabel, fmt, matches, type Occurrence, type Selection } from './data'
import { Button, Field, short, vars } from './common'
import { eventTypes } from './event'
import { DownloadLink } from './Timeline'
import { EpisodeHistory } from './EpisodeHistory'
import { site, present, location, outcome, results, starts, battleDate, eventClock } from './episodes'
import './journal.css'

const kinds = {
  loss: [msg.battleLosses, Skull, '#ff9670'],
  overrun: [msg.overruns, ChevronsRight, '#ffaf70'],
  pocket: [msg.pockets, Crosshair, '#ff9d84'],
  raid: [msg.raids, Bomb, '#f7c675'],
  naval: [msg.navalBattles, Anchor, '#8ad6ff'],
  war: [msg.wars, Swords, '#ff858a'],
  front: [msg.fronts, Flag, '#ffbf78'],
  capital: [msg.capitals, Crown, '#dfabff'],
  territory: [msg.territories, Map, '#68c2ff'],
  faction: [msg.factions, Handshake, '#57e4c8'],
  mark: [msg.bookmarks, Bookmark, '#ffe17a'],
} as const satisfies Record<string, readonly [string, LucideIcon, string]>
type Group = keyof typeof kinds
type Story = {
  key: string
  frame: number
  group: Group
  important: boolean
  title: string
  topic: string
  detail: string
  where: string
  haystack: string
  sel: Selection
  entry?: Occurrence
  mark?: Note
  extra?: string[]
}
function stories(p: Player) {
  const r = p.repo,
    name = (code: string) => short(r.name(code)),
    stamp = (i: number) => r.meta.frames[i - 1],
    where = (n: number | null) => (n ? r.city(n) : '')
  function entry(e: Occurrence, i: number): Story {
    const type = e.kind,
      group = type === 'camp_change' ? 'faction' : (type.split('_')[0] as Group),
      frame = e.frame,
      topic = e.raid ? raidLabel(r, e.raid) : eventTypes[type],
      v = fmt(e.value)
    const place = e.episode || e.raid ? location(r, e) : e.state ? r.state(e.state) : where(e.province),
      a = name(e.a),
      b = name(e.b),
      tags = Array.from(new Set([e.a, e.b, ...(e.members || []), ...(e.pairs?.flat() || [])].filter(Boolean)))
    const side = (k: number) =>
      Array.from(new Set(e.pairs?.map((pair) => pair[k])))
        .map(name)
        .join(', ')
    const track = e.track
    let title = `${a} × ${b}`,
      detail = '',
      extra: string[] | undefined
    if (e.raid) {
      title = [place, [a, e.b && b].filter(Boolean).join(' → ')].filter(Boolean).join(' · ')
      detail = battleDate(e.raid.hours).slice(11) + ' · ' + raidOutcome(e.raid.result)
      const { sourceTag, sourceProvince } = e.raid
      if (sourceProvince && r.prov[sourceProvince]) {
        const origin = [r.city(sourceProvince), sourceTag && name(sourceTag)].filter(Boolean).join(' · ')
        extra = [msg.raidOrigin + ' · ' + origin]
      }
    } else if (e.episode) {
      const ep = e.episode
      title = ep.type !== 'naval' ? `${place} · ${e.members?.map(name).join(', ')}` : `${place} · ${a} × ${b}`
      detail =
        ep.type === 'overrun' || ep.type === 'loss'
          ? battleDate(ep.hours).slice(11) + ' · ' + outcome(ep)
          : `${starts(ep)} · ${ep.type === 'naval' ? outcome(ep) : results[ep.reason]}`
    } else if (group === 'faction') {
      title = b
      detail = e.members?.map(name).join(', ') || a
    } else if (group === 'front') {
      detail = msg.frontStrength(track ?? '—', v, type === 'front_close' ? msg.onThePreviousDay : '')
    } else if (group === 'war') {
      detail = type === 'war_start' ? msg.newWarringPairsInSave : msg.warringPairsDisappearedFromSave
      if (e.pairs?.length && e.pairs.length > 1) {
        detail += ' · ' + v
        extra = [side(0), side(1)]
      }
    } else if (group === 'territory') {
      title = `${b} → ${a}`
      detail =
        msg.provincesChanged(v) +
        (type === 'territory_gain' && e.returned ? msg.provincesRetaken(fmt(e.returned)) : '')
    } else {
      title = place
      detail =
        type === 'capital_move'
          ? `${a} · ${r.state(e.previous!)} → ${title}`
          : type === 'capital_lost'
            ? `${a} → ${b}`
            : `${b} → ${a}` + (e.capital_of ? msg.capitalOf(name(e.capital_of)) : '')
    }
    const sel: Selection =
      track && type !== 'front_close'
        ? { kind: 'front', track }
        : e.province
          ? { kind: 'province', id: e.province }
          : { kind: 'country', code: e.a }
    const haystack = [
      title,
      topic,
      detail,
      place,
      ...(e.episode
        ? [
            results[e.episode.reason],
            outcome(e.episode),
            ...(e.episode.type === 'naval'
              ? [e.episode.number, ...e.episode.sunk.map((s) => s.name)]
              : e.episode.roster.map((u) => u.id)),
            ...(e.episode.type === 'overrun' ? e.episode.nearby.map((u) => u.id) : []),
            ...(e.episode.type === 'overrun' || e.episode.type === 'loss'
              ? [
                  battleDate(e.episode.hours),
                  ...(e.episode.battles ?? []).flatMap((b) => [
                    battleDate(b.hours),
                    b.province,
                    ...b.tags,
                    ...b.enemy,
                  ]),
                ]
              : []),
          ]
        : []),
      ...(e.raid ? [battleDate(e.raid.hours), e.raid.raidType] : []),
      stamp(frame).date,
      frame,
      ...tags,
      ...tags.map(name),
      ...(extra || []),
    ].join(' ')
    return {
      key: 'e' + i,
      entry: e.episode || e.raid ? e : undefined,
      frame,
      group,
      important: e.importance === 3,
      title,
      topic,
      detail,
      where: e.raid || place === title ? '' : place,
      haystack,
      sel,
      extra,
    }
  }
  const marks: Story[] = p.bookmarks.map((mark) => ({
    key: 'b' + mark.frame,
    frame: mark.frame,
    group: 'mark',
    important: true,
    title: mark.note,
    topic: msg.myBookmark,
    detail: msg.saveNumber(mark.frame),
    where: '',
    haystack: mark.note + ' ' + mark.frame + ' ' + stamp(mark.frame).date,
    sel: mark.sel,
    mark,
  }))
  const clock = (e: Story) => (e.entry ? eventClock(r, e.entry) : r.clock[e.frame - 1])
  return [...marks, ...r.meta.events.map(entry)].sort((a, b) => clock(a) - clock(b) || a.frame - b.frame)
}
function go(p: Player, e: Story, open = false) {
  const r = p.repo
  p.follow = false
  p.path = undefined
  p.jump(e.frame)
  p.sel = e.sel
  if (open) p.select(e.sel)
  else {
    p.persist()
    p.emit()
  }
  const position = () => {
    if (p.i + 1 !== e.frame || p.sel !== e.sel) return
    if (e.mark?.camera) p.fly?.({ cam: e.mark.camera })
    else if (e.sel.kind === 'province') {
      const pr = r.prov[e.sel.id]
      if (pr) p.fly?.({ cam: { x: pr[1], y: pr[2], scale: e.group === 'territory' ? 2.9 : 2 } })
    } else p.fly?.(e.sel)
  }
  // A front's local id and geometry are specific to the destination save.
  if (!p.waiting) requestAnimationFrame(position)
  else {
    const off = p.subscribe(() => {
      if (!p.waiting || p.sel !== e.sel) {
        off()
        requestAnimationFrame(position)
      }
    })
  }
}
function StoryRow({
  e,
  chosen,
  p,
  jump,
}: {
  e: Story
  chosen: boolean
  p: Player
  jump: (story: Story) => void
}) {
  const selected: Story =
    chosen && e.entry ? { ...e, frame: p.i + 1, sel: { kind: 'province', id: site(e.entry, p.i + 1) } } : e
  const [group, Icon, col] = kinds[e.group],
    date = e.entry ? p.repo.date(eventClock(p.repo, e.entry)) : p.repo.meta.frames[e.frame - 1].date,
    track = e.sel.kind === 'front' ? e.sel.track : 0
  return (
    <article
      className={'chronicle-entry ' + (chosen ? 'on' : '')}
      id={'story-' + e.key}
      style={vars({ '--e': col })}
    >
      <button className="j-line" onClick={() => jump(e)} title={msg.goToSaveNumber(e.frame)}>
        <time>
          <b>{dateLabel(date, 'mini')}</b>
          <span>{date.slice(0, 4)}</span>
        </time>
        <span className="j-point">
          <i aria-label={group}>
            <Icon size={16} />
          </i>
        </span>
        <span className="j-content">
          <span className="row j-category">
            <span>{e.topic}</span>
            {e.important && e.group !== 'mark' && <Star size={11} fill="currentColor" />}
          </span>
          <b>{e.title}</b>
          <span>{e.detail}</span>
        </span>
        <ChevronRight size={17} />
      </button>
      {chosen && (
        <div className="j-expanded">
          {e.entry?.episode && (
            <EpisodeHistory
              e={e.entry}
              p={p}
              jump={(frame, id) => jump({ ...e, frame, sel: { kind: 'province', id } })}
            />
          )}
          {e.extra && (
            <div className="j-wars">
              {e.extra.map((a, i) => (
                <p key={i}>
                  <Users size={14} />
                  {a}
                </p>
              ))}
            </div>
          )}
          <div className="row">
            <span className="row ellipsis">
              {e.where && (
                <>
                  <MapPin size={13} />
                  <span className="ellipsis">{e.where}</span>·
                </>
              )}{' '}
              №{selected.frame} · {dateLabel(p.repo.meta.frames[selected.frame - 1].date, 'numbers')}
            </span>
            <div className="row">
              <DownloadLink p={p} frame={selected.frame} compact />
              {!!track && (
                <Button
                  tip={msg.strengthOverTheFullPeriod}
                  icon={ChartNoAxesCombined}
                  onClick={() => {
                    p.jump(e.frame)
                    p.plot('soldiers', { kind: 'front', track })
                  }}
                />
              )}
              <Button
                tip={msg.toMap}
                className="box"
                size={14}
                icon={LocateFixed}
                onClick={() => go(p, selected, true)}
              >
                {msg.toMap}
              </Button>
            </div>
          </div>
        </div>
      )}
    </article>
  )
}
export function Journal() {
  const p = usePlayer(),
    [filter, type] = useState(''),
    [major, toggle] = useState(false),
    [q, search] = useState(''),
    [pin, point] = useState(p.story),
    [query, show] = useState(false)
  const all = useMemo(() => stories(p), [p, p.bookmarks]),
    list = useMemo(
      () =>
        all.filter(
          (e) => (!filter || e.group === filter) && (!major || e.important) && matches(e.haystack, q),
        ),
      [all, q, filter, major],
    )
  const here = (e: Story) => e.frame === p.i + 1 || (e.entry && present(e.entry, p.i + 1))
  const chosen =
    list.find((e) => e.key === pin && here(e)) || list.find((e) => e.frame === p.i + 1) || list.find(here)
  useLayoutEffect(() => {
    if (!p.story) return
    point(p.story)
    p.story = ''
    type('')
    search('')
    toggle(false)
    track(true)
  }, [p, p.story])
  useLayoutEffect(() => {
    if (p.episode === chosen?.entry) return
    p.episode = chosen?.entry
    p.persist()
    p.emit()
  }, [p, chosen])
  const before = list.findLast((e) => e.frame < p.i + 1),
    after = list.find((e) => e.frame > p.i + 1),
    active = chosen || before || after
  const log = useRef<HTMLDivElement>(null),
    [sync, track] = useState(true)
  function jump(e: Story) {
    point(e.key)
    go(p, e)
    track(true)
  }
  function scroll() {
    if (active) {
      const row = document.getElementById('story-' + active.key),
        el = log.current
      if (row && el) el.scrollTop = row.offsetTop - el.clientHeight * 0.18
    }
  }
  useLayoutEffect(() => {
    if (sync) scroll()
  }, [sync, active, chosen, list])
  return (
    <section className="chronicle">
      <header>
        <div className="row between">
          <h2 className="row">
            {msg.chronicle}
            <span>{list.length}</span>
          </h2>
          <div className="row">
            <Button
              tip={msg.searchEvents}
              icon={Search}
              lit={query}
              onClick={() => {
                show(!query)
                if (query) search('')
              }}
            />
            <Button tip={msg.keyEventsOnly} lit={major} icon={Star} onClick={() => toggle(!major)} />
            <Button tip={msg.addBookmark} icon={Bookmark} onClick={() => p.popup('bookmark')} />
            <Button tip={msg.journalBackToMap} icon={X} onClick={() => p.open('map')} />
          </div>
        </div>
        <div className="j-types">
          {(['', ...Object.keys(kinds)] as (Group | '')[]).map((k) => (
            <button
              key={k}
              aria-pressed={k === filter}
              onClick={() => {
                type(k)
                track(true)
              }}
            >
              {k ? kinds[k][0] : msg.all}
            </button>
          ))}
        </div>
        {query && (
          <Field
            q={q}
            set={(v) => {
              search(v)
              track(true)
            }}
            auto
            hint={msg.placeCountryYearShipBattleOr}
          />
        )}
      </header>
      <div className="j-skip row between">
        <div className="row">
          <Button tip={msg.previousEvent} icon={ArrowUp} disabled={!before} onClick={() => jump(before!)} />
          <Button tip={msg.nextEvent} icon={ArrowDown} disabled={!after} onClick={() => jump(after!)} />
          <b>{dateLabel(p.date, 'short')}</b>
        </div>
        <Button
          tip={msg.scrollLogWithPlayback}
          size={14}
          lit={sync}
          icon={LocateFixed}
          onClick={() => {
            if (!sync) scroll()
            track(!sync)
          }}
        >
          {msg.followDate}
        </Button>
      </div>
      <div className="j-log" ref={log} onWheel={() => track(false)} onTouchMove={() => track(false)}>
        {!list.length ? (
          <div className="j-empty">
            <ListFilter size={30} />
            <h3>{filter === 'mark' ? msg.noBookmarks : msg.noEventsFound}</h3>
            <button
              className="action"
              onClick={() => {
                if (filter === 'mark') p.popup('bookmark')
                else {
                  type('')
                  search('')
                  toggle(false)
                }
              }}
            >
              {filter === 'mark' ? msg.bookmarkThisDate : msg.resetFilters}
            </button>
          </div>
        ) : (
          list.map((e, i) => (
            <div key={e.key}>
              {i > 0 && e.frame > p.i + 1 && list[i - 1].frame < p.i + 1 && (
                <div className="j-cursor">
                  <span>{dateLabel(p.date, 'short')}</span>
                </div>
              )}
              <StoryRow p={p} e={e} chosen={chosen === e} jump={jump} />
            </div>
          ))
        )}
      </div>
      <footer>{msg.eventDatesHint}</footer>
    </section>
  )
}
